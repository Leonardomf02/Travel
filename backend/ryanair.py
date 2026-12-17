"""Cliente Ryanair farfnd (API pública, sem key, sem quota, preços live EUR).

- get_routes(origin): destinos servidos a partir de um aeroporto (+ país de cada).
- round_trip_fares(...): por destino, a perna de ida (O→D) e a de volta (D→O)
  já separadas com data/hora/preço — usadas pelo trip_finder para combinar com
  a Wizz (ida e volta podem ser de companhias diferentes).
"""

import asyncio
import logging
import time
from dataclasses import dataclass

import httpx

logger = logging.getLogger(__name__)

BASE = "https://www.ryanair.com/api"
_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"

# Cache de rotas (mudam raramente) — TTL 24h
_routes_cache: dict = {}  # origin -> (expires_at, list[dict])
_ROUTES_TTL = 24 * 3600

# Teto de páginas farfnd (a API pagina ~26 fares; 10 páginas ≫ qualquer origem)
_MAX_PAGES = 10


async def _fares_page(client: httpx.AsyncClient, endpoint: str,
                      params: dict, page: int) -> dict | None:
    """Uma página do farfnd, com 1 retry — um rate-limit transitório numa página
    perderia silenciosamente todos os destinos das páginas seguintes."""
    for attempt in range(2):
        try:
            r = await client.get(f"{BASE}/farfnd/v4/{endpoint}",
                                 params={**params, "pageNumber": page},
                                 headers={"User-Agent": _UA}, timeout=25)
            if r.status_code == 200:
                return r.json()
            logger.warning(f"Ryanair {endpoint} p{page}: {r.status_code} {r.text[:150]}")
        except Exception as e:
            logger.warning(f"Ryanair {endpoint} p{page}: {e}")
        await asyncio.sleep(1.0 + attempt)
    return None


@dataclass
class Leg:
    """Uma perna de voo (ida OU volta) já normalizada."""
    airline: str          # "Ryanair" | "Wizz Air"
    origin: str
    destination: str
    dest_city: str
    dest_country: str
    date: str             # YYYY-MM-DD
    dep_time: str         # HH:MM
    arr_time: str         # HH:MM
    price: float          # EUR
    booking_url: str      # deep link one-way


def _hhmm(iso: str) -> str:
    return iso.split("T", 1)[1][:5] if iso and "T" in iso else ""


def _date(iso: str) -> str:
    return iso.split("T", 1)[0] if iso else ""


def _oneway_url(o: str, d: str, date: str) -> str:
    return (f"https://www.ryanair.com/gb/en/trip/flights/select?adults=1&teens=0"
            f"&children=0&infants=0&dateOut={date}&originIata={o}&destinationIata={d}"
            f"&isConnectedFlight=false&isReturn=false&discount=0")


def roundtrip_url(o: str, d: str, out: str, ret: str) -> str:
    return (f"https://www.ryanair.com/gb/en/trip/flights/select?adults=1&teens=0"
            f"&children=0&infants=0&dateOut={out}&dateIn={ret}&originIata={o}"
            f"&destinationIata={d}&isConnectedFlight=false&isReturn=true&discount=0")


_airports_cache: dict = {"data": None, "expires_at": 0}


async def active_airports(client: httpx.AsyncClient) -> list[dict]:
    """Todos os aeroportos ativos Ryanair: [{code, city, country}]. Cache 24h."""
    if _airports_cache["data"] and _airports_cache["expires_at"] > time.time():
        return _airports_cache["data"]
    try:
        r = await client.get(f"{BASE}/views/locate/5/airports/en/active",
                             headers={"User-Agent": _UA}, timeout=20)
        r.raise_for_status()
        airports = [{
            "code": a["code"],
            "city": a.get("name", a["code"]),  # nome do aeroporto (ex. "London Stansted")
            "city_name": (a.get("city") or {}).get("name") or a.get("name", a["code"]),  # cidade limpa (ex. "London")
            "country": a.get("country", {}).get("name", ""),
            "lat": (a.get("coordinates") or {}).get("latitude"),
            "lng": (a.get("coordinates") or {}).get("longitude"),
        } for a in r.json() if a.get("code")]
        _airports_cache.update(data=airports, expires_at=time.time() + _ROUTES_TTL)
        return airports
    except Exception as e:
        logger.warning(f"Ryanair active airports: {e}")
        return []


