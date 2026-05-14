"""
SerpAPI Google Flights integration.
Uses the SerpAPI Google Flights engine to fetch real flight data via API.
Requires a SERPAPI_KEY in .env (get one at https://serpapi.com).
"""

import logging
import os

import httpx

logger = logging.getLogger(__name__)

SERPAPI_BASE = "https://serpapi.com/search.json"

# Airport code -> city/country lookup (set from flights router)
_airport_map: dict[str, dict] = {}


def set_airport_map(airports: list[dict]):
    for a in airports:
        _airport_map[a["code"]] = a


def _get_api_key() -> str:
    return os.getenv("SERPAPI_KEY", "")


def _minutes_to_duration(minutes: int) -> str:
    if not minutes:
        return ""
    h = minutes // 60
    m = minutes % 60
    if h and m:
        return f"{h} hr {m} min"
    if h:
        return f"{h} hr"
    return f"{m} min"


def _build_booking_url(origin: str, dest: str, date_out: str) -> str:
    return f"https://www.google.com/travel/flights?q=Flights+from+{origin}+to+{dest}+on+{date_out}&curr=EUR"


def _parse_flight_group(flight_group: dict, origin: str, destination: str, date_out: str, date_return: str = "") -> dict | None:
    """Parse a single flight group from SerpAPI response into our FlightResult format."""
    flights = flight_group.get("flights", [])
    if not flights:
        return None

    price = flight_group.get("price", 0)
    if not price:
        return None

    first_flight = flights[0]
    last_flight = flights[-1]

    dep_airport = first_flight.get("departure_airport", {})
    arr_airport = last_flight.get("arrival_airport", {})

    dep_time_raw = dep_airport.get("time", "")
    arr_time_raw = arr_airport.get("time", "")

    # Times from SerpAPI: "2026-03-03 10:10" -> extract just time part
    dep_time = dep_time_raw.split(" ", 1)[1] if " " in dep_time_raw else dep_time_raw
    arr_time = arr_time_raw.split(" ", 1)[1] if " " in arr_time_raw else arr_time_raw

    # Get airline from first flight
    airline = first_flight.get("airline", "")
    if len(flights) > 1:
        airlines = list(dict.fromkeys(f.get("airline", "") for f in flights))
        airline = ", ".join(airlines)

    total_duration = flight_group.get("total_duration", 0)
    duration_str = _minutes_to_duration(total_duration)

    # Stops = number of layovers
    layovers = flight_group.get("layovers", [])
    stops = len(layovers)

    origin_info = _airport_map.get(origin, {})
    dest_info = _airport_map.get(destination, {})

    # Calculate nights for round-trip
    nights = 0
    if date_return:
        from datetime import date as date_type
        try:
            d_out = date_type.fromisoformat(date_out)
            d_ret = date_type.fromisoformat(date_return)
            nights = (d_ret - d_out).days
        except Exception:
            pass

    # Parse return flight info from the group if available
    return_flights = flight_group.get("return_flights", [])
    ret_airline = ""
    ret_dep_time = ""
    ret_arr_time = ""
    ret_stops = 0
    if return_flights:
        ret_first = return_flights[0]
        ret_last = return_flights[-1]
        ret_airline = ret_first.get("airline", "")
        if len(return_flights) > 1:
            ret_airlines = list(dict.fromkeys(f.get("airline", "") for f in return_flights))
            ret_airline = ", ".join(ret_airlines)
        rd = ret_first.get("departure_airport", {}).get("time", "")
        ra = ret_last.get("arrival_airport", {}).get("time", "")
        ret_dep_time = rd.split(" ", 1)[1] if " " in rd else rd
        ret_arr_time = ra.split(" ", 1)[1] if " " in ra else ra
        ret_stops = len(flight_group.get("return_layovers", []))

    return {
        "origin_code": origin,
        "origin_city": origin_info.get("city", ""),
        "destination_code": destination,
        "destination_city": dest_info.get("city", ""),
        "destination_country": dest_info.get("country", ""),
        "outbound_date": date_out,
        "return_date": date_return,
        "nights": nights,
        "outbound_airline": airline,
        "return_airline": ret_airline,
        "outbound_departure_time": dep_time,
        "outbound_arrival_time": arr_time,
        "return_departure_time": ret_dep_time,
        "return_arrival_time": ret_arr_time,
        "price": float(price),
        "booking_url": _build_booking_url(origin, destination, date_out),
        "outbound_stops": stops,
        "return_stops": ret_stops,
        "duration": duration_str,
    }


async def search_flights_serpapi(
    origin: str,
    destination: str,
    date_out: str,
    date_return: str = "",
    max_results: int = 30,
) -> list[dict]:
    """
    Search flights using SerpAPI Google Flights engine.
    Supports both one-way (type=2) and round-trip (type=1).
    """
    api_key = _get_api_key()
    if not api_key:
        raise ValueError("SERPAPI_KEY não configurada. Adiciona a chave no ficheiro .env.")

    is_roundtrip = bool(date_return)

    params = {
        "engine": "google_flights",
        "departure_id": origin,
        "arrival_id": destination,
        "outbound_date": date_out,
        "type": "1" if is_roundtrip else "2",
        "currency": "EUR",
        "hl": "pt",
        "gl": "pt",
        "api_key": api_key,
    }
    if is_roundtrip:
        params["return_date"] = date_return

    logger.info(f"SerpAPI search: {origin} -> {destination} ({date_out}{' / ' + date_return if date_return else ''})")

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(SERPAPI_BASE, params=params)
        resp.raise_for_status()
        data = resp.json()

    if "error" in data:
        logger.error(f"SerpAPI error: {data['error']}")
        raise ValueError(f"SerpAPI: {data['error']}")

    results = []
    for group in data.get("best_flights", []):
        parsed = _parse_flight_group(group, origin, destination, date_out, date_return)
        if parsed:
            results.append(parsed)

    for group in data.get("other_flights", []):
        parsed = _parse_flight_group(group, origin, destination, date_out, date_return)
        if parsed:
            results.append(parsed)

    results.sort(key=lambda x: x["price"])
    return results[:max_results]
