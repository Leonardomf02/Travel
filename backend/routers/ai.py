import asyncio
import json
import logging
import os
import re
import tempfile
import unicodedata
from datetime import datetime, timedelta
from difflib import SequenceMatcher

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

import ai_engine
from ai_engine import AIRateLimit
from auth import get_current_user
from database import get_db
import models

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)
if not any(isinstance(h, logging.FileHandler) and getattr(h, "baseFilename", "").endswith("travel-ai.log") for h in logger.handlers):
    _fh = logging.FileHandler(os.path.join(tempfile.gettempdir(), "travel-ai.log"))
    _fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    logger.addHandler(_fh)
    # Quem respondeu (ou não) fica no mesmo ficheiro que o resto: à pergunta
    # "porque é que a IA não funcionou" responde-se num sítio só.
    ai_engine.logger.setLevel(logging.INFO)
    ai_engine.logger.addHandler(_fh)

router = APIRouter(prefix="/api/ai", tags=["ai"])


class SuggestionsRequest(BaseModel):
    destination: str
    country: str
    nights: int = 3
    travelers: int = 1
    check_in: str = ""   # YYYY-MM-DD
    check_out: str = ""  # YYYY-MM-DD


class MoreSuggestionsRequest(BaseModel):
    destination: str
    country: str
    nights: int = 3
    travelers: int = 1
    check_in: str = ""
    check_out: str = ""
    existing_attractions: list[str] = []
    existing_food: list[str] = []


def _build_booking_urls(destination: str, country: str, check_in: str, check_out: str, travelers: int) -> dict:
    """Build Booking.com and Airbnb URLs with real dates and guest count."""
    import urllib.parse

    dest_q = urllib.parse.quote(f"{destination}, {country}")
    dest_simple = urllib.parse.quote(destination)

    # Booking.com parameters
    booking_base = f"https://www.booking.com/searchresults.html?ss={dest_q}"
    if check_in and check_out:
        booking_base += f"&checkin={check_in}&checkout={check_out}"
    booking_base += f"&group_adults={travelers}&no_rooms=1"

    # Airbnb parameters
    airbnb_base = f"https://www.airbnb.com/s/{dest_simple}/homes?adults={travelers}"
    if check_in and check_out:
        airbnb_base += f"&checkin={check_in}&checkout={check_out}"

    return {
        "hostel": f"{booking_base}&nflt=ht_id%3D203",
        "airbnb": airbnb_base,
        "hotel_3star": f"{booking_base}&nflt=class%3D3",
        "hotel_4star": f"{booking_base}&nflt=class%3D4",
    }


def _build_prompt(destination: str, country: str, nights: int) -> str:
    return (
        f"I'm planning a trip to {destination}, {country} for {nights} nights. "
        f"Give me REAL, SPECIFIC travel suggestions. Use actual names of real places that exist. "
        f"Output the following **exact** JSON format, no extra text, no markdown, just raw JSON:\n"
        f'{{\n'
        f'  "attractions": {{\n'
        f'    "free": [{{"name": "REAL PLACE NAME", "description": "2-3 sentence description", "neighborhood": "area/district name", "category": "museum|park|church|viewpoint|market|square|monument|bridge|street"}}],\n'
        f'    "paid": [{{"name": "REAL PLACE NAME", "description": "2-3 sentence description", "neighborhood": "area/district", "price": 15, "category": "museum|tour|palace|show|experience|park"}}]\n'
        f'  }},\n'
        f'  "food": [{{"name": "REAL RESTAURANT NAME", "description": "What makes it special, 2 sentences", "neighborhood": "area/district", "type": "Traditional|Street Food|Cafe|Fine Dining|Bakery|Bar", "price_range": "€5-10", "must_try": "specific dish name"}}],\n'
        f'  "accommodation": {{\n'
        f'    "hostel": {{"avg_price": 20}},\n'
        f'    "airbnb": {{"avg_price": 50}},\n'
        f'    "hotel_3star": {{"avg_price": 70}},\n'
        f'    "hotel_4star": {{"avg_price": 120}}\n'
        f'  }}\n'
        f'}}\n\n'
        f"IMPORTANT: Give me 10 free attractions, 10 paid attractions, 10 food/restaurant spots. "
        f"Use REAL names of places that actually exist in {destination}. Include the neighborhood/area for each. "
        f"Use realistic 2026 prices in EUR. Only output valid JSON, nothing else."
    )


def _build_more_prompt(destination: str, country: str, nights: int, existing_attractions: list[str], existing_food: list[str]) -> str:
    exclude_list = ", ".join(existing_attractions + existing_food)
    return (
        f"I'm planning a trip to {destination}, {country} for {nights} nights. "
        f"Give me MORE REAL, SPECIFIC travel suggestions. These are places I ALREADY HAVE, do NOT repeat them: {exclude_list}. "
        f"Give me COMPLETELY DIFFERENT places. Output the following **exact** JSON format, no extra text, no markdown, just raw JSON:\n"
        f'{{\n'
        f'  "attractions": {{\n'
        f'    "free": [{{"name": "REAL PLACE NAME", "description": "2-3 sentence description", "neighborhood": "area/district name", "category": "museum|park|church|viewpoint|market|square|monument|bridge|street"}}],\n'
        f'    "paid": [{{"name": "REAL PLACE NAME", "description": "2-3 sentence description", "neighborhood": "area/district", "price": 15, "category": "museum|tour|palace|show|experience|park"}}]\n'
        f'  }},\n'
        f'  "food": [{{"name": "REAL RESTAURANT NAME", "description": "What makes it special, 2 sentences", "neighborhood": "area/district", "type": "Traditional|Street Food|Cafe|Fine Dining|Bakery|Bar", "price_range": "€5-10", "must_try": "specific dish name"}}]\n'
        f'}}\n\n'
        f"IMPORTANT: Give me 10 free attractions, 10 paid attractions, 10 food/restaurant spots. "
        f"ALL must be DIFFERENT from the ones listed above. Use REAL names of places that actually exist in {destination}. "
        f"Include the neighborhood/area for each. Use realistic 2026 prices in EUR. Only output valid JSON, nothing else."
    )


RATE_LIMIT_MSG = "A IA está com rate limit. Espera ~30 segundos e tenta de novo."
SEM_IA_MSG = (
    "Nenhum motor de IA respondeu (agente principal, reserva e modelo local). "
    "Vê o estado em /api/ai/status."
)


SEM_IA_ITINERARIO_MSG = (
    "Os agentes de IA não responderam (rate limit ou fora de serviço). O plano de "
    "viagem não é gerado pelo modelo local. Espera uns minutos e tenta de novo."
)

# O itinerário é a única tarefa com restrições em cadeia: N sítios, N dias, e uma
# lista de sítios que o utilizador pediu à mão. O modelo local (9B) não as segura
# — devolveu planos que punham restaurantes de Berlim em Hamburgo e ignoravam por
# completo os sítios pedidos, com um resumo a garantir que os tinha incluído.
# Dizer que a IA está indisponível é mais honesto do que entregar isso.
ITINERARY_ALLOW_LOCAL = False


async def _call_ai(message: str, timeout: float = 180.0, *, allow_local: bool = True) -> str:
    """Texto da resposta da IA, vindo do primeiro dos motores que responder.

    A cascata (agente principal → reserva → modelo local) vive no `ai_engine`;
    aqui só se limpa o texto para o parser de JSON. `allow_local=False` corta o
    último degrau para tarefas onde uma resposta fraca é pior do que nenhuma.
    """
    return _clean_text(
        await ai_engine.ask(message, timeout=timeout, allow_local=allow_local)
    )


def _clean_text(text: str) -> str:
    """Tira cercas de markdown que os modelos teimam em pôr à volta do JSON."""
    return _human((text or "").replace("```json", "").replace("```", "").strip())


def _human(text: str) -> str:
    """Tira os travessões (—) que denunciam texto escrito por IA. Só mexe dentro
    do texto, nunca na estrutura do JSON. Também se aplica ao que já está
    guardado, ao ler."""
    if not text:
        return text
    text = re.sub(r"\s+—\s+", ", ", text)
    text = re.sub(r"(\d)\s*–\s*(\d)", r"\1 a \2", text)
    return text.replace("—", ", ").replace(" – ", ", ")


def _repair_truncated_json(text: str):
    """Best-effort parse of a possibly-truncated JSON object.

    Walks the text tracking string/escape state and the container stack. Marks
    a 'safe truncation point' after every fully-completed value (closed string
    in value position, closed }/], or terminated primitive) and before every
    `,`. If the input doesn't parse as-is, truncate to the last safe point,
    drop a trailing comma, and append the missing closers.

    Cada ponto seguro guarda a pilha DAQUELE ponto. Usar a pilha do fim do texto
    fechava containers abertos depois do corte: uma resposta cortada a meio de
    um item novo (`...}, {"type": "activ`) ganhava um `}` a mais e não abria —
    e como os itinerários longos truncam quase sempre assim, o pedido acabava
    em 502 depois de minutos à espera.
    """
    text = text.strip()
    if not text or text[0] != "{":
        # Try to locate the first '{' anyway.
        idx = text.find("{")
        if idx == -1:
            return None
        text = text[idx:]

    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    stack: list[str] = []
    in_str = False
    esc = False
    awaiting_value = False
    safe = None  # length of usable prefix
    safe_stack: list[str] = []  # containers abertos NESSE ponto

    def marca(pos: int) -> None:
        nonlocal safe, safe_stack
        safe = pos
        safe_stack = list(stack)

    n = len(text)
    i = 0
    while i < n:
        ch = text[i]
        if esc:
            esc = False
            i += 1
            continue
        if ch == "\\":
            esc = True
            i += 1
            continue
        if in_str:
            if ch == '"':
                in_str = False
                # If this was a value (we were awaiting one), mark safe.
                if awaiting_value:
                    awaiting_value = False
                    marca(i + 1)
            i += 1
            continue
        if ch == '"':
            in_str = True
            i += 1
            continue
        if ch == "{":
            stack.append("{")
            awaiting_value = False  # expecting a key next
            i += 1
            continue
        if ch == "[":
            stack.append("[")
            awaiting_value = True  # array elements are values
            i += 1
            continue
        if ch in "}]":
            if stack:
                stack.pop()
            awaiting_value = False
            marca(i + 1)
            if not stack:
                # Root closed — try parsing the prefix.
                try:
                    return json.loads(text[:i + 1])
                except json.JSONDecodeError:
                    pass
            i += 1
            continue
        if ch == ":":
            awaiting_value = True
            i += 1
            continue
        if ch == ",":
            # Position immediately before the comma is safe.
            marca(i)
            awaiting_value = (stack and stack[-1] == "[")
            i += 1
            continue
        if ch in "-0123456789tfn":
            # Read primitive up to the next structural char.
            j = i
            while j < n and text[j] not in ",}]":
                j += 1
            primitive = text[i:j].strip()
            try:
                json.loads(primitive)
                awaiting_value = False
                # Só é seguro se veio um `,`/`}`/`]` a seguir. Um número colado
                # ao fim do texto pode estar cortado — aceitar "12" quando o
                # preço era 125 é pior do que perder o item.
                if j < n:
                    marca(j)
            except json.JSONDecodeError:
                pass
            i = j
            continue
        i += 1

    if safe is None:
        return None

    prefix = text[:safe].rstrip()
    # Drop trailing comma(s) if present.
    while prefix.endswith(","):
        prefix = prefix[:-1].rstrip()

    closers = "".join("}" if c == "{" else "]" for c in reversed(safe_stack))
    candidate = prefix + closers
    try:
        return json.loads(candidate)
    except json.JSONDecodeError as e:
        logger.warning(f"JSON repair failed: {e}. Tail of candidate: {candidate[-200:]!r}")
        return None


def _parse_ai_response(text: str):
    """Return list of repaired JSON candidates from the AI response text."""
    if not text:
        return []
    repaired = _repair_truncated_json(text)
    if repaired is not None:
        return [repaired]
    return []


