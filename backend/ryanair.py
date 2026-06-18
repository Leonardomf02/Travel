"""Cliente Ryanair farfnd (API pública, sem key, sem quota, preços live EUR).

- get_routes(origin): destinos servidos a partir de um aeroporto (+ país de cada).
- round_trip_fares(...): por destino, a perna de ida (O→D) e a de volta (D→O)
  já separadas com data/hora/preço — usadas pelo trip_finder para combinar com
  a Wizz (ida e volta podem ser de companhias diferentes).
"""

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

    try:
        r = await client.get(f"{BASE}/farfnd/v4/roundTripFares", params=params,
                             headers={"User-Agent": _UA}, timeout=25)
        if r.status_code != 200:
            logger.warning(f"Ryanair roundTrip {origin}: {r.status_code} {r.text[:150]}")
            return []
        out = []
        for fare in r.json().get("fares", []):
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
        return out
    except Exception as e:
        logger.warning(f"Ryanair roundTrip {origin}: {e}")
        return []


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
    try:
        r = await client.get(f"{BASE}/farfnd/v4/oneWayFares", params=params,
                             headers={"User-Agent": _UA}, timeout=25)
        if r.status_code != 200:
            logger.warning(f"Ryanair oneWay {origin}: {r.status_code} {r.text[:150]}")
            return []
        legs = []
        for fare in r.json().get("fares", []):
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
        return legs
    except Exception as e:
        logger.warning(f"Ryanair oneWay {origin}: {e}")
        return []