async def get_routes(client: httpx.AsyncClient, origin: str) -> list[dict]:
    """[{code, country_code, country_name, city}] dos destinos diretos de `origin`."""
    cached = _routes_cache.get(origin)
    if cached and cached[0] > time.time():
        return cached[1]
    try:
        r = await client.get(
            f"{BASE}/views/locate/searchWidget/routes/en/airport/{origin}",
            headers={"User-Agent": _UA}, timeout=15,
        )
        r.raise_for_status()
        routes = []
        for item in r.json():
            ap = item.get("arrivalAirport", {})
            country = ap.get("country", {})
            routes.append({
                "code": ap.get("code", ""),
                "country_code": (country.get("code") or "").lower(),
                "country_name": country.get("name", ""),
                "city": (ap.get("city") or {}).get("name", ap.get("name", "")),
            })
        _routes_cache[origin] = (time.time() + _ROUTES_TTL, routes)
        return routes
    except Exception as e:
        logger.warning(f"Ryanair rotas {origin}: {e}")
        return []


async def round_trip_fares(
    client: httpx.AsyncClient,
    origin: str,
    out_from: str, out_to: str,
    in_from: str, in_to: str,
    dur_from: int, dur_to: int,
    country_code: str | None = None,
) -> list[tuple[Leg, Leg]]:
    """Devolve pares (perna_ida, perna_volta) Ryanair por destino, no intervalo dado."""
    params = {
        "departureAirportIataCode": origin,
        "outboundDepartureDateFrom": out_from,
        "outboundDepartureDateTo": out_to,
        "inboundDepartureDateFrom": in_from,
        "inboundDepartureDateTo": in_to,
        "durationFrom": dur_from,
        "durationTo": dur_to,
        "market": "en-gb",
        "adultPaxCount": 1,
        "currency": "EUR",
    }
    if country_code:
        params["arrivalCountryCode"] = country_code

    # A API pagina (~26 fares/página, campo nextPage) — sem seguir as páginas
    # perdem-se destinos inteiros (ex. OPO em setembro: 69 fares em 3 páginas).
    out = []
    page = 0
    try:
        while page is not None and page < _MAX_PAGES:
            body = await _fares_page(client, "roundTripFares", params, page)
            if body is None:
                break
            for fare in body.get("fares", []):
                ob, ib = fare.get("outbound"), fare.get("inbound")
                if not ob or not ib:
                    continue
                d_ap = ob["arrivalAirport"]
                dest = d_ap["iataCode"]
                dest_city = (d_ap.get("city") or {}).get("name", d_ap.get("name", dest))
                dest_country = d_ap.get("countryName", "")
                out_date = _date(ob["departureDate"])
                ret_date = _date(ib["departureDate"])
                leg_out = Leg("Ryanair", origin, dest, dest_city, dest_country, out_date,
                              _hhmm(ob["departureDate"]), _hhmm(ob["arrivalDate"]),
                              float(ob["price"]["value"]), _oneway_url(origin, dest, out_date))
                leg_in = Leg("Ryanair", dest, origin, dest_city, dest_country, ret_date,
                             _hhmm(ib["departureDate"]), _hhmm(ib["arrivalDate"]),
                             float(ib["price"]["value"]), _oneway_url(dest, origin, ret_date))
                out.append((leg_out, leg_in))
            nxt = body.get("nextPage")
            page = nxt if isinstance(nxt, int) and nxt > page else None
    except Exception as e:
        logger.warning(f"Ryanair roundTrip {origin}: {e}")
    return out


