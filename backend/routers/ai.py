import json
import uuid

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from auth import get_current_user
import models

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


async def _call_ai(message: str) -> str:
    thread_id = str(uuid.uuid4()).replace("-", "")[:20]

    async with httpx.AsyncClient(timeout=60.0) as client:
        # Build multipart form data
        data = {
            "channel_id": AI_CHANNEL_ID,
            "thread_id": thread_id,
            "user_info": "{}",
            "message": message,
        }

        response = await client.post(
            AI_ENDPOINT,
            data=data,
            headers={
                "x-api-key": AI_API_KEY,
            },
        )

        if response.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail=f"AI service error: {response.status_code}",
            )

        return response.text


def _parse_ai_response(raw: str) -> dict:
    """Extract JSON from AI streaming response.
    The API returns newline-delimited JSON objects with type=token for content chunks.
    """
    # Collect all token content from the stream
    parts = []
    for line in raw.split("\n"):
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
            if obj.get("type") == "token":
                parts.append(obj.get("content", ""))
        except json.JSONDecodeError:
            continue

    text = "".join(parts)

    # Remove markdown code fences if present
    text = text.replace("```json", "").replace("```", "").strip()

    # Find JSON object in the text
    start = text.find("{")
    end = text.rfind("}") + 1
    if start == -1 or end == 0:
        return None

    json_str = text[start:end]

    try:
        return json.loads(json_str)
    except json.JSONDecodeError:
        return None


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