def _fallback_suggestions(destination: str, country: str = "") -> dict:
    """Return city-specific suggestions if AI fails. Falls back to generic if city not found."""
    city_key = destination.lower().strip()

    CITY_DATA = {
        "sofia": {
            "attractions": {
                "free": [
                    {"name": "Catedral de Alexandre Nevski", "description": "A icónica catedral ortodoxa com cúpulas douradas, um dos maiores templos ortodoxos do mundo. Interior com frescos impressionantes.", "neighborhood": "Centro", "category": "church"},
                    {"name": "Igreja de Boyana", "description": "Igreja medieval com frescos do século XIII, Património Mundial da UNESCO. Um dos exemplos mais completos de arte medieval europeia.", "neighborhood": "Boyana", "category": "church"},
                    {"name": "Jardins de Borisova Gradina", "description": "O maior e mais antigo parque de Sofia com lagos, fontes e estátuas. Perfeito para um passeio relaxante.", "neighborhood": "Borisova Gradina", "category": "park"},
                    {"name": "Mesquita Banya Bashi", "description": "Mesquita otomana do século XVI, a única mesquita funcional em Sofia. Construída sobre fontes termais naturais.", "neighborhood": "Centro", "category": "monument"},
                    {"name": "Ruínas Romanas de Serdica", "description": "Ruínas romanas do século IV descobertas durante a construção do metro. Visíveis ao ar livre no centro da cidade.", "neighborhood": "Serdica", "category": "monument"},
                    {"name": "Mercado Central de Sofia", "description": "Mercado coberto neoclássico de 1911 com produtos locais, especiarias e artesanato búlgaro.", "neighborhood": "Centro", "category": "market"},
                ],
                "paid": [
                    {"name": "Museu Nacional de História", "description": "O maior museu da Bulgária com tesouros trácios em ouro, artefactos medievais e coleções etnográficas.", "neighborhood": "Boyana", "price": 10, "category": "museum"},
                    {"name": "Museu de Arte Socialista", "description": "Coleção fascinante de arte e estátuas do período comunista búlgaro (1944-1989).", "neighborhood": "Izgrev", "price": 6, "category": "museum"},
                    {"name": "Free Sofia Tour (gorjeta)", "description": "Tour a pé de 2h pelos pontos principais. Tecnicamente grátis mas espera-se gorjeta de ~€5-10.", "neighborhood": "Centro", "price": 8, "category": "tour"},
                    {"name": "Montanha Vitosha (teleférico)", "description": "Teleférico até o topo da montanha Vitosha com vistas panorâmicas sobre Sofia. Ideal para hiking.", "neighborhood": "Vitosha", "price": 12, "category": "experience"},
                    {"name": "Galeria Nacional de Arte", "description": "Arte búlgara e europeia no antigo Palácio Real. Coleção impressionante desde a Idade Média até arte contemporânea.", "neighborhood": "Centro", "price": 6, "category": "museum"},
                    {"name": "Termas Minerais de Sofia", "description": "Banhos termais com águas minerais naturais. Sofia tem mais de 40 fontes termais.", "neighborhood": "Centro", "price": 15, "category": "experience"},
                ],
            },
            "food": [
                {"name": "Hadjidraganovite Kashti", "description": "Restaurante tradicional búlgaro numa casa de madeira histórica. Atmosfera autêntica com música ao vivo.", "neighborhood": "Centro", "type": "Traditional", "price_range": "€8-18", "must_try": "Shopska Salata e Kavarma"},
                {"name": "Skaptoburger", "description": "Os melhores hambúrgueres artesanais de Sofia. Ingredientes locais e pão feito na hora.", "neighborhood": "Oborishte", "type": "Street Food", "price_range": "€5-10", "must_try": "Classic Skapto Burger"},
                {"name": "Rainbow Factory", "description": "Café criativo e colorido com brunch e refeições vegetarianas. Muito popular entre locais.", "neighborhood": "Centro", "type": "Cafe", "price_range": "€4-12", "must_try": "Shakshuka"},
                {"name": "Made in Home", "description": "Restaurante acolhedor com cozinha búlgara moderna. Decoração vintage e porções generosas.", "neighborhood": "Oborishte", "type": "Traditional", "price_range": "€7-15", "must_try": "Meshana Skara (grelha mista)"},
                {"name": "Raketa Rakia Bar", "description": "Bar popular para provar rakia (aguardente búlgara) com tapas locais. Ambiente jovem e animado.", "neighborhood": "Centro", "type": "Bar", "price_range": "€3-10", "must_try": "Rakia flight com meze"},
                {"name": "Bagryanka", "description": "Padaria artesanal com pastéis tradicionais búlgaros. Banitsa quente feita na hora.", "neighborhood": "Lozenets", "type": "Bakery", "price_range": "€2-5", "must_try": "Banitsa (pastel de queijo)"},
            ],
            "accommodation": {
                "hostel": {"avg_price": 12, "booking_url": "https://www.booking.com/searchresults.html?ss=Sofia&nflt=ht_id%3D203"},
                "airbnb": {"avg_price": 30, "booking_url": "https://www.airbnb.com/s/Sofia--Bulgaria/homes"},
                "hotel_3star": {"avg_price": 40, "booking_url": "https://www.booking.com/searchresults.html?ss=Sofia&nflt=class%3D3"},
                "hotel_4star": {"avg_price": 65, "booking_url": "https://www.booking.com/searchresults.html?ss=Sofia&nflt=class%3D4"},
            },
        },
        "barcelona": {
            "attractions": {
                "free": [
                    {"name": "La Rambla", "description": "A avenida mais famosa de Barcelona. Passeie entre artistas de rua, bancas de flores e a atmosfera vibrante.", "neighborhood": "Ciutat Vella", "category": "street"},
                    {"name": "Parque da Ciutadella", "description": "Grande parque urbano com lago, fonte monumental e jardins. O pulmão verde do centro de Barcelona.", "neighborhood": "Born", "category": "park"},
                    {"name": "Bairro Gótico", "description": "Labirinto medieval de ruas estreitas com praças escondidas, igrejas góticas e edifícios romanos.", "neighborhood": "Barri Gòtic", "category": "square"},
                    {"name": "Praia da Barceloneta", "description": "A praia mais icónica de Barcelona com passeio marítimo, bares de praia e vista para o porto.", "neighborhood": "Barceloneta", "category": "park"},
                    {"name": "Mercado de La Boqueria", "description": "Mercado centenário no coração de Las Ramblas. Frutas frescas, sumos, tapas e marisco.", "neighborhood": "Raval", "category": "market"},
                    {"name": "Mirador de Bunkers del Carmel", "description": "O melhor miradouro gratuito de Barcelona com vista 360° da cidade e do mar.", "neighborhood": "Carmel", "category": "viewpoint"},
                ],
                "paid": [
                    {"name": "Sagrada Família", "description": "A obra-prima inacabada de Gaudí. Basílica impressionante com torres e vitrais espetaculares. Reservar online com antecedência.", "neighborhood": "Eixample", "price": 26, "category": "church"},
                    {"name": "Park Güell", "description": "Parque monumental de Gaudí com mosaicos coloridos, a famosa salamandra e vistas sobre Barcelona.", "neighborhood": "Gràcia", "price": 10, "category": "park"},
                    {"name": "Casa Batlló", "description": "Uma das casas mais originais de Gaudí. Fachada ondulante e interior com experiência imersiva.", "neighborhood": "Passeig de Gràcia", "price": 35, "category": "palace"},
                    {"name": "Camp Nou Experience", "description": "Tour pelo estádio do FC Barcelona. Museu, balneários e vista panorâmica do campo.", "neighborhood": "Les Corts", "price": 28, "category": "experience"},
                    {"name": "Museu Picasso", "description": "5.000 obras de Picasso em palácios medievais. Coleção única dos seus anos de formação em Barcelona.", "neighborhood": "Born", "price": 12, "category": "museum"},
                    {"name": "Casa Milà (La Pedrera)", "description": "Edifício modernista de Gaudí com terraço escultórico. Espetáculo noturno no telhado.", "neighborhood": "Eixample", "price": 25, "category": "palace"},
                ],
            },
            "food": [
                {"name": "Can Paixano (La Xampanyeria)", "description": "Bar de cava e tapas icónico. Sempre cheio de locais. Ambiente ruidoso e autêntico desde 1969.", "neighborhood": "Barceloneta", "type": "Bar", "price_range": "€5-12", "must_try": "Cava rosado com presunto ibérico"},
                {"name": "Bar Cañete", "description": "Tapas de alta qualidade num ambiente casual. Um dos melhores restaurantes de tapas de Barcelona.", "neighborhood": "Raval", "type": "Traditional", "price_range": "€15-35", "must_try": "Gambas al ajillo"},
                {"name": "La Boqueria - Bar Pinotxo", "description": "Pequeno bar dentro do mercado de La Boqueria. Cozinha catalã no seu melhor, fresca e sazonal.", "neighborhood": "Raval", "type": "Street Food", "price_range": "€8-18", "must_try": "Chipirones (lulas grelhadas)"},
                {"name": "Flax & Kale", "description": "Restaurante plant-based criativo com terraço. Comida saudável e fotogénica num ambiente moderno.", "neighborhood": "Raval", "type": "Cafe", "price_range": "€10-20", "must_try": "Pizza de couve-flor"},
                {"name": "Cervecería Catalana", "description": "Famosa cervejaria com pinxos e tapas excepcionais. Chega cedo para evitar filas.", "neighborhood": "Eixample", "type": "Traditional", "price_range": "€12-25", "must_try": "Tortilla de patatas e croquetas de jamón"},
                {"name": "Churrería Laietana", "description": "Churreria tradicional desde 1950. Churros crocantes com chocolate espesso.", "neighborhood": "Born", "type": "Bakery", "price_range": "€3-6", "must_try": "Churros con chocolate"},
            ],
            "accommodation": {
                "hostel": {"avg_price": 25, "booking_url": "https://www.booking.com/searchresults.html?ss=Barcelona&nflt=ht_id%3D203"},
                "airbnb": {"avg_price": 70, "booking_url": "https://www.airbnb.com/s/Barcelona--Spain/homes"},
                "hotel_3star": {"avg_price": 90, "booking_url": "https://www.booking.com/searchresults.html?ss=Barcelona&nflt=class%3D3"},
                "hotel_4star": {"avg_price": 140, "booking_url": "https://www.booking.com/searchresults.html?ss=Barcelona&nflt=class%3D4"},
            },
        },
        "lisbon": {
            "attractions": {
                "free": [
                    {"name": "Miradouro da Graça", "description": "Um dos melhores miradouros de Lisboa com vista panorâmica sobre o castelo, o rio Tejo e a cidade.", "neighborhood": "Graça", "category": "viewpoint"},
                    {"name": "Praça do Comércio", "description": "A praça monumental à beira-rio com o Arco da Rua Augusta. Ponto de partida para explorar a Baixa.", "neighborhood": "Baixa", "category": "square"},
                    {"name": "Bairro de Alfama", "description": "O bairro mais antigo de Lisboa com ruas medievais, casas de fado e o Castelo de S. Jorge ao topo.", "neighborhood": "Alfama", "category": "street"},
                    {"name": "LX Factory", "description": "Complexo industrial convertido em espaço criativo com lojas, restaurantes, galerias e livraria.", "neighborhood": "Alcântara", "category": "market"},
                    {"name": "Jardim da Estrela", "description": "Jardim romântico do século XIX com lago, quiosque e sombra das árvores centenárias.", "neighborhood": "Estrela", "category": "park"},
                    {"name": "Feira da Ladra", "description": "Mercado de pulgas ao ar livre às terças e sábados. Antiguidades, vinis e curiosidades.", "neighborhood": "Alfama", "category": "market"},
                ],
                "paid": [
                    {"name": "Torre de Belém", "description": "Monumento manuelino icónico à beira do Tejo. Património da UNESCO e símbolo dos Descobrimentos.", "neighborhood": "Belém", "price": 10, "category": "monument"},
                    {"name": "Mosteiro dos Jerónimos", "description": "Obra-prima da arquitetura manuelina. Claustro magnífico e túmulos de Vasco da Gama e Camões.", "neighborhood": "Belém", "price": 10, "category": "church"},
                    {"name": "Oceanário de Lisboa", "description": "Um dos maiores aquários da Europa com habitats oceânicos e a famosa exposição central.", "neighborhood": "Parque das Nações", "price": 25, "category": "experience"},
                    {"name": "Castelo de São Jorge", "description": "Castelo mourisco no topo de Alfama com vistas espetaculares e jardins com pavões.", "neighborhood": "Alfama", "price": 15, "category": "palace"},
                    {"name": "MAAT - Museu de Arte", "description": "Museu de arte contemporânea e tecnologia num edifício ondulante à beira do rio.", "neighborhood": "Belém", "price": 9, "category": "museum"},
                    {"name": "Elétrico 28", "description": "A viagem icónica de elétrico histórico pelas colinas de Lisboa. Passa por Alfama, Graça e Estrela.", "neighborhood": "Centro", "price": 3, "category": "experience"},
                ],
            },
            "food": [
                {"name": "Pastéis de Belém", "description": "A pastelaria mais famosa de Portugal desde 1837. Receita secreta dos pastéis de nata originais.", "neighborhood": "Belém", "type": "Bakery", "price_range": "€2-5", "must_try": "Pastel de Belém"},
                {"name": "Time Out Market", "description": "Mercado gastronómico com os melhores chefs de Lisboa sob o mesmo teto. Variedade incrível.", "neighborhood": "Cais do Sodré", "type": "Street Food", "price_range": "€8-20", "must_try": "Diferentes bancas"},
                {"name": "Cervejaria Ramiro", "description": "A melhor mariscada de Lisboa. Fila na porta mas vale cada minuto. Bifana no final é tradição.", "neighborhood": "Intendente", "type": "Traditional", "price_range": "€20-40", "must_try": "Gambas e bifana"},
                {"name": "A Cevicheria", "description": "Ceviche criativo com influência peruana e portuguesa. Restaurante do Chef Kiko Martins.", "neighborhood": "Príncipe Real", "type": "Fine Dining", "price_range": "€15-30", "must_try": "Ceviche clássico"},
                {"name": "Manteigaria", "description": "Pastéis de nata feitos à vista. Talvez os melhores de Lisboa (rivais dos de Belém).", "neighborhood": "Chiado", "type": "Bakery", "price_range": "€1-4", "must_try": "Pastel de nata quentinho"},
                {"name": "Tasca do Chico", "description": "Casa de fado autêntica com comida tradicional. Reservar com antecedência ou chegar cedo.", "neighborhood": "Bairro Alto", "type": "Traditional", "price_range": "€12-25", "must_try": "Bacalhau à Brás com fado ao vivo"},
            ],
            "accommodation": {
                "hostel": {"avg_price": 20, "booking_url": "https://www.booking.com/searchresults.html?ss=Lisbon&nflt=ht_id%3D203"},
                "airbnb": {"avg_price": 55, "booking_url": "https://www.airbnb.com/s/Lisbon--Portugal/homes"},
                "hotel_3star": {"avg_price": 75, "booking_url": "https://www.booking.com/searchresults.html?ss=Lisbon&nflt=class%3D3"},
                "hotel_4star": {"avg_price": 110, "booking_url": "https://www.booking.com/searchresults.html?ss=Lisbon&nflt=class%3D4"},
            },
        },
        "rome": {
            "attractions": {
                "free": [
                    {"name": "Fontana di Trevi", "description": "A fonte barroca mais famosa do mundo. Atira uma moeda para garantir o regresso a Roma.", "neighborhood": "Trevi", "category": "monument"},
                    {"name": "Panteão", "description": "Templo romano de 2000 anos com a maior cúpula de betão não armado do mundo. Entrada gratuita.", "neighborhood": "Centro Storico", "category": "church"},
                    {"name": "Piazza Navona", "description": "Praça barroca elegante com três fontes monumentais, artistas de rua e cafés.", "neighborhood": "Centro Storico", "category": "square"},
                    {"name": "Escadaria da Piazza di Spagna", "description": "A famosa escadaria de 135 degraus. Ponto de encontro icónico entre a praça e a Trinità dei Monti.", "neighborhood": "Spagna", "category": "monument"},
                    {"name": "Trastevere", "description": "Bairro boémio com ruas empedradas, restaurantes tradicionais e vida noturna animada.", "neighborhood": "Trastevere", "category": "street"},
                    {"name": "Villa Borghese", "description": "O maior parque público de Roma com jardins ingleses, lago, museu e vistas sobre a Piazza del Popolo.", "neighborhood": "Pinciano", "category": "park"},
                ],
                "paid": [
                    {"name": "Coliseu", "description": "O anfiteatro icónico de Roma, uma das 7 Maravilhas do Mundo Moderno. Bilhete combinado com Fórum Romano.", "neighborhood": "Centro", "price": 18, "category": "monument"},
                    {"name": "Museus do Vaticano + Capela Sistina", "description": "Coleção de arte extraordinária culminando na Capela Sistina de Michelangelo. Reservar online.", "neighborhood": "Vaticano", "price": 17, "category": "museum"},
                    {"name": "Galeria Borghese", "description": "Esculturas de Bernini e pinturas de Caravaggio num palácio do século XVII. Reserva obrigatória.", "neighborhood": "Pinciano", "price": 15, "category": "museum"},
                    {"name": "Basílica de São Pedro (cúpula)", "description": "Subir à cúpula da basílica para vistas incríveis sobre Roma e a Praça de S. Pedro.", "neighborhood": "Vaticano", "price": 8, "category": "church"},
                    {"name": "Catacumbas de São Calisto", "description": "Rede subterrânea de galerias funerárias cristãs do século II. Experiência única.", "neighborhood": "Appia Antica", "price": 8, "category": "experience"},
                    {"name": "Fórum Romano + Palatino", "description": "As ruínas do centro político da Roma Antiga. Incluído no bilhete do Coliseu.", "neighborhood": "Centro", "price": 18, "category": "monument"},
                ],
            },
            "food": [
                {"name": "Da Enzo al 29", "description": "Trattoria autêntica em Trastevere. Fila na porta mas a melhor cacio e pepe de Roma.", "neighborhood": "Trastevere", "type": "Traditional", "price_range": "€10-20", "must_try": "Cacio e Pepe"},
                {"name": "Supplizio", "description": "O melhor supplì (croquete de arroz frito) de Roma. Street food romano elevado.", "neighborhood": "Centro", "type": "Street Food", "price_range": "€3-8", "must_try": "Supplì al telefono"},
                {"name": "Roscioli Salumeria", "description": "Charcutaria e restaurante gourmet. Massas feitas à mão e seleção incrível de queijos e vinhos italianos.", "neighborhood": "Centro Storico", "type": "Fine Dining", "price_range": "€15-35", "must_try": "Carbonara e seleção de queijos"},
                {"name": "Antico Forno Roscioli", "description": "Padaria histórica com pizza al taglio perfeita. Crosta crocante e ingredientes premium.", "neighborhood": "Centro Storico", "type": "Bakery", "price_range": "€3-8", "must_try": "Pizza bianca e pizza rossa"},
                {"name": "Tazza d'Oro", "description": "Um dos cafés mais antigos de Roma, ao lado do Panteão. Espresso perfeito desde 1946.", "neighborhood": "Centro Storico", "type": "Cafe", "price_range": "€1-5", "must_try": "Granita di caffè con panna"},
                {"name": "Trapizzino", "description": "Invenção romana: triângulo de pizza recheado com pratos tradicionais. Genial.", "neighborhood": "Testaccio", "type": "Street Food", "price_range": "€4-8", "must_try": "Trapizzino de pollo alla cacciatora"},
            ],
            "accommodation": {
                "hostel": {"avg_price": 25, "booking_url": "https://www.booking.com/searchresults.html?ss=Rome&nflt=ht_id%3D203"},
                "airbnb": {"avg_price": 65, "booking_url": "https://www.airbnb.com/s/Rome--Italy/homes"},
                "hotel_3star": {"avg_price": 85, "booking_url": "https://www.booking.com/searchresults.html?ss=Rome&nflt=class%3D3"},
                "hotel_4star": {"avg_price": 130, "booking_url": "https://www.booking.com/searchresults.html?ss=Rome&nflt=class%3D4"},
            },
        },
        "berlin": {
            "attractions": {
                "free": [
                    {"name": "Portão de Brandemburgo", "description": "O monumento mais icónico de Berlim e símbolo da reunificação alemã. Iluminado à noite.", "neighborhood": "Mitte", "category": "monument"},
                    {"name": "East Side Gallery", "description": "A maior galeria ao ar livre do mundo. 1.3 km do Muro de Berlim coberto com murais artísticos.", "neighborhood": "Friedrichshain", "category": "street"},
                    {"name": "Memorial do Holocausto", "description": "2.711 blocos de betão em memória das vítimas do Holocausto. Experiência emocional e poderosa.", "neighborhood": "Mitte", "category": "monument"},
                    {"name": "Tiergarten", "description": "O Central Park de Berlim. Enorme parque com trilhos, cervejaria ao ar livre e a Coluna da Vitória.", "neighborhood": "Tiergarten", "category": "park"},
                    {"name": "Topografia do Terror", "description": "Museu gratuito no local da antiga sede da Gestapo e SS. Documentação do terror nazi.", "neighborhood": "Kreuzberg", "category": "museum"},
                    {"name": "Mauerpark (aos domingos)", "description": "Mercado de pulgas ao domingo com karaoke ao ar livre, comida de rua e ambiente festivo.", "neighborhood": "Prenzlauer Berg", "category": "market"},
                ],
                "paid": [
                    {"name": "Ilha dos Museus", "description": "Complexo de 5 museus Património da UNESCO. O Altar de Pérgamo e o Busto de Nefertiti são imperdíveis.", "neighborhood": "Mitte", "price": 19, "category": "museum"},
                    {"name": "Torre de TV (Fernsehturm)", "description": "A torre mais alta da Alemanha com plataforma panorâmica a 203m e restaurante giratório.", "neighborhood": "Alexanderplatz", "price": 22, "category": "experience"},
                    {"name": "Palácio de Charlottenburg", "description": "O maior palácio de Berlim com jardins barrocos e interiores rococó magníficos.", "neighborhood": "Charlottenburg", "price": 14, "category": "palace"},
                    {"name": "Museu DDR", "description": "Museu interativo sobre a vida quotidiana na Alemanha Oriental. Toca em tudo.", "neighborhood": "Mitte", "price": 12, "category": "museum"},
                    {"name": "Panoramapunkt", "description": "Elevador mais rápido da Europa até ao topo da Potsdamer Platz com exposição sobre Berlim.", "neighborhood": "Potsdamer Platz", "price": 11, "category": "viewpoint"},
                    {"name": "Reichstag (cúpula)", "description": "Cúpula de vidro do parlamento alemão com vista 360°. Gratuito mas reserva online obrigatória.", "neighborhood": "Mitte", "price": 0, "category": "monument"},
                ],
            },
            "food": [
                {"name": "Curry 36", "description": "A currywurst mais famosa de Berlim desde 1981. Fila constante mas anda rápido.", "neighborhood": "Kreuzberg", "type": "Street Food", "price_range": "€3-6", "must_try": "Currywurst mit Pommes"},
                {"name": "Mustafa's Gemüse Kebap", "description": "O döner kebab mais famoso de Berlim. Fila de 30-60 min mas vale a pena.", "neighborhood": "Kreuzberg", "type": "Street Food", "price_range": "€4-7", "must_try": "Gemüse Kebap (vegetais grelhados)"},
                {"name": "Markthalle Neun", "description": "Mercado histórico com Street Food Thursday às quintas. Comida de todo o mundo.", "neighborhood": "Kreuzberg", "type": "Street Food", "price_range": "€5-15", "must_try": "Variedade de bancas"},
                {"name": "House of Small Wonder", "description": "Café japonês-americano num edifício histórico. Brunch excepcional com toque asiático.", "neighborhood": "Mitte", "type": "Cafe", "price_range": "€8-18", "must_try": "Japanese Breakfast"},
                {"name": "Zur Letzten Instanz", "description": "O restaurante mais antigo de Berlim (1621). Cozinha alemã tradicional em ambiente histórico.", "neighborhood": "Mitte", "type": "Traditional", "price_range": "€12-25", "must_try": "Eisbein (joelho de porco)"},
                {"name": "Brammibal's Donuts", "description": "Donuts vegan artesanais com sabores criativos. Filas enormes ao fim de semana.", "neighborhood": "Kreuzberg", "type": "Bakery", "price_range": "€3-5", "must_try": "Peanut Butter Jelly Donut"},
            ],
            "accommodation": {
                "hostel": {"avg_price": 18, "booking_url": "https://www.booking.com/searchresults.html?ss=Berlin&nflt=ht_id%3D203"},
                "airbnb": {"avg_price": 50, "booking_url": "https://www.airbnb.com/s/Berlin--Germany/homes"},
                "hotel_3star": {"avg_price": 65, "booking_url": "https://www.booking.com/searchresults.html?ss=Berlin&nflt=class%3D3"},
                "hotel_4star": {"avg_price": 100, "booking_url": "https://www.booking.com/searchresults.html?ss=Berlin&nflt=class%3D4"},
            },
        },
        "paris": {
            "attractions": {
                "free": [
                    {"name": "Sacré-Cœur e Montmartre", "description": "Basílica branca no topo da colina com a melhor vista de Paris. Bairro dos artistas com ruas charmosas.", "neighborhood": "Montmartre", "category": "church"},
                    {"name": "Jardim du Luxembourg", "description": "Jardim palaciano elegante com fontes, estátuas e cadeiras verdes icónicas. Perfeito para um piquenique.", "neighborhood": "6ème", "category": "park"},
                    {"name": "Notre-Dame (exterior)", "description": "Catedral gótica icónica em reconstrução após o incêndio. O exterior e a Île de la Cité continuam magníficos.", "neighborhood": "Île de la Cité", "category": "church"},
                    {"name": "Pont Alexandre III", "description": "A ponte mais bela de Paris com candeeiros dourados e vista para os Invalides e Grand Palais.", "neighborhood": "7ème", "category": "bridge"},
                    {"name": "Le Marais", "description": "Bairro histórico com mansões medievais, galerias, boutiques e a vibrante Place des Vosges.", "neighborhood": "Le Marais", "category": "street"},
                    {"name": "Canal Saint-Martin", "description": "Canal pitoresco com pontes de ferro, cafés e ambiente boémio. Perfeito para passear ao pôr-do-sol.", "neighborhood": "10ème", "category": "street"},
                ],
                "paid": [
                    {"name": "Museu do Louvre", "description": "O maior museu do mundo com a Mona Lisa, Vénus de Milo e 35.000 obras. Reserve pelo menos meio dia.", "neighborhood": "1er", "price": 22, "category": "museum"},
                    {"name": "Torre Eiffel", "description": "O monumento mais visitado do mundo. Subir ao topo para a vista mais icónica sobre Paris.", "neighborhood": "7ème", "price": 26, "category": "monument"},
                    {"name": "Museu d'Orsay", "description": "Arte impressionista numa antiga estação de comboios. Monet, Renoir, Van Gogh e Degas.", "neighborhood": "7ème", "price": 16, "category": "museum"},
                    {"name": "Palácio de Versalhes", "description": "O palácio real mais opulento da Europa. Salão dos Espelhos e jardins monumentais.", "neighborhood": "Versailles", "price": 21, "category": "palace"},
                    {"name": "Catacumbas de Paris", "description": "Ossuário subterrâneo com restos de 6 milhões de parisienses. Experiência única e arrepiante.", "neighborhood": "14ème", "price": 15, "category": "experience"},
                    {"name": "Cruzeiro no Sena", "description": "Ver Paris a partir do rio. Passa por Notre-Dame, Louvre, Torre Eiffel. Especialmente bonito à noite.", "neighborhood": "Centro", "price": 16, "category": "experience"},
                ],
            },
            "food": [
                {"name": "Du Pain et des Idées", "description": "A melhor padaria artesanal de Paris desde 1889. Fachada original e pão de fermentação lenta.", "neighborhood": "10ème", "type": "Bakery", "price_range": "€3-8", "must_try": "Pain des Amis e Escargot Pistache"},
                {"name": "Le Bouillon Chartier", "description": "Restaurante histórico de 1896 com preços de cantina. Interior Belle Époque original.", "neighborhood": "9ème", "type": "Traditional", "price_range": "€10-20", "must_try": "Steak-frites e crème caramel"},
                {"name": "L'As du Fallafel", "description": "O melhor falafel de Paris no coração do Marais. Fila enorme mas anda rápido.", "neighborhood": "Le Marais", "type": "Street Food", "price_range": "€6-10", "must_try": "Falafel spécial"},
                {"name": "Café de Flore", "description": "Café lendário frequentado por Sartre e Simone de Beauvoir. Experiência parisiense clássica.", "neighborhood": "Saint-Germain", "type": "Cafe", "price_range": "€8-20", "must_try": "Chocolat chaud"},
                {"name": "Le Comptoir de la Gastronomie", "description": "Foie gras, confits e pratos tradicionais perto dos Halles. Produtos gourmet de qualidade.", "neighborhood": "1er", "type": "Fine Dining", "price_range": "€20-40", "must_try": "Foie gras mi-cuit"},
                {"name": "Breizh Café", "description": "As melhores crêpes bretãs de Paris. Ingredientes artesanais e sidra biológica.", "neighborhood": "Le Marais", "type": "Traditional", "price_range": "€8-16", "must_try": "Galette complète e crêpe au caramel"},
            ],
            "accommodation": {
                "hostel": {"avg_price": 30, "booking_url": "https://www.booking.com/searchresults.html?ss=Paris&nflt=ht_id%3D203"},
                "airbnb": {"avg_price": 80, "booking_url": "https://www.airbnb.com/s/Paris--France/homes"},
                "hotel_3star": {"avg_price": 110, "booking_url": "https://www.booking.com/searchresults.html?ss=Paris&nflt=class%3D3"},
                "hotel_4star": {"avg_price": 170, "booking_url": "https://www.booking.com/searchresults.html?ss=Paris&nflt=class%3D4"},
            },
        },
        "krakow": {
            "attractions": {
                "free": [
                    {"name": "Praça do Mercado (Rynek Główny)", "description": "A maior praça medieval da Europa. Mercado de Tecidos, Igreja de Santa Maria e artistas de rua.", "neighborhood": "Stare Miasto", "category": "square"},
                    {"name": "Bairro de Kazimierz", "description": "Antigo bairro judeu agora cheio de cafés, galerias e street art. Vida noturna vibrante.", "neighborhood": "Kazimierz", "category": "street"},
                    {"name": "Colina de Wawel (exterior)", "description": "A colina do castelo real com vistas sobre o rio Vístula. Jardins e pátio interior são grátis.", "neighborhood": "Wawel", "category": "monument"},
                    {"name": "Planty Park", "description": "Cinturão verde de 4 km que rodeia a Cidade Velha no local das antigas muralhas.", "neighborhood": "Stare Miasto", "category": "park"},
                    {"name": "Basílica de Santa Maria", "description": "Igreja gótica de tijolos com o famoso altar de Veit Stoss e o toque da corneta a cada hora.", "neighborhood": "Rynek Główny", "category": "church"},
                    {"name": "Nowa Huta", "description": "Bairro estalinista dos anos 1950 com arquitetura socialista realista única. Tour autoguiado pelo socialismo.", "neighborhood": "Nowa Huta", "category": "street"},
                ],
                "paid": [
                    {"name": "Minas de Sal de Wieliczka", "description": "Minas do século XIII com capelas de sal, lagos subterrâneos e esculturas. Património da UNESCO.", "neighborhood": "Wieliczka", "price": 25, "category": "experience"},
                    {"name": "Auschwitz-Birkenau", "description": "Museu e memorial do campo de concentração. Experiência pesada mas essencial. Reserva online obrigatória.", "neighborhood": "Oświęcim", "price": 0, "category": "museum"},
                    {"name": "Castelo de Wawel (interior)", "description": "Residência real com apartamentos de estado, tapeçarias flamengas e a espada da coroação.", "neighborhood": "Wawel", "price": 12, "category": "palace"},
                    {"name": "Museu Subterrâneo Rynek", "description": "Museu interativo sob a Praça do Mercado com artefactos medievais da cidade original.", "neighborhood": "Rynek Główny", "price": 8, "category": "museum"},
                    {"name": "Fábrica de Schindler", "description": "Museu na fábrica de Oskar Schindler sobre a ocupação nazi de Cracóvia.", "neighborhood": "Zabłocie", "price": 6, "category": "museum"},
                    {"name": "Pub Crawl em Kazimierz", "description": "Tour noturno pelos bares e caves de Kazimierz. Drinks incluídos.", "neighborhood": "Kazimierz", "price": 15, "category": "experience"},
                ],
            },
            "food": [
                {"name": "Zapiekanki em Plac Nowy", "description": "Bancas ao ar livre com zapiekanki (baguete com cogumelos e queijo gratinado). Comida de rua icónica.", "neighborhood": "Kazimierz", "type": "Street Food", "price_range": "€2-5", "must_try": "Zapiekanka com cogumelos"},
                {"name": "Milkbar Pod Temidą", "description": "Cantina comunista autêntica (milk bar) com comida caseira polaca a preços imbatíveis.", "neighborhood": "Stare Miasto", "type": "Traditional", "price_range": "€2-6", "must_try": "Pierogi ruskie"},
                {"name": "Café Camelot", "description": "Café encantador num edifício medieval. Bolos caseiros e chocolate quente num ambiente de conto de fadas.", "neighborhood": "Stare Miasto", "type": "Cafe", "price_range": "€3-10", "must_try": "Szarlotka (tarte de maçã)"},
                {"name": "Starka Restaurant", "description": "Cozinha polaca moderna num ambiente elegante. Menu degustação com pratos reinventados.", "neighborhood": "Kazimierz", "type": "Fine Dining", "price_range": "€15-30", "must_try": "Żurek (sopa azeda) e pato"},
                {"name": "Obwarzanki (vendedores de rua)", "description": "Pão circular de rua vendido em carrinhos azuis por toda a cidade. Cracóvia vende 150.000 por dia.", "neighborhood": "Por toda a cidade", "type": "Street Food", "price_range": "€0.50-1", "must_try": "Obwarzanek com sal ou sésamo"},
                {"name": "Pierogowy Raj", "description": "Paraíso dos pierogi com dezenas de variedades doces e salgadas. Feitos na hora à vista.", "neighborhood": "Stare Miasto", "type": "Traditional", "price_range": "€4-10", "must_try": "Pierogi com espinafres e queijo"},
            ],
            "accommodation": {
                "hostel": {"avg_price": 12, "booking_url": "https://www.booking.com/searchresults.html?ss=Krakow&nflt=ht_id%3D203"},
                "airbnb": {"avg_price": 35, "booking_url": "https://www.airbnb.com/s/Krakow--Poland/homes"},
                "hotel_3star": {"avg_price": 45, "booking_url": "https://www.booking.com/searchresults.html?ss=Krakow&nflt=class%3D3"},
                "hotel_4star": {"avg_price": 70, "booking_url": "https://www.booking.com/searchresults.html?ss=Krakow&nflt=class%3D4"},
            },
        },
    }

    # Check aliases
    alias_map = {
        "warsaw": "warsaw", "varsóvia": "warsaw", "varsovia": "warsaw",
        "cracóvia": "krakow", "cracovia": "krakow",
        "lisboa": "lisbon",
        "roma": "rome",
        "berlim": "berlin",
        "paris": "paris",
        "barcelona": "barcelona",
        "sófia": "sofia", "sofia": "sofia",
        "krakow": "krakow", "kraków": "krakow",
    }

    resolved = alias_map.get(city_key, city_key)

    if resolved in CITY_DATA:
        return CITY_DATA[resolved]

    # Generic fallback for unknown cities
    return {
        "attractions": {
            "free": [
                {"name": f"Centro Histórico de {destination}", "description": "Passeie pelo centro da cidade e descubra a arquitetura, praças e ruas históricas.", "neighborhood": "Centro", "category": "street"},
                {"name": f"Parques e Jardins de {destination}", "description": "Relaxe nos espaços verdes da cidade. Ideal para um passeio matinal ou piquenique.", "neighborhood": "Centro", "category": "park"},
                {"name": f"Mercado Local de {destination}", "description": "Visite o mercado tradicional e prove produtos locais, especiarias e artesanato.", "neighborhood": "Centro", "category": "market"},
                {"name": f"Miradouros de {destination}", "description": "Procure os pontos altos da cidade para vistas panorâmicas. Perfeito ao pôr-do-sol.", "neighborhood": "Centro", "category": "viewpoint"},
                {"name": f"Bairro Antigo de {destination}", "description": "Explore as ruas mais antigas da cidade com a sua atmosfera única e edifícios históricos.", "neighborhood": "Centro", "category": "street"},
                {"name": f"Igreja/Catedral Principal de {destination}", "description": "Visite o principal templo religioso da cidade com a sua arquitetura impressionante.", "neighborhood": "Centro", "category": "church"},
            ],
            "paid": [
                {"name": f"Museu Principal de {destination}", "description": "Conheça a história e cultura local no museu mais importante da cidade.", "neighborhood": "Centro", "price": 12, "category": "museum"},
                {"name": "Tour Guiado a Pé", "description": "Tour profissional de 2-3 horas pelos pontos principais com guia local.", "neighborhood": "Centro", "price": 20, "category": "tour"},
                {"name": "Experiência Cultural Local", "description": "Workshop, aula de cozinha ou experiência cultural autêntica.", "neighborhood": "Centro", "price": 30, "category": "experience"},
                {"name": f"Atração Principal de {destination}", "description": "A atração turística mais popular da cidade. Reservar online com antecedência.", "neighborhood": "Centro", "price": 15, "category": "experience"},
                {"name": "Museu de Arte", "description": "Galeria de arte com coleções locais e exposições temporárias.", "neighborhood": "Centro", "price": 10, "category": "museum"},
                {"name": "Day Trip Arredores", "description": "Excursão de meio dia aos arredores da cidade com transporte incluído.", "neighborhood": "Arredores", "price": 35, "category": "tour"},
            ],
        },
        "food": [
            {"name": "Comida de Rua Local", "description": "Prove os snacks tradicionais de rua nos mercados e bancas do centro.", "neighborhood": "Centro", "type": "Street Food", "price_range": "€3-8", "must_try": "Especialidade local"},
            {"name": "Restaurante Tradicional", "description": "Pratos típicos da região preparados com receitas tradicionais.", "neighborhood": "Centro", "type": "Traditional", "price_range": "€10-25", "must_try": "Prato regional principal"},
            {"name": "Café Popular", "description": "Café local com atmosfera autêntica, ideal para brunch ou lanche da tarde.", "neighborhood": "Centro", "type": "Cafe", "price_range": "€3-10", "must_try": "Doce regional"},
            {"name": "Restaurante Recomendado", "description": "Cozinha contemporânea com ingredientes locais e apresentação cuidada.", "neighborhood": "Centro", "type": "Fine Dining", "price_range": "€20-40", "must_try": "Menu degustação"},
            {"name": "Padaria Artesanal", "description": "Pão e doces feitos na hora com receitas tradicionais.", "neighborhood": "Centro", "type": "Bakery", "price_range": "€2-6", "must_try": "Doce/Pão local"},
            {"name": "Bar/Tasca Local", "description": "Bar autêntico com petiscos e bebidas locais. Frequentado por locais.", "neighborhood": "Centro", "type": "Bar", "price_range": "€5-15", "must_try": "Bebida típica regional"},
        ],
        "accommodation": {
            "hostel": {
                "avg_price": 20,
                "booking_url": f"https://www.booking.com/searchresults.html?ss={destination}&nflt=ht_id%3D203",
            },
            "airbnb": {
                "avg_price": 50,
                "booking_url": f"https://www.airbnb.com/s/{destination}/homes",
            },
            "hotel_3star": {
                "avg_price": 70,
                "booking_url": f"https://www.booking.com/searchresults.html?ss={destination}&nflt=class%3D3",
            },
            "hotel_4star": {
                "avg_price": 120,
                "booking_url": f"https://www.booking.com/searchresults.html?ss={destination}&nflt=class%3D4",
            },
        },
    }