def _months(d_from: str, d_to: str) -> list[str]:
    """['YYYY-MM', ...] cobrindo o intervalo de datas."""
    y, m = int(d_from[:4]), int(d_from[5:7])
    y2, m2 = int(d_to[:4]), int(d_to[5:7])
    out = []
    while (y, m) <= (y2, m2):
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


async def cheapest_per_day(
    client: httpx.AsyncClient,
    origin: str, dest: str,
    dest_city: str, dest_country: str,
    date_from: str, date_to: str,
) -> list[Leg]:
    """Perna mais barata de CADA dia da rota O→D dentro da janela (1 chamada/mês).

    Complementa o roundTripFares (que só dá 1 par por destino) quando o utilizador
    quer ver várias opções de datas/durações na mesma rota.
    """
    legs = []
    for month in _months(date_from, date_to):
        body = await _cheapest_month(client, origin, dest, month)
        if body is None:
            continue
        for f in body.get("outbound", {}).get("fares", []):
            price = (f.get("price") or {}).get("value")
            day = f.get("day", "")
            if not price or f.get("soldOut") or f.get("unavailable"):
                continue
            if not (date_from <= day <= date_to):
                continue
            legs.append(Leg("Ryanair", origin, dest, dest_city, dest_country, day,
                            _hhmm(f.get("departureDate", "")), _hhmm(f.get("arrivalDate", "")),
                            float(price), _oneway_url(origin, dest, day)))
    return legs


async def _cheapest_month(client: httpx.AsyncClient, origin: str, dest: str,
                          month: str) -> dict | None:
    """Um mês do cheapestPerDay, com retry: sem ele um rate-limit transitório
    apagava em silêncio um mês inteiro de datas dessa rota."""
    for attempt in range(3):
        try:
            r = await client.get(
                f"{BASE}/farfnd/v4/oneWayFares/{origin}/{dest}/cheapestPerDay",
                params={"outboundMonthOfDate": f"{month}-01", "currency": "EUR"},
                headers={"User-Agent": _UA}, timeout=15,
            )
            if r.status_code == 200:
                return r.json()
            if r.status_code == 404:  # rota sem voos nesse mês
                return None
            logger.warning(f"Ryanair cheapestPerDay {origin}->{dest} {month}: {r.status_code}")
        except Exception as e:
            logger.warning(f"Ryanair cheapestPerDay {origin}->{dest} {month}: {e}")
        await asyncio.sleep(1.0 + attempt)
    return None


async def one_way_fares(
    client: httpx.AsyncClient,
    origin: str,
    out_from: str, out_to: str,
    country_code: str | None = None,
) -> list[Leg]:
    """Idas (O→D) mais baratas por destino no intervalo. 1 chamada cobre tudo."""
    params = {
        "departureAirportIataCode": origin,
        "outboundDepartureDateFrom": out_from,
        "outboundDepartureDateTo": out_to,
        "market": "en-gb",
        "adultPaxCount": 1,
        "currency": "EUR",
    }
    if country_code:
        params["arrivalCountryCode"] = country_code
    legs = []
    page = 0
    try:
        while page is not None and page < _MAX_PAGES:
            body = await _fares_page(client, "oneWayFares", params, page)
            if body is None:
                break
            for fare in body.get("fares", []):
                ob = fare.get("outbound")
                if not ob:
                    continue
                d_ap = ob["arrivalAirport"]
                dest = d_ap["iataCode"]
                dest_city = (d_ap.get("city") or {}).get("name", d_ap.get("name", dest))
                out_date = _date(ob["departureDate"])
                legs.append(Leg("Ryanair", origin, dest, dest_city, d_ap.get("countryName", ""),
                                out_date, _hhmm(ob["departureDate"]), _hhmm(ob["arrivalDate"]),
                                float(ob["price"]["value"]), _oneway_url(origin, dest, out_date)))
            nxt = body.get("nextPage")
            page = nxt if isinstance(nxt, int) and nxt > page else None
    except Exception as e:
        logger.warning(f"Ryanair oneWay {origin}: {e}")
    return legs
