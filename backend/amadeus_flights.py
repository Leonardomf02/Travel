"""
Amadeus Self-Service Flight Offers integration.

Single source of truth for flight search. 2000 free searches/month with the
test endpoint. Get keys at https://developers.amadeus.com.

Set AMADEUS_API_KEY and AMADEUS_API_SECRET in backend/.env.
Optionally set AMADEUS_ENV=production to hit live data (paid).
"""

import logging
import os
import re
import time

import httpx

logger = logging.getLogger(__name__)

# Airport lookup (set from flights router so we can resolve city/country)
_airport_map: dict[str, dict] = {}


def set_airport_map(airports: list[dict]):
    for a in airports:
        _airport_map[a["code"]] = a


def _base_url() -> str:
    env = os.getenv("AMADEUS_ENV", "test").lower()
    if env == "production":
        return "https://api.amadeus.com"
    return "https://test.api.amadeus.com"


# In-memory token cache (token is valid ~30 min)
_token_cache: dict = {"token": None, "expires_at": 0}


async def _get_token(client: httpx.AsyncClient) -> str:
    now = time.time()
    if _token_cache["token"] and _token_cache["expires_at"] > now + 30:
        return _token_cache["token"]

    key = os.getenv("AMADEUS_API_KEY", "")
    secret = os.getenv("AMADEUS_API_SECRET", "")
    if not key or not secret:
        raise RuntimeError("AMADEUS_API_KEY / AMADEUS_API_SECRET not configured")

    r = await client.post(
        f"{_base_url()}/v1/security/oauth2/token",
        data={
            "grant_type": "client_credentials",
            "client_id": key,
            "client_secret": secret,
        },
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        timeout=15,
    )
    r.raise_for_status()
    data = r.json()
    _token_cache["token"] = data["access_token"]
    _token_cache["expires_at"] = now + int(data.get("expires_in", 1800))
    return _token_cache["token"]


def _iso_duration_to_human(iso: str) -> str:
    """PT2H30M → '2 hr 30 min'"""
    if not iso:
        return ""
    m = re.match(r"PT(?:(\d+)H)?(?:(\d+)M)?", iso)
    if not m:
        return ""
    h = int(m.group(1) or 0)
    mi = int(m.group(2) or 0)
    if h and mi:
        return f"{h} hr {mi} min"
    if h:
        return f"{h} hr"
    return f"{mi} min"


def _hhmm(iso_datetime: str) -> str:
    """2026-06-01T08:00:00 → '08:00'"""
    if not iso_datetime or "T" not in iso_datetime:
        return ""
    return iso_datetime.split("T", 1)[1][:5]


def _date_part(iso_datetime: str) -> str:
    if not iso_datetime:
        return ""
    return iso_datetime.split("T", 1)[0]


def _booking_url(origin: str, dest: str, date_out: str, date_return: str = "") -> str:
    base = f"https://www.google.com/travel/flights?q=Flights+from+{origin}+to+{dest}+on+{date_out}"
    if date_return:
        base += f"+returning+{date_return}"
    return base + "&curr=EUR"


def _city_country(code: str) -> tuple[str, str]:
    a = _airport_map.get(code, {})
    return a.get("city", code), a.get("country", "")


