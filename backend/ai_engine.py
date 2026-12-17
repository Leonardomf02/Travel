"""A IA da app, com rede de segurança.

Havia uma chave só, escrita à mão dentro do router, e era a do agente de
reserva. Quando esse agente rate-limitou, a app ficou sem IA nenhuma: os guias
de exploração e os itinerários passaram a devolver 429 ou a cair no fallback
estático de meia dúzia de cidades.

Agora há três degraus, pela ordem em que se deve gastar o recurso:

    1. agente principal   (iaedu.pt, modelo grande com pesquisa web)
    2. agente de reserva  (2.º agente iaedu.pt)
    3. modelo local       (Ollama no Mac — grátis, sem fila, sem sair da máquina)

Nenhum código de erro trava a passagem ao degrau seguinte: um 404 quer dizer
que o agente foi apagado do lado deles, e isso não pode deixar a app sem IA.

O modelo local não pesquisa na web e trunca respostas longas (o `_repair_truncated_json`
do router recupera-as), mas escreve português e devolve JSON — para um guia de
viagem vale muito mais do que não haver resposta nenhuma.

Quem respondeu fica registado em `status()`, porque uma app a andar com a rede
de segurança tem de o dizer em vez de fingir que está tudo bem.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from typing import Optional
import uuid

import httpx
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)

# ── Configuração ────────────────────────────────────────────────────────

AI_API_URL = os.getenv(
    "AI_API_URL",
    "https://api.iaedu.pt/agent-chat//api/v1/agent/cmor5objoex9gfp01vm7p95jh/stream",
)
AI_API_KEY = os.getenv("AI_API_KEY", "")
AI_CHANNEL_ID = os.getenv("AI_CHANNEL_ID", "cmsq5nr5y0w9njc0164qcf5b8")

FALLBACK_AI_API_URL = os.getenv(
    "FALLBACK_AI_API_URL",
    "https://api.iaedu.pt/agent-chat//api/v1/agent/cmamvd3n40000c801qeacoad2/stream",
)
FALLBACK_AI_API_KEY = os.getenv("FALLBACK_AI_API_KEY", "")
FALLBACK_AI_CHANNEL_ID = os.getenv("FALLBACK_AI_CHANNEL_ID", "")

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen3.5:9b")
# O Ollama corta o prompt a 4096 sem avisar e o modelo responde à mesma, com
# confiança, a partir de metade do texto. Os prompts de itinerário passam disso.
OLLAMA_NUM_CTX = int(os.getenv("OLLAMA_NUM_CTX", "32768"))
# Medido no Mac: 15,5 tokens/s, e um guia de exploração completo sai em ~2600
# tokens. Aos 4000 o modelo acaba sozinho; subir mais só aumentava o tecto de
# espera sem melhorar a resposta.
OLLAMA_NUM_PREDICT = int(os.getenv("OLLAMA_NUM_PREDICT", "4000"))
LOCAL_AI = os.getenv("LOCAL_AI", "1") != "0"
# A geração leva ~170s e o modelo, se estiver frio, ainda gasta ~60s a carregar
# do disco. É o último recurso e uma resposta lenta vale mais do que nenhuma.
LOCAL_TIMEOUT = float(os.getenv("AI_LOCAL_TIMEOUT", "360"))

_RETRIES = 1     # tentativas extra por agente (rate limit costuma ser passageiro)
_BACKOFF = 5.0

PRINCIPAL, RESERVA, LOCAL = "principal", "reserva", "local"

# Chamadas concorrentes ao iaedu disparam 429 num instante — uma de cada vez.
_lock = asyncio.Lock()


class AIRateLimit(Exception):
    """Todos os agentes online recusaram por limite de pedidos."""


# ── Estado: quem respondeu e desde quando ───────────────────────────────

_rate_limited_at: Optional[float] = None
_rate_limit_msg: str = ""
_ultimo_motor: str = ""
_ultimo_motor_em: Optional[float] = None


def _note_error(content) -> bool:
    """Regista o erro do stream. Devolve True se foi rate limit."""
    global _rate_limited_at, _rate_limit_msg
    c = str(content or "")
    if "rate limit" in c.lower() or "429" in c:
        # Só se marca a 1.ª deteção, para "há X segundos" reflectir a duração
        # real do limite e não o instante da última tentativa.
        if _rate_limited_at is None:
            _rate_limited_at = time.time()
        _rate_limit_msg = c
        return True
    return False


def _marca_motor(motor: str) -> None:
    global _ultimo_motor, _ultimo_motor_em, _rate_limited_at
    _ultimo_motor, _ultimo_motor_em = motor, time.time()
    if motor != LOCAL:
        _rate_limited_at = None


def status() -> dict:
    """`degraded` é o que interessa: a app funciona, mas não com quem devia."""
    return {
        "engine": _ultimo_motor or None,
        "engine_seconds_ago": int(time.time() - _ultimo_motor_em) if _ultimo_motor_em else None,
        "rate_limited": _rate_limited_at is not None,
        "rate_limited_seconds_ago": int(time.time() - _rate_limited_at) if _rate_limited_at else None,
        "rate_limit_message": _rate_limit_msg,
        "principal": bool(AI_API_KEY),
        "fallback": bool(FALLBACK_AI_API_KEY),
        "local_enabled": LOCAL_AI,
        "local_model": OLLAMA_MODEL,
        "local_available": local_disponivel(),
        "degraded": _ultimo_motor in (RESERVA, LOCAL),
    }


# ── Degraus 1 e 2: os agentes online ────────────────────────────────────

def _form(message: str, channel_id: str) -> dict:
    return {
        "channel_id": channel_id,
        "thread_id": uuid.uuid4().hex[:20],
        "user_info": "{}",
        "message": message,
    }


def parse_agent_stream(full: str) -> tuple[str, Optional[str]]:
    """Lê o stream do agente e devolve (texto, erro).

    Há dois formatos: `token` a pingar pedaço a pedaço, e `message` com a
    resposta inteira de uma vez — ler só os tokens dava resposta vazia com a IA
    viva. Quando o agente usa pesquisa web vêm ainda mensagens vazias e uma
    `type=tool`: a boa é a última `ai` não-vazia.
    """
    tokens = ""
    mensagem_final = ""
    erro = None
    for line in full.split("\n"):
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            if not line.startswith("data:"):
                continue
            payload = line[5:].strip()
            if not payload or payload == "[DONE]":
                continue
            try:
                obj = json.loads(payload)
            except json.JSONDecodeError:
                continue
        if not isinstance(obj, dict):
            continue
        tipo = obj.get("type", "")
        content = obj.get("content", "")
        if tipo == "token" and content:
            tokens += content
        elif tipo == "message":
            if isinstance(content, dict):
                if content.get("type") in (None, "ai") and content.get("content"):
                    mensagem_final = content["content"]
            elif isinstance(content, str) and content:
                mensagem_final = content
        elif tipo == "error":
            erro = content or "erro desconhecido no agente"
        elif tipo in ("end", "done"):
            break
    return (mensagem_final or tokens).strip(), erro


def _agentes() -> list[tuple[str, str, str, str]]:
    """(motor, url, chave, canal) por ordem de preferência. Só os configurados."""
    out = []
    if AI_API_KEY:
        out.append((PRINCIPAL, AI_API_URL, AI_API_KEY, AI_CHANNEL_ID))
    if FALLBACK_AI_API_KEY:
        out.append((RESERVA, FALLBACK_AI_API_URL, FALLBACK_AI_API_KEY, FALLBACK_AI_CHANNEL_ID))
    return out


# ── Degrau 3: modelo local ──────────────────────────────────────────────

_sonda: Optional[tuple[float, bool]] = None
_TTL_SONDA = 120.0


def local_disponivel(forcar: bool = False) -> bool:
    """O Ollama responde e tem o modelo? Resultado guardado 2 minutos."""
    global _sonda
    if not LOCAL_AI:
        return False
    if not forcar and _sonda and (time.time() - _sonda[0]) < _TTL_SONDA:
        return _sonda[1]
    ok = False
    try:
        r = httpx.get(f"{OLLAMA_URL}/api/tags", timeout=2.0)
        if r.status_code == 200:
            nomes = {m.get("name", "") for m in r.json().get("models", [])}
            ok = OLLAMA_MODEL in nomes or any(
                n.split(":")[0] == OLLAMA_MODEL.split(":")[0] for n in nomes
            )
    except httpx.HTTPError:
        ok = False
    _sonda = (time.time(), ok)
    return ok


def _pergunta_local(prompt: str, *, json_mode: bool, timeout: float) -> str:
    if not local_disponivel():
        return ""
    corpo = {
        "model": OLLAMA_MODEL,
        "prompt": prompt,
        "stream": False,
        # O Qwen3.5 raciocina: com `format: json` manda a resposta para o campo
        # `thinking` e devolve `response` vazio. Sem isto, o degrau local
        # devolvia vazio sem dar um único erro.
        "think": False,
        "options": {
            "temperature": 0.2,
            "num_predict": OLLAMA_NUM_PREDICT,
            "num_ctx": OLLAMA_NUM_CTX,
        },
    }
    if json_mode:
        corpo["format"] = "json"
    try:
        r = httpx.post(f"{OLLAMA_URL}/api/generate", json=corpo, timeout=timeout)
        if r.status_code != 200:
            logger.warning("ia[local]: HTTP %s", r.status_code)
            return ""
        return (r.json().get("response") or "").strip()
    except httpx.HTTPError as e:
        logger.warning("ia[local]: %s", e)
        return ""


# ── A porta única ───────────────────────────────────────────────────────

async def ask(
    message: str,
    *,
    timeout: float = 180.0,
    json_mode: bool = True,
    allow_local: bool = True,
) -> str:
    """Agente principal → agente de reserva → modelo local.

    Devolve o texto da resposta. Levanta `AIRateLimit` quando todos os agentes
    online recusaram por limite de pedidos e o local não deu nada — assim o
    router pode responder 429 com uma mensagem que se percebe.
    """
    rate_limited = False

    # O lock cobre só os agentes online — é para eles que os pedidos em paralelo
    # disparam 429. Prender também o degrau local punha o segundo pedido a
    # esperar os 3 minutos do primeiro sem ganho nenhum (o Ollama já serializa).
    async with _lock:
        for motor, url, chave, canal in _agentes():
            for tentativa in range(_RETRIES + 1):
                texto = ""
                try:
                    async with httpx.AsyncClient(timeout=timeout) as client:
                        r = await client.post(
                            url, headers={"x-api-key": chave}, data=_form(message, canal)
                        )
                    if r.status_code != 200:
                        # Um 404 quer dizer que o agente foi apagado do lado
                        # deles; nunca pode travar a cascata.
                        logger.warning("ia[%s]: HTTP %s", motor, r.status_code)
                        if r.status_code == 429:
                            rate_limited = _note_error("rate limit (429)") or rate_limited
                        break
                    texto, erro = parse_agent_stream(r.text)
                    if erro:
                        logger.warning("ia[%s]: %s", motor, erro)
                        rate_limited = _note_error(erro) or rate_limited
                except httpx.HTTPError as e:
                    logger.warning("ia[%s]: %s", motor, e)

                if texto:
                    _marca_motor(motor)
                    logger.info("ia[%s]: %d caracteres", motor, len(texto))
                    return texto
                if tentativa < _RETRIES:
                    await asyncio.sleep(_BACKOFF)

    if allow_local:
        # O Ollama é síncrono e demora minutos: fora do event loop para não
        # prender os outros pedidos da app. O tecto é o dele (`LOCAL_TIMEOUT`)
        # e não o `timeout` dos agentes online — são velocidades diferentes, e
        # cortá-lo pelo dos agentes matava-o a meio da geração.
        texto = await asyncio.to_thread(
            _pergunta_local, message, json_mode=json_mode, timeout=LOCAL_TIMEOUT,
        )
        if texto:
            _marca_motor(LOCAL)
            logger.warning(
                "ia[local]: os agentes online não responderam, resposta dada "
                "pelo modelo do Mac (%d caracteres)", len(texto)
            )
            return texto

    if rate_limited:
        raise AIRateLimit(_rate_limit_msg or "rate limit")
    logger.error("ia: nenhum motor respondeu")
    return ""