def _validate_suggestions(data: dict) -> bool:
    """A resposta tem alguma coisa aproveitável?

    A régua é baixa de propósito. O pedido são 30 sítios e o JSON acaba em
    `accommodation`, por isso uma resposta truncada — o normal no modelo local —
    perde o alojamento e às vezes a comida toda. Exigir tudo mandava fora
    atracções reais da cidade para responder com o texto genérico do fallback.
    O que faltar completa-se em `_completa_suggestions`.
    """
    if not isinstance(data, dict):
        return False
    attractions = data.get("attractions")
    tem_atraccoes = isinstance(attractions, dict) and bool(
        attractions.get("free") or attractions.get("paid")
    )
    tem_comida = isinstance(data.get("food"), list) and bool(data["food"])
    return tem_atraccoes or tem_comida


def _completa_suggestions(parsed: dict, destination: str, country: str) -> dict:
    """Preenche com o fallback as secções que a IA não chegou a escrever."""
    fb = _fallback_suggestions(destination, country)

    attractions = parsed.get("attractions")
    if not isinstance(attractions, dict):
        attractions = {}
    for tipo in ("free", "paid"):
        if not attractions.get(tipo):
            attractions[tipo] = fb["attractions"][tipo]
    parsed["attractions"] = attractions

    if not parsed.get("food"):
        parsed["food"] = fb["food"]

    acc = parsed.get("accommodation")
    if not isinstance(acc, dict):
        acc = {}
    for tipo, default in fb["accommodation"].items():
        atual = acc.get(tipo)
        if not isinstance(atual, dict):
            acc[tipo] = dict(default)
        elif not isinstance(atual.get("avg_price"), (int, float)):
            atual["avg_price"] = default["avg_price"]
    parsed["accommodation"] = acc

    return parsed