def _parse_offer(offer: dict, carriers: dict) -> dict | None:
    try:
        itineraries = offer["itineraries"]
        out = itineraries[0]
        out_segments = out["segments"]
        first_out = out_segments[0]
        last_out = out_segments[-1]

        origin_code = first_out["departure"]["iataCode"]
        dest_code = last_out["arrival"]["iataCode"]
        origin_city, _ = _city_country(origin_code)
        dest_city, dest_country = _city_country(dest_code)

        outbound_date = _date_part(first_out["departure"]["at"])
        outbound_dep_time = _hhmm(first_out["departure"]["at"])
        outbound_arr_time = _hhmm(last_out["arrival"]["at"])
        outbound_airline = carriers.get(first_out["carrierCode"], first_out["carrierCode"])
        outbound_stops = len(out_segments) - 1

        ret = itineraries[1] if len(itineraries) > 1 else None
        return_date = ""
        return_dep_time = ""
        return_arr_time = ""
        return_airline = ""
        return_stops = 0
        nights = 0

        if ret:
            ret_segments = ret["segments"]
            first_ret = ret_segments[0]
            last_ret = ret_segments[-1]
            return_date = _date_part(first_ret["departure"]["at"])
            return_dep_time = _hhmm(first_ret["departure"]["at"])
            return_arr_time = _hhmm(last_ret["arrival"]["at"])
            return_airline = carriers.get(first_ret["carrierCode"], first_ret["carrierCode"])
            return_stops = len(ret_segments) - 1
            try:
                from datetime import date as date_type
                d1 = date_type.fromisoformat(outbound_date)
                d2 = date_type.fromisoformat(return_date)
                nights = (d2 - d1).days
            except Exception:
                nights = 0

        price = float(offer["price"]["grandTotal"])
        duration = _iso_duration_to_human(out.get("duration", ""))

        return {
            "origin_code": origin_code,
            "origin_city": origin_city,
            "destination_code": dest_code,
            "destination_city": dest_city,
            "destination_country": dest_country,
            "outbound_date": outbound_date,
            "return_date": return_date,
            "nights": nights,
            "outbound_airline": outbound_airline,
            "return_airline": return_airline,
            "outbound_departure_time": outbound_dep_time,
            "outbound_arrival_time": outbound_arr_time,
            "return_departure_time": return_dep_time,
            "return_arrival_time": return_arr_time,
            "price": price,
            "booking_url": _booking_url(origin_code, dest_code, outbound_date, return_date),
            "outbound_stops": outbound_stops,
            "return_stops": return_stops,
            "duration": duration,
            "transport_type": "flight",
            "direction": "outbound",
        }
    except (KeyError, IndexError, ValueError) as e:
        logger.debug(f"Failed to parse Amadeus offer: {e}")
        return None


async def search_flights(
    origin: str,
    destination: str,
    departure_date: str,
    return_date: str = "",
    adults: int = 1,
    max_results: int = 10,
    non_stop: bool = False,
    max_price: int | None = None,
) -> list[dict]:
    """Query Amadeus Flight Offers Search and return normalized FlightResult dicts."""
    params = {
        "originLocationCode": origin,
        "destinationLocationCode": destination,
        "departureDate": departure_date,
        "adults": adults,
        "max": max_results,
        "currencyCode": "EUR",
    }
    if return_date:
        params["returnDate"] = return_date
    if non_stop:
        params["nonStop"] = "true"
    if max_price:
        params["maxPrice"] = max_price

    async with httpx.AsyncClient(timeout=30) as client:
        token = await _get_token(client)
        r = await client.get(
            f"{_base_url()}/v2/shopping/flight-offers",
            params=params,
            headers={"Authorization": f"Bearer {token}"},
        )
        if r.status_code == 401:
            _token_cache["token"] = None
            token = await _get_token(client)
            r = await client.get(
                f"{_base_url()}/v2/shopping/flight-offers",
                params=params,
                headers={"Authorization": f"Bearer {token}"},
            )
        if r.status_code != 200:
            logger.warning(f"Amadeus {origin}->{destination} {departure_date}: {r.status_code} {r.text[:200]}")
            return []

        body = r.json()
        carriers = body.get("dictionaries", {}).get("carriers", {})
        out = []
        for offer in body.get("data", []):
            parsed = _parse_offer(offer, carriers)
            if parsed:
                out.append(parsed)
        return out


def has_credentials() -> bool:
    return bool(os.getenv("AMADEUS_API_KEY") and os.getenv("AMADEUS_API_SECRET"))
