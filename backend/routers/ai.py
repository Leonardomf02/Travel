import asyncio
import json
import logging
import uuid
from datetime import date as date_type, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
import models

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)
if not any(isinstance(h, logging.FileHandler) and getattr(h, "baseFilename", "").endswith("travel-ai.log") for h in logger.handlers):
    _fh = logging.FileHandler("/tmp/travel-ai.log")
    _fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    logger.addHandler(_fh)

# Serialize all IAEdu calls — concurrent requests trigger 429 quickly.
_ai_lock = asyncio.Lock()

router = APIRouter(prefix="/api/ai", tags=["ai"])

AI_ENDPOINT = "https://api.iaedu.pt/agent-chat//api/v1/agent/cmamvd3n40000c801qeacoad2/stream"
AI_API_KEY = "sk-usr-bigp0691owattw2ia0z3wdzgw46mbsb6w0z"
AI_CHANNEL_ID = "cmnauzuoxjik3hv01gjna24hw"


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


class AIRateLimit(Exception):
    pass


async def _call_ai(message: str, timeout: float = 120.0) -> str:
    thread_id = str(uuid.uuid4()).replace("-", "")[:20]

    async with _ai_lock:
        async with httpx.AsyncClient(timeout=timeout) as client:
            data = {
                "channel_id": AI_CHANNEL_ID,
                "thread_id": thread_id,
                "user_info": "{}",
                "message": message,
            }
            response = await client.post(
                AI_ENDPOINT,
                data=data,
                headers={"x-api-key": AI_API_KEY},
            )

        if response.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail=f"AI service error: {response.status_code}",
            )

        body = response.text
        # The stream itself may carry a `type=error` event (e.g. rate limit) with HTTP 200.
        if '"type": "error"' in body or '"type":"error"' in body:
            for line in body.split("\n"):
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if obj.get("type") == "error":
                    content = obj.get("content", "")
                    logger.warning(f"AI stream error event: {content}")
                    if "rate limit" in content.lower() or "429" in content:
                        raise AIRateLimit(content)
                    raise HTTPException(status_code=502, detail=f"AI stream error: {content}")
        return body


def _extract_token_text(raw: str) -> str:
    """Concatenate all `type=token` content chunks from the streaming response."""
    parts = []
    for line in raw.split("\n"):
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if obj.get("type") == "token":
            parts.append(obj.get("content", ""))
    return "".join(parts).replace("```json", "").replace("```", "").strip()