@router.get("/status")
def ai_status(current_user: models.User = Depends(get_current_user)):
    """Quem está a responder às chamadas de IA. `degraded` = a app anda com a
    rede de segurança (agente de reserva ou modelo local)."""
    return ai_engine.status()


class PlaceRequest(BaseModel):
    place: str


def _serialize_guide(g: models.PlaceGuide) -> dict:
    try:
        data = json.loads(_human(g.data_json))
    except (json.JSONDecodeError, TypeError):
        data = {}
    return {
        "id": g.id,
        "place": g.name,
        "kind": g.kind,
        "region": g.region,
        "created_at": g.created_at.isoformat() if g.created_at else None,
        "data": data,
    }


@router.get("/place/guides")
def list_place_guides(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    guides = (
        db.query(models.PlaceGuide)
        .filter(models.PlaceGuide.user_id == current_user.id)
        .order_by(models.PlaceGuide.created_at.desc())
        .all()
    )
    return [_serialize_guide(g) for g in guides]


@router.delete("/place/guides/{guide_id}")
def delete_place_guide(
    guide_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    guide = (
        db.query(models.PlaceGuide)
        .filter(
            models.PlaceGuide.id == guide_id,
            models.PlaceGuide.user_id == current_user.id,
        )
        .first()
    )
    if not guide:
        raise HTTPException(status_code=404, detail="Guia não encontrado")
    db.delete(guide)
    db.commit()
    return {"ok": True}


@router.post("/place")
async def explore_place(
    req: PlaceRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Guia de exploração gerado por IA para qualquer sítio — país, região, ilha,
    cidade ou zona natural (ex. Lapland): dias recomendados, zonas com nota 0-10,
    spots, factos curiosos e info prática."""
    place = (req.place or "").strip()
    if not place:
        raise HTTPException(status_code=400, detail="Sítio em falta")

    prompt = (
        "És um especialista em viagens. Dá-me um guia de exploração para este sítio: "
        + place
        + ".\n"
        "Pode ser um país, uma região (ex. Lapland, Toscana, Patagónia), uma ilha, "
        "uma cidade ou uma zona natural — identifica tu o que é e adapta o guia.\n\n"
        "Responde APENAS com JSON válido (sem texto antes ou depois, sem ```), "
        "com esta estrutura exacta:\n"
        "{\n"
        '  "place": "<nome do sítio em português>",\n'
        '  "kind": "<país|região|ilha|cidade|natureza>",\n'
        '  "region": "<onde fica: país(es) ou zona a que pertence; se for um país, o continente>",\n'
        '  "summary": "<2-3 frases a resumir o sítio como destino>",\n'
        '  "recommended_days": { "min": <int>, "ideal": <int>, "max": <int> },\n'
        '  "best_time": "<melhor altura do ano para visitar>",\n'
        '  "currency": "<moeda usada>",\n'
        '  "language": "<língua(s) principal(is)>",\n'
        '  "budget_tip": "<1 frase sobre o custo/orçamento típico>",\n'
        '  "areas": [\n'
        "    {\n"
        '      "name": "<cidade, vila ou zona dentro do sítio>",\n'
        '      "rating": <número de 0 a 10 com 1 casa decimal>,\n'
        '      "suggested_days": <int>,\n'
        '      "why": "<1 frase: porque vale a pena>",\n'
        '      "spots": [ { "name": "<spot a visitar>", "image_query": "<nome real do local em INGLÊS para procurar fotos, ex: \'Kotor Old Town\', \'Mogren Beach Budva\'>", "description": "<1 frase>", "rating": <número de 0 a 10 com 1 casa decimal>, "category": "<museu|miradouro|praia|monumento|natureza|igreja|mercado|bairro|outro>" } ]\n'
        "    }\n"
        "  ],\n"
        '  "fun_facts": [ "<facto curioso e específico>" ]\n'
        "}\n\n"
        "Regras:\n"
        "- Texto todo em português de Portugal.\n"
        "- Escreve como uma pessoa normal: frases curtas e diretas, sem travessões (—) "
        "nem frases feitas de brochura.\n"
        "- Inclui entre 4 e 8 zonas que valem mesmo a pena, ordenadas da maior nota para a menor. "
        "Se o sítio for uma cidade, as zonas são bairros ou áreas dessa cidade.\n"
        "- 3 a 6 spots por zona, cada um com a sua própria nota (0-10), categoria e image_query em inglês.\n"
        "- O image_query deve ser o nome real e específico do local em inglês (o nome pelo qual é conhecido internacionalmente), para encontrar fotografias reais.\n"
        "- 5 a 7 fun_facts interessantes e específicos do sítio.\n"
        "- A nota (0-10) reflecte quanto vale a pena visitar; sê honesto e usa a escala toda.\n"
        "- Usa apenas sítios reais; não inventes zonas nem spots.\n"
    )

    try:
        text = await _call_ai(prompt)
    except AIRateLimit:
        raise HTTPException(status_code=429, detail=RATE_LIMIT_MSG)
    if not text:
        raise HTTPException(status_code=503, detail=SEM_IA_MSG)
    data = _repair_truncated_json(text)
    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="A IA devolveu uma resposta inválida")

    guide = models.PlaceGuide(
        user_id=current_user.id,
        name=data.get("place") or data.get("country") or place,
        kind=(data.get("kind") or "").strip() or None,
        region=(data.get("region") or "").strip() or None,
        data_json=json.dumps(data, ensure_ascii=False),
    )
    db.add(guide)
    db.commit()
    db.refresh(guide)

    return _serialize_guide(guide)


@router.post("/suggestions")
async def get_ai_suggestions(
    req: SuggestionsRequest,
    current_user: models.User = Depends(get_current_user),
):
    prompt = _build_prompt(req.destination, req.country, req.nights)

    # Build smart booking URLs with dates & travelers
    urls = _build_booking_urls(req.destination, req.country, req.check_in, req.check_out, req.travelers)

    def _inject_urls(data: dict) -> dict:
        """Replace all accommodation booking_url with smart URLs."""
        if "accommodation" in data:
            for acc_type in data["accommodation"]:
                if acc_type in urls:
                    data["accommodation"][acc_type]["booking_url"] = urls[acc_type]
                elif "booking_url" not in data["accommodation"][acc_type]:
                    data["accommodation"][acc_type]["booking_url"] = urls.get("hotel_3star", "")
        return data

    try:
        text = await _call_ai(prompt)
        # `_parse_ai_response` devolve uma LISTA de candidatos — validar a lista
        # dava sempre False e o endpoint respondia sempre com o fallback
        # estático, mesmo com a IA a funcionar.
        parsed = next((c for c in _parse_ai_response(text) if _validate_suggestions(c)), None)

        if parsed:
            return _inject_urls(
                _completa_suggestions(parsed, req.destination, req.country)
            )

        logger.warning(
            f"suggestions: sem JSON válido para {req.destination} "
            f"[{ai_engine.status()['engine']}], a usar o fallback. "
            f"Texto ({len(text)}B): {text[:200]!r}"
        )
        return _inject_urls(_fallback_suggestions(req.destination, req.country))

    except HTTPException:
        raise
    except Exception as e:
        logger.warning(f"suggestions falhou para {req.destination}: {e}")
        return _inject_urls(_fallback_suggestions(req.destination, req.country))


def _validate_more_suggestions(data: dict) -> bool:
    """Check if the 'more' AI response has at least attractions or food."""
    if not isinstance(data, dict):
        return False
    has_attractions = (
        isinstance(data.get("attractions"), dict)
        and (data["attractions"].get("free") or data["attractions"].get("paid"))
    )
    has_food = isinstance(data.get("food"), list) and len(data["food"]) > 0
    return has_attractions or has_food


@router.post("/suggestions/more")
async def get_more_suggestions(
    req: MoreSuggestionsRequest,
    current_user: models.User = Depends(get_current_user),
):
    prompt = _build_more_prompt(
        req.destination, req.country, req.nights,
        req.existing_attractions, req.existing_food,
    )

    try:
        candidates = _parse_ai_response(await _call_ai(prompt))
        parsed = next((c for c in candidates if _validate_more_suggestions(c)), None)

        if parsed:
            # Return only attractions and food (no accommodation)
            result = {
                "attractions": parsed.get("attractions", {"free": [], "paid": []}),
                "food": parsed.get("food", []),
            }
            # Ensure structure
            if "free" not in result["attractions"]:
                result["attractions"]["free"] = []
            if "paid" not in result["attractions"]:
                result["attractions"]["paid"] = []
            return result

        logger.warning(f"suggestions/more: sem JSON válido para {req.destination}.")
        return {"attractions": {"free": [], "paid": []}, "food": []}

    except HTTPException:
        raise
    except Exception as e:
        logger.warning(f"suggestions/more falhou para {req.destination}: {e}")
        return {"attractions": {"free": [], "paid": []}, "food": []}


# ─── Smart AI Itinerary ──────────────────────────────────────


class ItineraryRequest(BaseModel):
    trip_id: int
    prompt: str  # e.g. "Vou a Atenas mas só quero estar lá 2 dias, o resto quero ver ilhas"


class ItineraryModifyRequest(BaseModel):
    trip_id: int
    instruction: str  # e.g. "Não quero ir à ilha X" / "Quero menos praias e mais nightlife"
    # True quando o texto foi construído pela app (botões de "incluir o que
    # falta", remover/substituir item) em vez de escrito pelo utilizador.
    auto: bool = False


class ItineraryReplaceDayRequest(BaseModel):
    trip_id: int
    day_number: int
    new_location: str
    extra: str = ""  # optional extra hint, e.g. "focus on beaches"


def _profile_descriptor(user: models.User, travelers: int) -> str:
    parts = [f"{travelers} traveler{'s' if travelers != 1 else ''}"]
    if user.age:
        parts.append(f"age {user.age}")
    if user.is_student:
        parts.append("student (EU student discounts apply where eligible)")
    budget_map = {
        "low": "tight budget — prefer free attractions, street food, hostels, public transport",
        "mid": "moderate budget — mix of free and paid, casual restaurants, mid-range hotels",
        "high": "comfortable budget — premium attractions, nice restaurants, taxis ok, 4-star hotels",
    }
    if user.budget_level in budget_map:
        parts.append(budget_map[user.budget_level])
    return ", ".join(parts)


def _output_schema_text() -> str:
    return (
        '{\n'
        '  "summary": "1-2 sentence trip summary",\n'
        '  "rules": ["bullet rule 1 in Portuguese (PT-PT)", "bullet rule 2", ...],\n'
        '  "country_tips": [\n'
        '    {"title": "Short tip title (≤8 words, PT-PT)", "description": "1-2 sentences with concrete actionable info specific to the destination country. Include EXACT numbers (prices in EUR, ages, durations) and proper names of passes / cards / services.", "category": "saving"},\n'
        '    {"title": "(another tip)", "description": "(...)", "category": "transport"}\n'
        '  ],\n'
        '  "total_estimated_cost": 850,\n'
        '  "days": [\n'
        '    {\n'
        '      "day_number": 1,\n'
        '      "date": "YYYY-MM-DD",\n'
        '      "location": "City/Island name",\n'
        '      "title": "Short day title (e.g. \\"Arrival & Acropolis\\")",\n'
        '      "items": [\n'
        '        {"type": "transport", "name": "Airport to center", "description": "Take Metro Line 3 from Athens Airport to Syntagma. ~40min.", "price": 9, "duration": "40min", "image_query": "Athens Metro"},\n'
        '        {"type": "attraction", "name": "Acropolis", "description": "Iconic ancient citadel.", "neighborhood": "Plaka", "price": 20, "price_note": "Free for EU students <25", "duration": "3h", "image_query": "Acropolis Athens"},\n'
        '        {"type": "food", "name": "O Thanasis", "description": "Famous souvlaki spot since 1964.", "neighborhood": "Monastiraki", "price": 12, "must_try": "Kebab plate", "image_query": "Monastiraki Athens"},\n'
        '        {"type": "tip", "description": "Buy a 24h Athens transport pass for 4.50€."}\n'
        '      ],\n'
        '      "estimated_day_cost": 60\n'
        '    }\n'
        '  ]\n'
        '}'
    )


def _shared_rules(nights_total: int) -> str:
    return (
        f"GENERAL RULES (apply ALWAYS):\n"
        f"- Cover every single day from start_date to end_date inclusive ({nights_total + 1} days). NEVER skip or remove a day, even if it would be sparse — better to add more items than to drop the day.\n"
        f"- This traveler moves FAST and wants to see EVERYTHING worth visiting. Pack each day densely: 8-12 items total — typically 4-6 attractions (mix of must-see landmarks AND hidden gems / viewpoints / markets / neighbourhoods to walk), 2-3 food/café/bar stops, 1-2 activities or experiences, plus the transport segments needed to chain them. NEVER be conservative — if a place is famous, scenic, photogenic, historic, quirky, or locally-loved, INCLUDE IT. Aim for the densest realistic day possible without making it impossible to do.\n"
        f"- Order items chronologically within the day (morning → night).\n"
        f'- "rules" must be a SHORT bullet list (3-7 items) in Portuguese (PT-PT) summarising EVERY constraint the user has expressed across ALL their instructions so far. Each bullet ≤ 12 words. Examples: "2 dias em Atenas (início e fim)", "Visitar ilhas baratas", "Sem nightlife", "Budget baixo (estudante)". Update them as new instructions arrive — merge with existing, do not lose old ones unless the user contradicts them.\n'
        f'- "country_tips" must be a list of 8-15 useful, NON-OBVIOUS tips specific to the destination country (and the user profile). All written in Portuguese (PT-PT). Each tip has: "title" (short, ≤8 words), "description" (1-2 sentences with the actionable info, prices in EUR when relevant), and "category" (one of: saving, transport, culture, food, warning, practical). Examples of what to include: student discounts and the EXACT age cutoff, multi-day transport/ferry passes with prices, free-entry days at museums, scam warnings, water/wifi/ATM tips, tipping customs, useful local apps, time-saving advice (avoid lunch crowds, book online), seasonal tips, etiquette. Be SPECIFIC with numbers and names — generic platitudes are forbidden.\n'
        f'- "total_estimated_cost" must equal the sum of all "estimated_day_cost" values. Be honest. If you include accommodation, add a tip explaining it.\n'
        f"- Item types allowed: transport, attraction, food, activity, accommodation, tip.\n"
        f"- Prices in EUR per person. If the profile qualifies for a discount (EU student <26 → free entry to most EU public museums and ancient sites), USE the discounted price as `price` and put the rationale in `price_note`.\n"
        f"- image_query: short English query Wikipedia will resolve to a relevant photo (landmark + city, or dish + region).\n"
        f"- Output ONLY raw JSON. No markdown fences. No commentary. No diff format — always the COMPLETE itinerary.\n"
    )


_MONTH_NAMES_EN = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]


# Os sítios do Explorar têm tipo em português; a IA lê o prompt em inglês.
_KIND_EN = {
    "país": "country", "pais": "country", "região": "region", "regiao": "region",
    "ilha": "island", "cidade": "city", "natureza": "nature area", "zona": "area",
    "spot": "spot",
}


def _trip_places(trip: models.Trip) -> str:
    """Os sítios da viagem numa linha. Podem ser vários, e nem todos são cidades."""
    places = [c for c in (trip.cities or []) if c.get("city")]
    if not places:
        return f"{trip.destination}, {trip.country}"

    parts = []
    for p in places:
        name, region = p["city"], (p.get("country") or "").strip()
        label = name if not region or region == name else f"{name}, {region}"
        kind = _KIND_EN.get((p.get("kind") or "").strip().lower())
        if kind and kind != "city":
            label += f" (a {kind}, not a single city — plan across the places worth seeing inside it)"
        parts.append(label)
    return " + ".join(parts)


def _months_label(trip: models.Trip) -> str:
    labels = []
    for m in trip.months:
        try:
            labels.append(f"{_MONTH_NAMES_EN[int(m[5:7]) - 1]} {m[:4]}")
        except (ValueError, IndexError):
            continue
    return " or ".join(labels)


def _trip_dates_line(trip: models.Trip) -> str:
    nights = (trip.end_date - trip.start_date).days
    if trip.date_mode == "flexible":
        window = f"{trip.start_date.isoformat()} to {trip.end_date.isoformat()}"
        return (
            f"- Dates: NOT BOOKED YET. The traveler wants roughly {nights + 1} days, "
            f"travelling in {_months_label(trip) or 'a month still to decide'}. "
            f"Plan {nights + 1} days and use {window} as a provisional window for the `date` fields. "
            f"Prefer advice that holds for that time of year (weather, season, opening times) "
            f"over anything tied to an exact date.\n"
        )
    arrival_info = f" arriving around {trip.start_time}" if trip.start_time else ""
    departure_info = f" departing around {trip.end_time}" if trip.end_time else ""
    return (
        f"- Dates: {trip.start_date.isoformat()} to {trip.end_date.isoformat()} "
        f"({nights} nights, {nights + 1} days){arrival_info}{departure_info}\n"
    )


def _build_itinerary_prompt(trip: models.Trip, user: models.User, user_prompt: str) -> str:
    nights = (trip.end_date - trip.start_date).days
    profile = _profile_descriptor(user, trip.travelers or 1)

    return (
        f"You are a travel planner. Build a complete, MAXIMALLY DENSE day-by-day itinerary for someone who moves fast and wants to see absolutely everything cool.\n"
        f"- Destination: {_trip_places(trip)}\n"
        f"{_trip_dates_line(trip)}"
        f"- Traveler profile: {profile}\n"
        f"- Pace: FAST. They walk a lot, don't linger, and want quantity AND quality. Err on the side of MORE items per day, not fewer.\n\n"
        f"User's request:\n\"{user_prompt}\"\n\n"
        f"Tailor the plan to the request. Every city listed in Destination must get at least one day, and you decide how to split the days between them "
        f"(include the travel legs between cities as `transport` items). If they mention islands/regions/side trips, include them. "
        f"For each location include: must-see landmarks, hidden gems, viewpoints, the most-loved local food spots, markets, photogenic neighbourhoods to walk, and 1-2 unique experiences (sunset spot, free walking tour, rooftop bar, etc).\n\n"
        f"Output ONLY this exact raw JSON (no markdown, no prose):\n"
        f"{_output_schema_text()}\n\n"
        f"{_shared_rules(nights)}"
    )


def _compact_itinerary_summary(itin: dict) -> str:
    """A tiny summary of the current plan so the prompt isn't dominated by JSON."""
    lines = []
    for d in itin.get("days", []):
        if not isinstance(d, dict):
            continue
        n = d.get("day_number", "?")
        loc = d.get("location", "?")
        title = d.get("title", "")
        item_names = [i.get("name", "?") for i in d.get("items", []) if isinstance(i, dict)]
        names_str = ", ".join(item_names[:10]) if item_names else "(empty)"
        lines.append(f"  Day {n} — {loc} — \"{title}\" — items: {names_str}")
    return "\n".join(lines) or "  (empty)"


def _build_modify_prompt(
    trip: models.Trip,
    user: models.User,
    current_itinerary: dict,
    instruction: str,
    history: list[str],
) -> str:
    nights = (trip.end_date - trip.start_date).days
    profile = _profile_descriptor(user, trip.travelers or 1)
    history_block = "\n".join(f"  {i + 1}. \"{h}\"" for i, h in enumerate(history)) or "  (none)"
    summary = _compact_itinerary_summary(current_itinerary)
    expected_days = nights + 1

    return (
        f"You are editing an existing travel itinerary.\n"
        f"Trip: {_trip_places(trip)} ({expected_days} days total"
        f"{', dates not booked yet' if trip.date_mode == 'flexible' else f', {trip.start_date} to {trip.end_date}'})\n"
        f"Traveler profile: {profile}\n\n"
        f"FULL HISTORY of the user's instructions (oldest → newest). EVERY one still applies unless directly contradicted by a later one:\n"
        f"{history_block}\n\n"
        f"╔════════════════════════════════════════════════════════════════╗\n"
        f"║ LATEST INSTRUCTION — THIS IS WHAT YOU MUST APPLY NOW:          ║\n"
        f"╚════════════════════════════════════════════════════════════════╝\n"
        f"\"{instruction}\"\n\n"
        f"Current plan (compact summary — NOT the output schema, just so you know what's there):\n"
        f"{summary}\n\n"
        f"HOW TO APPLY THE INSTRUCTION (read carefully):\n"
        f"- If the instruction names a SPECIFIC DAY and a SPECIFIC LOCATION (e.g. \"dia 4 in Sounion\", \"day 2 ilha\"), you MUST set that day's `location` to the requested place and refill its `items` with attractions/food/transport that match the new place. Do NOT keep the old items from the previous location. NEVER keep \"Aegina\" when the user explicitly said \"Sounion\".\n"
        f"- If two days in the current plan are duplicates (same location, similar items), and the user wants \"2 islands\", make them DIFFERENT islands (e.g. Aegina + Hydra, or Aegina + Poros — pick from Saronic islands when destination is Athens).\n"
        f"- If the latest instruction says \"day X in Y\" or \"day X em Y\", treat it as a HARD requirement.\n"
        f"- ALL previous instructions still apply. Don't lose them.\n\n"
        f"OUTPUT RULES:\n"
        f"- Output the COMPLETE updated itinerary as ONE JSON object — every day from 1 to {expected_days}, every item, full structure. NEVER partial. NEVER a diff.\n"
        f"- Keep EXACTLY {expected_days} days. NEVER remove a day.\n"
        f"- Update the \"rules\" array to reflect the FULL history.\n"
        f'- "total_estimated_cost" = sum of "estimated_day_cost" values.\n\n'
        f"Output schema (raw JSON, no fences, no prose, NOTHING before the opening brace):\n"
        f"{_output_schema_text()}\n\n"
        f"{_shared_rules(nights)}\n\n"
        f"REMINDER — the user's latest instruction was: \"{instruction}\". Apply it literally."
    )


def _validate_itinerary(data: dict) -> bool:
    """Mutates `data` to fill in safe defaults for missing optional keys."""
    if not isinstance(data, dict):
        return False
    days = data.get("days")
    if not isinstance(days, list) or not days:
        return False
    for d in days:
        if not isinstance(d, dict):
            return False
        d.setdefault("items", [])
        if not isinstance(d["items"], list):
            d["items"] = []
    data.setdefault("summary", "")
    rules = data.get("rules")
    if not isinstance(rules, list):
        data["rules"] = []
    else:
        data["rules"] = [str(r) for r in rules if r]

    tips = data.get("country_tips")
    if not isinstance(tips, list):
        data["country_tips"] = []
    else:
        cleaned = []
        valid_cats = {"saving", "transport", "culture", "food", "warning", "practical"}
        for t in tips:
            if not isinstance(t, dict):
                continue
            title = str(t.get("title", "")).strip()
            description = str(t.get("description", "")).strip()
            if not title or not description:
                continue
            category = str(t.get("category", "practical")).strip().lower()
            if category not in valid_cats:
                category = "practical"
            cleaned.append({"title": title, "description": description, "category": category})
        data["country_tips"] = cleaned
    return True


def _recompute_total(itin: dict) -> None:
    """Override total_estimated_cost with the sum of estimated_day_cost values."""
    total = 0
    for d in itin.get("days", []):
        v = d.get("estimated_day_cost")
        if isinstance(v, (int, float)):
            total += v
    if total > 0:
        itin["total_estimated_cost"] = round(total)


def _ensure_all_days(parsed: dict, trip: models.Trip, fallback: dict | None = None) -> int:
    """Make sure parsed['days'] covers every day from start_date to end_date.

    Missing days are filled from `fallback` (previous itinerary) when available,
    otherwise with a placeholder that has the correct date so the user can ask
    the AI to fill it in. Returns the number of placeholder days inserted.
    """
    expected = (trip.end_date - trip.start_date).days + 1
    new_by_num = {d.get("day_number"): d for d in parsed.get("days", []) if isinstance(d, dict)}
    fb_by_num = {}
    if fallback:
        fb_by_num = {d.get("day_number"): d for d in fallback.get("days", []) if isinstance(d, dict)}

    merged = []
    placeholders = 0
    for n in range(1, expected + 1):
        day_date = (trip.start_date + timedelta(days=n - 1)).isoformat()
        day = new_by_num.get(n) or fb_by_num.get(n)
        if day is None:
            placeholders += 1
            day = {
                "day_number": n,
                "date": day_date,
                "location": trip.destination,
                "title": f"Dia {n} (por preencher)",
                "items": [],
                "estimated_day_cost": 0,
                "incomplete": True,
            }
        else:
            day["day_number"] = n
            if not day.get("date"):
                day["date"] = day_date
            day.setdefault("location", trip.destination)
            day.setdefault("title", f"Dia {n}")
            day.setdefault("items", [])
            if not isinstance(day["items"], list):
                day["items"] = []
        merged.append(day)
    parsed["days"] = merged
    if placeholders:
        logger.warning(
            f"Inserted {placeholders} placeholder day(s) for trip {trip.id} "
            f"(expected {expected}, AI returned {len(new_by_num)})"
        )
    return placeholders


def _load_entries(trip: models.Trip) -> list[dict]:
    """Histórico como entradas {"t": texto, "auto": bool}.

    Guardou-se durante muito tempo uma lista de strings; essas continuam a ler-se
    e contam como pedidos do utilizador.
    """
    if not trip.itinerary_history_json:
        return []
    try:
        data = json.loads(trip.itinerary_history_json)
    except json.JSONDecodeError:
        return []
    if not isinstance(data, list):
        return []
    entradas = []
    for x in data:
        if isinstance(x, dict):
            texto = str(x.get("t") or "")
            if texto:
                entradas.append({"t": texto, "auto": bool(x.get("auto"))})
        elif x:
            entradas.append({"t": str(x), "auto": False})
    return entradas


def _load_history(trip: models.Trip) -> list[str]:
    """Tudo o que já foi pedido, por ordem — é o contexto que a IA precisa."""
    return [e["t"] for e in _load_entries(trip)]


def _load_asks(trip: models.Trip) -> list[str]:
    """Só o que o utilizador escreveu.

    As instruções que a app gera sozinha ("refaz para incluir X", "remove Y do
    dia 3") não são pedidos: analisá-las punha as suas próprias palavras na
    lista de sítios em falta — o aviso chegou a acusar o plano de não incluir
    "Refaz".
    """
    return [e["t"] for e in _load_entries(trip) if not e["auto"]]


def _dump_history(entradas: list[dict]) -> str:
    return json.dumps(entradas, ensure_ascii=False)


MIN_ITEMS_PER_DAY = 5


def _build_single_day_prompt(
    trip: models.Trip,
    user: models.User,
    parsed: dict,
    day_num: int,
    user_history: list[str],
) -> str:
    """Prompt that asks the AI to fill a SINGLE day with 8-12 items.

    The trick: small output → no truncation. We pass the full plan as context
    so the AI keeps it consistent with the rest, but only returns one day.
    """
    profile = _profile_descriptor(user, trip.travelers or 1)
    history_block = "\n".join(f"  {i + 1}. \"{h}\"" for i, h in enumerate(user_history)) or "  (none)"

    target_day = next((d for d in parsed.get("days", []) if d.get("day_number") == day_num), None)
    target_date = (target_day or {}).get("date") or (trip.start_date + timedelta(days=day_num - 1)).isoformat()
    target_loc = (target_day or {}).get("location") or trip.destination
    target_title = (target_day or {}).get("title") or ""

    other_days_summary = []
    for d in parsed.get("days", []):
        if d.get("day_number") == day_num:
            continue
        names = [it.get("name") for it in d.get("items", []) if it.get("name")]
        other_days_summary.append({
            "day_number": d.get("day_number"),
            "date": d.get("date"),
            "location": d.get("location"),
            "title": d.get("title"),
            "item_names": names[:15],
        })

    return (
        f"You are filling in ONE single day of an existing travel plan.\n"
        f"Trip: {_trip_places(trip)}\n"
        f"Traveler profile: {profile}\n\n"
        f"FULL HISTORY of user instructions (oldest → newest, ALL apply):\n{history_block}\n\n"
        f"Other days already in the plan (so you DON'T repeat their attractions in this day):\n"
        f"{json.dumps(other_days_summary, ensure_ascii=False)}\n\n"
        f"THIS DAY (day {day_num}, date {target_date}):\n"
        f"- Suggested location (from previous plan): \"{target_loc}\"\n"
        f"- Suggested title: \"{target_title}\"\n\n"
        f"⚠ IMPORTANT — read the history above. If the user explicitly asked for THIS DAY to be in a different location (e.g. \"dia {day_num} em Sounion\", \"day {day_num} in Y\"), you MUST OVERRIDE the suggested location with what the user asked, and fill the items accordingly. The suggested location is only a starting hint — the history WINS.\n"
        f"- If 2 days both ended up in the same location and the user wanted them different (e.g. \"2 different islands\"), pick a different one for this day.\n\n"
        f"Output ONLY raw JSON for this single day (no markdown, no prose, no diff):\n"
        f'{{\n'
        f'  "day_number": {day_num},\n'
        f'  "date": "{target_date}",\n'
        f'  "location": "Final chosen location",\n'
        f'  "title": "Short day title",\n'
        f'  "items": [ ...8 to 12 items: transport + attractions + food + activities, ordered morning→night... ],\n'
        f'  "estimated_day_cost": NN\n'
        f'}}\n\n'
        f"Item types: transport, attraction, food, activity, accommodation, tip. "
        f"Schema per item: type, name, description, neighborhood, price (EUR), price_note (if discount applied), duration, image_query (short EN), must_try (food only). "
        f"Be DENSE: 8-12 items. Must-see + hidden gems + viewpoints + local food + 1-2 unique experiences. "
        f"EU student <26 → 0 price + price_note rationale for most EU public museums. "
        f"Output JUST the JSON object for this one day."
    )


def _validate_single_day(d) -> bool:
    if not isinstance(d, dict):
        return False
    if "items" not in d or not isinstance(d["items"], list):
        return False
    return True


async def _autofill_incomplete_days(
    parsed: dict,
    trip: models.Trip,
    user: models.User,
    history: list[str],
    max_calls: int = 6,
) -> int:
    """For every day below MIN_ITEMS_PER_DAY items, ask the AI to fill it.

    Each call returns a SHORT response (one day, ~8-12 items) so we don't hit
    the truncation problem. Returns the number of days actually filled.
    """
    incomplete = [
        d.get("day_number")
        for d in parsed.get("days", [])
        if isinstance(d, dict) and len(d.get("items", []) or []) < MIN_ITEMS_PER_DAY
    ]
    if not incomplete:
        return 0

    # Cada chamada ao modelo local leva ~3 minutos: seis delas eram 18 minutos
    # com o utilizador à espera de uma página. Quando a app está a andar pela
    # rede de segurança, preenchem-se os dois dias mais vazios e os restantes
    # ficam marcados para ele mandar preencher depois.
    if ai_engine.status()["engine"] == ai_engine.LOCAL:
        max_calls = min(max_calls, 2)
        logger.warning("Auto-fill a correr no modelo local: limitado a 2 dias.")

    filled = 0
    for day_num in incomplete[:max_calls]:
        prompt = _build_single_day_prompt(trip, user, parsed, day_num, history)
        try:
            text = await _call_ai(prompt, allow_local=ITINERARY_ALLOW_LOCAL)
        except AIRateLimit:
            logger.warning(f"Auto-fill day {day_num} hit rate limit, skipping.")
            continue
        except Exception as e:
            logger.warning(f"Auto-fill day {day_num} failed: {e}")
            continue

        candidates = _parse_ai_response(text)
        day_data = next((c for c in candidates if _validate_single_day(c)), None)
        if not day_data:
            logger.warning(f"Auto-fill day {day_num}: no valid JSON in response.")
            continue

        day_data["day_number"] = day_num
        day_data.pop("incomplete", None)
        for i, d in enumerate(parsed.get("days", [])):
            if d.get("day_number") == day_num:
                parsed["days"][i] = day_data
                break
        filled += 1
        logger.warning(
            f"Auto-filled day {day_num}: location='{day_data.get('location')}', "
            f"{len(day_data.get('items', []))} items."
        )

    # Detect duplicate locations across days and log (the model sometimes
    # repeats a location when the user asked for variety).
    locs_seen = {}
    for d in parsed.get("days", []):
        loc = (d.get("location") or "").strip().lower()
        if not loc:
            continue
        locs_seen.setdefault(loc, []).append(d.get("day_number"))
    dupes = {loc: nums for loc, nums in locs_seen.items() if len(nums) > 1}
    if dupes:
        logger.warning(f"Duplicate locations detected in trip {trip.id}: {dupes}")

    return filled


def _fold(s: str) -> str:
    """Sem acentos e em minúsculas, para comparar nomes escritos de maneiras diferentes."""
    s = unicodedata.normalize("NFKD", str(s or "").lower())
    return "".join(c for c in s if not unicodedata.combining(c))


# Palavras com maiúscula que começam frases ou datas — não são sítios pedidos.
_NAO_E_SITIO = {
    _fold(w) for w in (
        "Quero", "Queria", "Gostava", "Preciso", "Tenho", "Vou", "Adoro", "Faz", "Fazer",
        "Ainda", "Também", "Depois", "Mais", "Não", "Sim", "Ex", "Plano", "Dias", "Dia",
        # Verbos de comando: aparecem em maiúscula no início das instruções e
        # chegaram a ser acusados de faltar no plano ("Refaz", "Mantém").
        "Refaz", "Refazer", "Mantém", "Manter", "Inclui", "Incluir", "Remove",
        "Remover", "Tira", "Tirar", "Substitui", "Substituir", "Adiciona",
        "Adicionar", "Troca", "Trocar", "Muda", "Mudar", "Junta", "Juntar",
        # Direcções e genéricos: "o Sul", "o Norte" não são sítios pedidos.
        "Norte", "Sul", "Este", "Oeste", "Centro", "Litoral", "Interior",
        "North", "South", "East", "West", "Budget", "Hotel", "Hostel",
        "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto",
        "Setembro", "Outubro", "Novembro", "Dezembro",
        "January", "February", "March", "April", "May", "June", "July", "August",
        "September", "October", "November", "December",
    )
}

_PALAVRA_MAIUSCULA = re.compile(r"\b[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][\wÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç'-]{2,}")


def _sitios_pedidos(texto: str) -> list[str]:
    """Nomes próprios que o utilizador escreveu no pedido ("Neuschwanstein Castle").

    Heurística simples: sequências de palavras com maiúscula. Só serve para
    avisar — falhar um nome é melhor do que inventar um aviso a mais.
    """
    nomes: list[str] = []
    for frase in re.split(r"[.,;!?\n]", texto or ""):
        atual: list[str] = []
        fim_anterior = -2
        for m in _PALAVRA_MAIUSCULA.finditer(frase):
            palavra = m.group(0)
            # Só encadeia palavras coladas por um espaço ("Bavarian Alps"). Em
            # "Rothenburg ob der Tauber" o "ob der" corta o grupo — juntá-las
            # dava "Rothenburg Tauber", que não existe em lado nenhum.
            se_segue = m.start() == fim_anterior + 1
            if atual and not se_segue:
                nomes.append(" ".join(atual))
                atual = []
            fim_anterior = m.end()
            if _fold(palavra) in _NAO_E_SITIO:
                if atual:
                    nomes.append(" ".join(atual))
                    atual = []
                continue
            atual.append(palavra)
        if atual:
            nomes.append(" ".join(atual))
    return nomes


def _texto_do_plano(parsed: dict) -> str:
    """Só o que o plano tem mesmo: dias, locais e items.

    O `summary` e as `rules` ficam de fora de propósito — é lá que a IA escreve
    "cobrindo a Baviera, incluindo Neuschwanstein" enquanto os dias não têm nada
    disso. Aceitá-los como prova era deixar-se enganar pelo que ela diz de si.
    """
    partes: list[str] = []
    for d in parsed.get("days", []):
        if not isinstance(d, dict):
            continue
        partes += [str(d.get("location", "")), str(d.get("title", ""))]
        for it in d.get("items", []):
            if isinstance(it, dict):
                partes += [str(it.get("name", "")), str(it.get("description", ""))]
    return _fold(" | ".join(partes))


# Palavras que descrevem o tipo de sítio, não o sítio. "Bavarian Alps" e
# "Linderhof Palace" só se reconhecem pela primeira metade.
_GENERICOS = {
    _fold(w) for w in (
        "castle", "palace", "alps", "mountains", "mountain", "museum", "park",
        "church", "cathedral", "bridge", "lake", "river", "valley", "gardens",
        "garden", "square", "tower", "island", "national", "old", "town", "city",
        "castelo", "palacio", "alpes", "montanhas", "museu", "parque", "igreja",
        "catedral", "ponte", "lago", "rio", "vale", "jardim", "jardins", "praca",
        "torre", "ilha", "nacional", "cidade", "velha", "antiga", "centro",
    )
}


def _tokens_distintivos(nome: str) -> list[str]:
    tokens = [t for t in re.split(r"[^0-9a-z]+", _fold(nome)) if len(t) >= 4]
    fortes = [t for t in tokens if t not in _GENERICOS]
    return fortes or tokens


def _prefixo_comum(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def _token_no_plano(token: str, palavras: set[str]) -> bool:
    """O sítio aparece no plano, mesmo escrito noutra língua?

    O plano vem em português e o pedido muitas vezes em inglês: "Bavarian Alps"
    está lá como "Alpes Bávaros" e a comparação literal dizia que faltava. Um
    prefixo comum de 4 letras mais parecença geral apanha bavarian/bávaros,
    berlin/berlim e munich/munique sem apanhar linderhof/lindau.
    """
    for p in palavras:
        if p == token or p.startswith(token) or token.startswith(p):
            return True
        if _prefixo_comum(token, p) >= 4 and SequenceMatcher(None, token, p).ratio() >= 0.6:
            return True
    return False


def _coverage_gaps(trip: models.Trip, pedidos: list[str], parsed: dict) -> list[str]:
    """O que o utilizador pediu e o plano não tem.

    A IA escreve nas "regras" que vai incluir um sítio e depois não o inclui —
    e o resumo chega a garantir que incluiu. Isto compara o plano com o que foi
    pedido em vez de acreditar no que ele diz sobre si próprio.
    """
    plano = _texto_do_plano(parsed)
    palavras_plano = {w for w in re.split(r"[^0-9a-z]+", plano) if len(w) >= 4}
    em_falta: list[str] = []
    vistos: set[str] = set()

    def falta(nome: str) -> None:
        chave = _fold(nome)
        if not chave or chave in vistos:
            return
        if chave in plano:
            return
        # Basta uma das partes distintivas aparecer. Na dúvida não se avisa: um
        # aviso errado faz-se ignorar mais depressa do que um aviso a menos.
        if any(_token_no_plano(t, palavras_plano) for t in _tokens_distintivos(nome)):
            return
        vistos.add(chave)
        em_falta.append(nome)

    # Os sítios da viagem são de confiança: foram escolhidos, não adivinhados.
    for sitio in trip.cities:
        if sitio.get("city"):
            falta(sitio["city"])

    for texto in pedidos:
        for nome in _sitios_pedidos(texto):
            # Nomes muito curtos dão falsos positivos ("Ex", "Sul").
            if len(nome) >= 5:
                falta(nome)

    # "Rothenburg ob der Tauber" já cobre "Rothenburg" e "Tauber" — listar as
    # três fazia o aviso parecer maior do que o problema.
    resultado = [
        nome for nome in em_falta
        if not any(o is not nome and _fold(nome) in _fold(o) for o in em_falta)
    ]
    return resultado[:10]


def _marca_gaps(parsed: dict, trip: models.Trip, pedidos: list[str]) -> dict:
    gaps = _coverage_gaps(trip, pedidos, parsed)
    parsed["coverage_gaps"] = gaps
    if gaps:
        logger.warning(f"Plano da viagem {trip.id} não cobre: {gaps}")
    return parsed


async def _generate_with_retry(prompt: str, attempts: int = 2) -> dict | None:
    """Try the AI a few times. Raises HTTPException(429) if rate-limited persistently."""
    rate_limit_count = 0
    empty_count = 0
    for i in range(attempts):
        try:
            text = await _call_ai(prompt, allow_local=ITINERARY_ALLOW_LOCAL)
        except AIRateLimit as e:
            rate_limit_count += 1
            logger.warning(f"AI rate limit (attempt {i + 1}): {e}.")
            if i < attempts - 1:
                wait = 15
                logger.info(f"Backing off {wait}s before retry.")
                await asyncio.sleep(wait)
            continue
        except HTTPException:
            raise
        except Exception as e:
            logger.warning(f"AI call failed (attempt {i + 1}): {e}")
            continue

        if not text:
            # Nenhum dos três motores respondeu — repetir não ajuda.
            empty_count += 1
            logger.warning(f"AI attempt {i + 1}: nenhum motor respondeu.")
            continue

        candidates = _parse_ai_response(text)
        logger.warning(
            f"AI attempt {i + 1} [{ai_engine.status()['engine']}]: text={len(text)}B, "
            f"candidates={len(candidates)}. "
            f"Text head: {text[:300]!r} ... Tail: {text[-300:]!r}"
        )

        for cand in candidates:
            if _validate_itinerary(cand):
                return cand

        if candidates:
            sizes = [
                (i, list(c.keys()) if isinstance(c, dict) else type(c).__name__)
                for i, c in enumerate(candidates)
            ]
            logger.warning(
                f"Attempt {i + 1}: {len(candidates)} JSON blocks found but none validated. "
                f"Blocks: {sizes}. First block sample: {json.dumps(candidates[0], ensure_ascii=False)[:500]}"
            )
            try:
                with open(os.path.join(tempfile.gettempdir(), "travel-ai-last-bad.json"), "w") as f:
                    f.write("=== EXTRACTED TEXT ===\n")
                    f.write(text)
                    f.write("\n\n=== CANDIDATES ===\n")
                    f.write(json.dumps(candidates, ensure_ascii=False, indent=2))
            except Exception:
                pass
        else:
            # No JSON at all? Dump full text for inspection.
            try:
                with open(os.path.join(tempfile.gettempdir(), "travel-ai-last-bad.json"), "w") as f:
                    f.write("=== EXTRACTED TEXT (no JSON candidates) ===\n")
                    f.write(text)
            except Exception:
                pass

    if rate_limit_count == attempts:
        raise HTTPException(status_code=429, detail=RATE_LIMIT_MSG)
    if empty_count == attempts:
        raise HTTPException(status_code=503, detail=SEM_IA_ITINERARIO_MSG)
    return None


async def _gerar_plano(trip: models.Trip, user: models.User, pedido: str, db: Session) -> dict:
    """Gera e grava o plano da viagem. Levanta HTTPException se a IA não der.

    Serve o pedido do utilizador e a fila de repetições — o que corre no browser
    e o que corre sozinho de hora a hora têm de dar exatamente o mesmo plano.
    """
    prompt = _build_itinerary_prompt(trip, user, pedido)
    parsed = await _generate_with_retry(prompt)
    if not parsed:
        raise HTTPException(
            status_code=502,
            detail="A IA não conseguiu gerar um plano válido (resposta truncada ou inválida). Tenta com uma descrição mais curta ou tenta de novo.",
        )

    _ensure_all_days(parsed, trip)
    # Make sure every day has enough items — fill the thin/empty ones via
    # single-day AI calls (which don't get truncated).
    await _autofill_incomplete_days(parsed, trip, user, [pedido])
    _recompute_total(parsed)
    _marca_gaps(parsed, trip, [pedido])
    trip.itinerary_json = json.dumps(parsed, ensure_ascii=False)
    trip.itinerary_prompt = pedido
    trip.itinerary_history_json = _dump_history([{"t": pedido, "auto": False}])
    _limpa_fila(trip)
    db.commit()
    return parsed


def _limpa_fila(trip: models.Trip) -> None:
    trip.plan_status = None
    trip.plan_prompt = None
    trip.plan_error = None


def _estado_fila(trip: models.Trip) -> dict:
    return {
        "status": "pending",
        "prompt": trip.plan_prompt,
        "attempts": trip.plan_attempts or 0,
        "last_attempt": trip.plan_last_attempt.isoformat() if trip.plan_last_attempt else None,
        "error": trip.plan_error,
        "retry_hours": PLAN_RETRY_HOURS,
    }


def _mete_na_fila(trip: models.Trip, pedido: str, erro: str, db: Session) -> dict:
    """A IA está em baixo: guarda o pedido e deixa o servidor tentar mais tarde."""
    trip.plan_status = "pending"
    trip.plan_prompt = pedido
    trip.plan_attempts = (trip.plan_attempts or 0) + 1
    trip.plan_last_attempt = datetime.utcnow()
    trip.plan_error = erro
    db.commit()
    logger.warning(
        f"Plano da viagem {trip.id} em fila (tentativa {trip.plan_attempts}): {erro}"
    )
    return _estado_fila(trip)


@router.post("/itinerary", status_code=200)
async def generate_itinerary(
    req: ItineraryRequest,
    response: Response,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == req.trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")

    try:
        return await _gerar_plano(trip, current_user, req.prompt, db)
    except HTTPException as e:
        # Rate limit ou nenhum agente a responder não é erro do utilizador: o
        # pedido fica em fila em vez de se perder. Erros de conteúdo (502) são
        # outra coisa — repetir sozinho não os resolve.
        if e.status_code not in (429, 503):
            raise
        db.rollback()
        estado = _mete_na_fila(trip, req.prompt, str(e.detail), db)
        response.status_code = 202
        return estado


@router.post("/itinerary/{trip_id}/cancel-pending")
def cancel_pending_plan(
    trip_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    _limpa_fila(trip)
    db.commit()
    return {"ok": True}


# ── Fila: voltar a tentar os planos que ficaram por gerar ────────────────

PLAN_RETRY_HOURS = float(os.getenv("PLAN_RETRY_HOURS", "1"))
# Ao fim de dois dias a falhar, deixa de tentar — a esta altura o problema não
# é passageiro e vale mais o utilizador saber do que a fila andar sozinha.
PLAN_MAX_ATTEMPTS = int(os.getenv("PLAN_MAX_ATTEMPTS", "48"))


async def retry_pending_plans(db: Session) -> int:
    """Tenta gerar os planos que ficaram à espera. Devolve quantos saíram."""
    pendentes = (
        db.query(models.Trip)
        .filter(models.Trip.plan_status == "pending")
        .order_by(models.Trip.plan_last_attempt.asc())
        .all()
    )
    if not pendentes:
        return 0

    logger.warning(f"Fila de planos: {len(pendentes)} à espera.")
    feitos = 0
    for trip in pendentes:
        if (trip.plan_attempts or 0) >= PLAN_MAX_ATTEMPTS:
            trip.plan_status = "failed"
            db.commit()
            logger.warning(f"Plano da viagem {trip.id}: desisti ao fim de {trip.plan_attempts} tentativas.")
            continue
        try:
            await _gerar_plano(trip, trip.user, trip.plan_prompt or "", db)
            feitos += 1
            logger.warning(f"Plano da viagem {trip.id} gerado pela fila.")
        except HTTPException as e:
            db.rollback()
            _mete_na_fila(trip, trip.plan_prompt or "", str(e.detail), db)
            # Se a IA está em baixo para uma, está para todas — não se insiste.
            if e.status_code in (429, 503):
                break
        except Exception as e:
            db.rollback()
            logger.exception(f"Fila de planos: viagem {trip.id} falhou: {e}")
            _mete_na_fila(trip, trip.plan_prompt or "", str(e), db)
    return feitos


@router.post("/itinerary/modify")
async def modify_itinerary(
    req: ItineraryModifyRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == req.trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    if not trip.itinerary_json:
        raise HTTPException(status_code=400, detail="No existing itinerary to modify. Generate one first.")

    try:
        current = json.loads(trip.itinerary_json)
    except json.JSONDecodeError:
        raise HTTPException(status_code=500, detail="Stored itinerary is corrupted")

    entradas = _load_entries(trip)
    entradas.append({"t": req.instruction, "auto": bool(req.auto)})
    history = [e["t"] for e in entradas]
    asks = [e["t"] for e in entradas if not e["auto"]]

    prompt = _build_modify_prompt(trip, current_user, current, req.instruction, history)
    parsed = await _generate_with_retry(prompt)
    if not parsed:
        raise HTTPException(
            status_code=502,
            detail="A IA não conseguiu aplicar a alteração (resposta truncada ou inválida). Tenta uma instrução mais simples ou tenta de novo.",
        )

    _ensure_all_days(parsed, trip, fallback=current)
    await _autofill_incomplete_days(parsed, trip, current_user, history)
    _recompute_total(parsed)
    _marca_gaps(parsed, trip, asks)
    trip.itinerary_json = json.dumps(parsed, ensure_ascii=False)
    trip.itinerary_history_json = _dump_history(entradas)
    db.commit()

    return parsed


@router.post("/itinerary/replace-day")
async def replace_day(
    req: ItineraryReplaceDayRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Surgically rewrite a single day in a new location.

    Bypasses the full-plan rewrite entirely — sends only the target day to the
    AI with a strong, focused prompt. No truncation, no chance of the model
    ignoring the instruction because it got buried in the full JSON.
    """
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == req.trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    if not trip.itinerary_json:
        raise HTTPException(status_code=400, detail="No itinerary to edit. Generate one first.")

    try:
        current = json.loads(trip.itinerary_json)
    except json.JSONDecodeError:
        raise HTTPException(status_code=500, detail="Stored itinerary is corrupted")

    expected_days = (trip.end_date - trip.start_date).days + 1
    if req.day_number < 1 or req.day_number > expected_days:
        raise HTTPException(status_code=400, detail=f"day_number must be between 1 and {expected_days}")

    new_loc = req.new_location.strip()
    if not new_loc:
        raise HTTPException(status_code=400, detail="new_location is required")

    target_date = (trip.start_date + timedelta(days=req.day_number - 1)).isoformat()
    profile = _profile_descriptor(current_user, trip.travelers or 1)
    history = _load_history(trip)
    extra_block = f"\nADDITIONAL HINT FROM USER: \"{req.extra}\"" if req.extra else ""

    # Names of items already in other days, so the AI doesn't repeat them.
    other_names = []
    for d in current.get("days", []):
        if d.get("day_number") == req.day_number:
            continue
        for it in d.get("items", []):
            if isinstance(it, dict) and it.get("name"):
                other_names.append(it["name"])

    prompt = (
        f"You are rewriting ONE day of a travel itinerary in a NEW location.\n"
        f"Trip base: {_trip_places(trip)}\n"
        f"Traveler profile: {profile}\n\n"
        f"╔════════════════════════════════════════════════════════════════╗\n"
        f"║ HARD REQUIREMENT — DO THIS LITERALLY:                          ║\n"
        f"║ Generate day {req.day_number} ({target_date}) entirely in:     ║\n"
        f"║   →  \"{new_loc}\"                                              ║\n"
        f"╚════════════════════════════════════════════════════════════════╝\n"
        f"All items in this day must take place IN OR DIRECTLY RELATED TO \"{new_loc}\". "
        f"Include the transport from {trip.destination} to {new_loc} as the first item if it isn't already in the same city. "
        f"Include landmark attractions, hidden gems, viewpoints, food spots, and 1-2 activities that exist IN {new_loc}. "
        f"DO NOT include anything from a different city/island."
        f"{extra_block}\n\n"
        f"Already-used spot names in other days (do not repeat): {json.dumps(other_names[:40], ensure_ascii=False)}\n\n"
        f"User's overall history of instructions (for tone/budget context):\n"
        f"{chr(10).join(f'  - {h}' for h in history) or '  (none)'}\n\n"
        f"Output ONLY raw JSON for this single day:\n"
        f'{{\n'
        f'  "day_number": {req.day_number},\n'
        f'  "date": "{target_date}",\n'
        f'  "location": "{new_loc}",\n'
        f'  "title": "Short day title mentioning {new_loc}",\n'
        f'  "items": [ ...8 to 12 items, ordered morning→night... ],\n'
        f'  "estimated_day_cost": NN\n'
        f'}}\n\n'
        f"Item schema: type (transport/attraction/food/activity/accommodation/tip), name, description, neighborhood, "
        f"price (EUR per person), price_note (if discount), duration, image_query (short EN), must_try (food only). "
        f"EU student <26 → 0 price + price_note. "
        f"Output JUST the JSON object."
    )

    try:
        text = await _call_ai(prompt, allow_local=ITINERARY_ALLOW_LOCAL)
    except AIRateLimit:
        raise HTTPException(status_code=429, detail=RATE_LIMIT_MSG)
    if not text:
        raise HTTPException(status_code=503, detail=SEM_IA_ITINERARIO_MSG)

    candidates = _parse_ai_response(text)
    day_data = next((c for c in candidates if _validate_single_day(c)), None)

    if not day_data:
        logger.warning(f"replace-day: no valid JSON. Text head: {text[:200]!r}")
        raise HTTPException(
            status_code=502,
            detail="A IA não conseguiu gerar o dia. Tenta de novo ou usa uma localização mais clara.",
        )

    # Force the expected metadata so the AI can't drift.
    day_data["day_number"] = req.day_number
    day_data["date"] = target_date
    day_data["location"] = new_loc
    day_data.pop("incomplete", None)

    # Replace in the stored plan.
    days = current.get("days", [])
    replaced = False
    for i, d in enumerate(days):
        if d.get("day_number") == req.day_number:
            days[i] = day_data
            replaced = True
            break
    if not replaced:
        days.append(day_data)
        days.sort(key=lambda d: d.get("day_number", 0))
    current["days"] = days

    # Update rules implicitly via a history entry that records the choice.
    entradas = _load_entries(trip)
    entradas.append({"t": f"Dia {req.day_number} → {new_loc}", "auto": True})
    _recompute_total(current)
    _marca_gaps(current, trip, [e["t"] for e in entradas if not e["auto"]])
    trip.itinerary_json = json.dumps(current, ensure_ascii=False)
    trip.itinerary_history_json = _dump_history(entradas)
    db.commit()

    return current


@router.get("/itinerary/{trip_id}")
def get_itinerary(
    trip_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    if not trip.itinerary_json:
        return {
            "itinerary": None,
            "prompt": trip.plan_prompt,
            "history": [],
            "pending": _estado_fila(trip) if trip.plan_status == "pending" else None,
        }
    try:
        itinerary = json.loads(_human(trip.itinerary_json))
        history = _load_history(trip)
        # Planos gerados antes desta verificação não têm o campo — calcula-se na
        # leitura para o aviso também aparecer neles (não gasta IA nenhuma).
        # Recalcula-se sempre, e não só quando falta: os planos guardados antes
        # trazem avisos que já não se aplicam (chegou a haver "Refaz" na lista
        # de sítios em falta) e ficariam para sempre presos ao plano.
        itinerary["coverage_gaps"] = _coverage_gaps(trip, _load_asks(trip), itinerary)
        return {
            "itinerary": itinerary,
            "prompt": trip.itinerary_prompt,
            "history": history,
            "pending": _estado_fila(trip) if trip.plan_status == "pending" else None,
        }
    except json.JSONDecodeError:
        return {"itinerary": None, "prompt": trip.itinerary_prompt, "history": _load_history(trip)}


@router.delete("/itinerary/{trip_id}")
def delete_itinerary(
    trip_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    trip.itinerary_json = None
    trip.itinerary_prompt = None
    trip.itinerary_history_json = None
    _limpa_fila(trip)
    trip.plan_attempts = 0
    db.commit()
    return {"ok": True}