def _repair_truncated_json(text: str):
    """Best-effort parse of a possibly-truncated JSON object.

    Walks the text tracking string/escape state and the container stack. Marks
    a 'safe truncation point' after every fully-completed value (closed string
    in value position, closed }/], or terminated primitive) and before every
    `,`. If the input doesn't parse as-is, truncate to the last safe point,
    drop a trailing comma, and append the missing closers.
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
                    safe = i + 1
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
            safe = i + 1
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
            safe = i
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
                safe = j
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

    closers = "".join("}" if c == "{" else "]" for c in reversed(stack))
    candidate = prefix + closers
    try:
        return json.loads(candidate)
    except json.JSONDecodeError as e:
        logger.warning(f"JSON repair failed: {e}. Tail of candidate: {candidate[-200:]!r}")
        return None


def _parse_ai_response(raw: str):
    """Return list of repaired JSON candidates from the AI stream."""
    text = _extract_token_text(raw)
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
    """Check if the AI response has the expected structure."""
    if not isinstance(data, dict):
        return False
    if "attractions" not in data or "food" not in data or "accommodation" not in data:
        return False
    attractions = data.get("attractions", {})
    if not isinstance(attractions, dict):
        return False
    if "free" not in attractions or "paid" not in attractions:
        return False
    return True


class CountryRequest(BaseModel):
    country: str


def _serialize_guide(g: models.CountryGuide) -> dict:
    try:
        data = json.loads(g.data_json)
    except (json.JSONDecodeError, TypeError):
        data = {}
    return {
        "id": g.id,
        "country": g.country,
        "created_at": g.created_at.isoformat() if g.created_at else None,
        "data": data,
    }


@router.get("/country/guides")
def list_country_guides(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    guides = (
        db.query(models.CountryGuide)
        .filter(models.CountryGuide.user_id == current_user.id)
        .order_by(models.CountryGuide.created_at.desc())
        .all()
    )
    return [_serialize_guide(g) for g in guides]


@router.delete("/country/guides/{guide_id}")
def delete_country_guide(
    guide_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    guide = (
        db.query(models.CountryGuide)
        .filter(
            models.CountryGuide.id == guide_id,
            models.CountryGuide.user_id == current_user.id,
        )
        .first()
    )
    if not guide:
        raise HTTPException(status_code=404, detail="Guia não encontrado")
    db.delete(guide)
    db.commit()
    return {"ok": True}


@router.post("/country")
async def explore_country(
    req: CountryRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Guia de exploração de um país gerado por IA: dias recomendados,
    cidades com nota 0-10, spots, factos curiosos e info prática."""
    country = (req.country or "").strip()
    if not country:
        raise HTTPException(status_code=400, detail="País em falta")

    prompt = (
        "És um especialista em viagens. Dá-me um guia de exploração para o país: "
        + country
        + ".\n\n"
        "Responde APENAS com JSON válido (sem texto antes ou depois, sem ```), "
        "com esta estrutura exacta:\n"
        "{\n"
        '  "country": "<nome do país em português>",\n'
        '  "summary": "<2-3 frases a resumir o país como destino>",\n'
        '  "recommended_days": { "min": <int>, "ideal": <int>, "max": <int> },\n'
        '  "best_time": "<melhor altura do ano para visitar>",\n'
        '  "currency": "<moeda usada>",\n'
        '  "language": "<língua(s) principal(is)>",\n'
        '  "budget_tip": "<1 frase sobre o custo/orçamento típico>",\n'
        '  "cities": [\n'
        "    {\n"
        '      "name": "<cidade ou zona>",\n'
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
        "- Inclui entre 4 e 8 cidades/zonas que valem mesmo a pena, ordenadas da maior nota para a menor.\n"
        "- 3 a 6 spots por cidade, cada um com a sua própria nota (0-10), categoria e image_query em inglês.\n"
        "- O image_query deve ser o nome real e específico do local em inglês (o nome pelo qual é conhecido internacionalmente), para encontrar fotografias reais.\n"
        "- 5 a 7 fun_facts interessantes e específicos do país.\n"
        "- A nota (0-10) reflecte quanto vale a pena visitar; sê honesto e usa a escala toda.\n"
        "- Usa apenas sítios reais; não inventes cidades nem spots.\n"
    )

    raw = await _call_ai(prompt)
    data = _repair_truncated_json(_extract_token_text(raw))
    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="A IA devolveu uma resposta inválida")

    guide = models.CountryGuide(
        user_id=current_user.id,
        country=data.get("country") or country,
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
        raw = await _call_ai(prompt)
        parsed = _parse_ai_response(raw)

        if parsed and _validate_suggestions(parsed):
            # Ensure avg_price exists
            for acc_type, default_price in {"hostel": 20, "airbnb": 50, "hotel_3star": 70, "hotel_4star": 120}.items():
                if acc_type in parsed.get("accommodation", {}):
                    if "avg_price" not in parsed["accommodation"][acc_type]:
                        parsed["accommodation"][acc_type]["avg_price"] = default_price

            return _inject_urls(parsed)
        else:
            return _inject_urls(_fallback_suggestions(req.destination, req.country))

    except HTTPException:
        raise
    except Exception:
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
        raw = await _call_ai(prompt)
        parsed = _parse_ai_response(raw)

        if parsed and _validate_more_suggestions(parsed):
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
        else:
            return {"attractions": {"free": [], "paid": []}, "food": []}

    except HTTPException:
        raise
    except Exception:
        return {"attractions": {"free": [], "paid": []}, "food": []}


# ─── Smart AI Itinerary ──────────────────────────────────────


class ItineraryRequest(BaseModel):
    trip_id: int
    prompt: str  # e.g. "Vou a Atenas mas só quero estar lá 2 dias, o resto quero ver ilhas"


class ItineraryModifyRequest(BaseModel):
    trip_id: int
    instruction: str  # e.g. "Não quero ir à ilha X" / "Quero menos praias e mais nightlife"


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


def _build_itinerary_prompt(trip: models.Trip, user: models.User, user_prompt: str) -> str:
    nights = (trip.end_date - trip.start_date).days
    profile = _profile_descriptor(user, trip.travelers or 1)
    arrival_info = f" arriving around {trip.start_time}" if trip.start_time else ""
    departure_info = f" departing around {trip.end_time}" if trip.end_time else ""

    return (
        f"You are a travel planner. Build a complete, MAXIMALLY DENSE day-by-day itinerary for someone who moves fast and wants to see absolutely everything cool.\n"
        f"- Destination: {trip.destination}, {trip.country}\n"
        f"- Dates: {trip.start_date.isoformat()} to {trip.end_date.isoformat()} ({nights} nights, {nights + 1} days){arrival_info}{departure_info}\n"
        f"- Traveler profile: {profile}\n"
        f"- Pace: FAST. They walk a lot, don't linger, and want quantity AND quality. Err on the side of MORE items per day, not fewer.\n\n"
        f"User's request:\n\"{user_prompt}\"\n\n"
        f"Tailor the plan to the request. Decide how many days in each place. If they mention islands/regions/side trips, include them. "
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
        f"Trip: {trip.destination}, {trip.country} ({trip.start_date} to {trip.end_date}, {expected_days} days total)\n"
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


def _load_history(trip: models.Trip) -> list[str]:
    if not trip.itinerary_history_json:
        return []
    try:
        data = json.loads(trip.itinerary_history_json)
        return [str(x) for x in data if x] if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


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
        f"Trip: {trip.destination}, {trip.country}\n"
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

    filled = 0
    for day_num in incomplete[:max_calls]:
        prompt = _build_single_day_prompt(trip, user, parsed, day_num, history)
        try:
            raw = await _call_ai(prompt)
        except AIRateLimit:
            logger.warning(f"Auto-fill day {day_num} hit rate limit, skipping.")
            continue
        except Exception as e:
            logger.warning(f"Auto-fill day {day_num} failed: {e}")
            continue

        candidates = _parse_ai_response(raw)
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


async def _generate_with_retry(prompt: str, attempts: int = 2) -> dict | None:
    """Try the AI a few times. Raises HTTPException(429) if rate-limited persistently."""
    rate_limit_count = 0
    for i in range(attempts):
        try:
            raw = await _call_ai(prompt)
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

        text = _extract_token_text(raw)
        candidates = _parse_ai_response(raw)
        logger.warning(
            f"AI attempt {i + 1}: raw={len(raw)}B, text={len(text)}B, "
            f"candidates={len(candidates)}. "
            f"Text head: {text[:300]!r} ... Tail: {text[-300:]!r}"
        )

        for cand in candidates:
            if _validate_itinerary(cand):
                return cand

        if candidates:
            sample_keys = list(candidates[0].keys()) if isinstance(candidates[0], dict) else []
            sizes = [
                (i, list(c.keys()) if isinstance(c, dict) else type(c).__name__)
                for i, c in enumerate(candidates)
            ]
            logger.warning(
                f"Attempt {i + 1}: {len(candidates)} JSON blocks found but none validated. "
                f"Blocks: {sizes}. First block sample: {json.dumps(candidates[0], ensure_ascii=False)[:500]}"
            )
            try:
                with open("/tmp/travel-ai-last-bad.json", "w") as f:
                    f.write("=== EXTRACTED TEXT ===\n")
                    f.write(text)
                    f.write("\n\n=== CANDIDATES ===\n")
                    f.write(json.dumps(candidates, ensure_ascii=False, indent=2))
            except Exception:
                pass
        else:
            # No JSON at all? Dump full text for inspection.
            try:
                with open("/tmp/travel-ai-last-bad.json", "w") as f:
                    f.write("=== EXTRACTED TEXT (no JSON candidates) ===\n")
                    f.write(text)
            except Exception:
                pass

    if rate_limit_count == attempts:
        raise HTTPException(
            status_code=429,
            detail="A IA está com rate limit. Espera ~30 segundos e tenta de novo.",
        )
    return None


@router.post("/itinerary")
async def generate_itinerary(
    req: ItineraryRequest,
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

    prompt = _build_itinerary_prompt(trip, current_user, req.prompt)
    parsed = await _generate_with_retry(prompt)
    if not parsed:
        raise HTTPException(
            status_code=502,
            detail="A IA não conseguiu gerar um plano válido (resposta truncada ou inválida). Tenta com uma descrição mais curta ou tenta de novo.",
        )

    _ensure_all_days(parsed, trip)
    # Make sure every day has enough items — fill the thin/empty ones via
    # single-day AI calls (which don't get truncated).
    await _autofill_incomplete_days(parsed, trip, current_user, [req.prompt])
    _recompute_total(parsed)
    trip.itinerary_json = json.dumps(parsed, ensure_ascii=False)
    trip.itinerary_prompt = req.prompt
    trip.itinerary_history_json = json.dumps([req.prompt], ensure_ascii=False)
    db.commit()

    return parsed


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

    history = _load_history(trip)
    history.append(req.instruction)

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
    trip.itinerary_json = json.dumps(parsed, ensure_ascii=False)
    trip.itinerary_history_json = json.dumps(history, ensure_ascii=False)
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
        f"Trip base: {trip.destination}, {trip.country}\n"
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

    raw = await _call_ai(prompt)
    candidates = _parse_ai_response(raw)
    day_data = next((c for c in candidates if _validate_single_day(c)), None)

    if not day_data:
        logger.warning(f"replace-day: no valid JSON. Text head: {_extract_token_text(raw)[:200]!r}")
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
    history.append(f"Dia {req.day_number} → {new_loc}")
    _recompute_total(current)
    trip.itinerary_json = json.dumps(current, ensure_ascii=False)
    trip.itinerary_history_json = json.dumps(history, ensure_ascii=False)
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
        return {"itinerary": None, "prompt": None, "history": []}
    try:
        return {
            "itinerary": json.loads(trip.itinerary_json),
            "prompt": trip.itinerary_prompt,
            "history": _load_history(trip),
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
    db.commit()
    return {"ok": True}
