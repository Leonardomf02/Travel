"""
Multi-modal transport scraper: buses (FlixBus) and trains (DB REST API).

Both APIs are FREE, require no auth keys, and return real prices.
- FlixBus: buses + FlixTrain across 40+ European countries
- DB REST (v6.db.transport.rest): Deutsche Bahn + international trains (PKP, ÖBB, SBB...)
"""

import hashlib
import json
import logging
import time
from datetime import datetime
from typing import Optional

import httpx

logger = logging.getLogger(__name__)

# --- Cache ---
_cache: dict[str, dict] = {}
CACHE_TTL = 3600 * 4  # 4 hours


def _cache_key(prefix: str, origin: str, dest: str, date: str) -> str:
    raw = f"{prefix}|{origin}|{dest}|{date}"
    return hashlib.md5(raw.encode()).hexdigest()


def _get_cached(key: str) -> list | None:
    entry = _cache.get(key)
    if entry and (time.time() - entry["ts"]) < CACHE_TTL:
        return entry["data"]
    return None


def _set_cache(key: str, data: list):
    _cache[key] = {"data": data, "ts": time.time()}


# --- Airport → city mapping ---
_airport_map: dict[str, dict] = {}


def set_airport_map(airports: list[dict]):
    for a in airports:
        _airport_map[a["code"]] = a


def _get_city(code: str) -> str:
    info = _airport_map.get(code, {})
    return info.get("city", "")


def _get_country(code: str) -> str:
    info = _airport_map.get(code, {})
    return info.get("country", "")


# --- FlixBus city UUID mapping ---
# Maps city names (lowercase) to FlixBus UUIDs
# UUIDs obtained from: GET https://global.api.flixbus.com/search/autocomplete/cities?q=...
FLIXBUS_CITIES: dict[str, str] = {
    "warsaw": "40e19c59-8646-11e6-9066-549f350fcb0c",
    "krakow": "40de7eb5-8646-11e6-9066-549f350fcb0c",
    "gdansk": "40de6982-8646-11e6-9066-549f350fcb0c",
    "wroclaw": "40de575f-8646-11e6-9066-549f350fcb0c",
    "katowice": "40dfdb3c-8646-11e6-9066-549f350fcb0c",
    "poznan": "40de83ee-8646-11e6-9066-549f350fcb0c",
    "lisbon": "14eefc82-b630-4aea-88dc-eb91e0b9d482",
    "porto": "74923e7b-3ace-43d2-8278-41ee00193a85",
    "faro": "d0189569-bd3c-461f-9906-3bb7ebd9f65f",
    "barcelona": "40e086ed-8646-11e6-9066-549f350fcb0c",
    "madrid": "9a07bb38-3596-48eb-a857-18fd01199c62",
    "malaga": "ef2cc114-c257-402c-bc45-3f7e3eb70223",
    "valencia": "40dfed56-8646-11e6-9066-549f350fcb0c",
    "rome": "40de90ff-8646-11e6-9066-549f350fcb0c",
    "milan": "40ddcc6e-8646-11e6-9066-549f350fcb0c",
    "naples": "40e096c1-8646-11e6-9066-549f350fcb0c",
    "venice": "40dea03b-8646-11e6-9066-549f350fcb0c",
    "bergamo": "40ddb7b1-8646-11e6-9066-549f350fcb0c",
    "paris": "40de8964-8646-11e6-9066-549f350fcb0c",
    "marseille": "40de8e13-8646-11e6-9066-549f350fcb0c",
    "nice": "40e02ded-8646-11e6-9066-549f350fcb0c",
    "berlin": "40d8f682-8646-11e6-9066-549f350fcb0c",
    "munich": "40d901a5-8646-11e6-9066-549f350fcb0c",
    "frankfurt": "40d90407-8646-11e6-9066-549f350fcb0c",
    "london": "40de77d0-8646-11e6-9066-549f350fcb0c",
    "edinburgh": "40de4985-8646-11e6-9066-549f350fcb0c",
    "amsterdam": "40dde3b8-8646-11e6-9066-549f350fcb0c",
    "eindhoven": "40de44d7-8646-11e6-9066-549f350fcb0c",
    "athens": "d672b263-63d4-4741-a4a3-475437d31e9c",
    "vienna": "40de1f31-8646-11e6-9066-549f350fcb0c",
    "prague": "40de1ad1-8646-11e6-9066-549f350fcb0c",
    "budapest": "40de6527-8646-11e6-9066-549f350fcb0c",
    "zagreb": "40de1c32-8646-11e6-9066-549f350fcb0c",
    "split": "40de2aa0-8646-11e6-9066-549f350fcb0c",
    "dubrovnik": "40deaa71-8646-11e6-9066-549f350fcb0c",
    "sofia": "40de25a2-8646-11e6-9066-549f350fcb0c",
    "bucharest": "40de20e5-8646-11e6-9066-549f350fcb0c",
    "copenhagen": "40de7db1-8646-11e6-9066-549f350fcb0c",
    "oslo": "40e18128-8646-11e6-9066-549f350fcb0c",
    "stockholm": "40dfdbe7-8646-11e6-9066-549f350fcb0c",
    "helsinki": "f074ccfa-b588-45d2-a838-cf2a30cf3597",
    "riga": "40de7b09-8646-11e6-9066-549f350fcb0c",
    "vilnius": "40de93f3-8646-11e6-9066-549f350fcb0c",
    "tallinn": "40de7a36-8646-11e6-9066-549f350fcb0c",
    "dublin": "5b8f53b1-29ae-4dda-ba3a-7dc616e6e1b7",
    "brussels": "40de6287-8646-11e6-9066-549f350fcb0c",
    "zurich": "40d8fa3c-8646-11e6-9066-549f350fcb0c",
    "istanbul": "40e0b3b3-8646-11e6-9066-549f350fcb0c",
    "marrakech": "b00ca946-30ac-452c-b498-728c728bfdf8",
}

# Maps city names (lowercase) to DB station IDs
# IDs from: GET https://v6.db.transport.rest/locations?query=...
DB_STATIONS: dict[str, str] = {
    "warsaw": "5100066",
    "krakow": "5100028",
    "gdansk": "5100005",
    "wroclaw": "5100069",
    "katowice": "5100020",
    "poznan": "5100038",
    "lisbon": "9400008",
    "porto": "9400006",
    "barcelona": "7100003",
    "madrid": "7100020",
    "rome": "8300263",
    "milan": "8300212",
    "naples": "8300219",
    "venice": "8300110",
    "paris": "8700011",
    "berlin": "8011160",
    "munich": "8000261",
    "frankfurt": "8000105",
    "amsterdam": "8400058",
    "brussels": "8800004",
    "vienna": "8100003",
    "prague": "5400014",
    "budapest": "5500017",
    "zurich": "8503000",
    "copenhagen": "8600626",
    "stockholm": "7400001",
    "oslo": "7600100",
    "helsinki": "1000001",
    "zagreb": "7800009",
    "dublin": "9909002",
    "london": "7015400",
}

# Airport code → city name mapping (for lookup)
AIRPORT_TO_CITY: dict[str, str] = {
    "WAW": "warsaw", "WMI": "warsaw",
    "KRK": "krakow", "GDN": "gdansk", "WRO": "wroclaw",
    "KTW": "katowice", "POZ": "poznan",
    "LIS": "lisbon", "OPO": "porto", "FAO": "faro",
    "BCN": "barcelona", "MAD": "madrid", "AGP": "malaga",
    "VLC": "valencia", "PMI": "palma de mallorca",
    "FCO": "rome", "MXP": "milan", "NAP": "naples",
    "VCE": "venice", "BGY": "bergamo",
    "CDG": "paris", "BVA": "paris", "MRS": "marseille", "NCE": "nice",
    "BER": "berlin", "MUC": "munich", "FRA": "frankfurt",
    "STN": "london", "LTN": "london", "LGW": "london",
    "EDI": "edinburgh",
    "AMS": "amsterdam", "EIN": "eindhoven",
    "ATH": "athens", "SKG": "thessaloniki",
    "VIE": "vienna", "PRG": "prague", "BUD": "budapest",
    "ZAG": "zagreb", "SPU": "split", "DBV": "dubrovnik",
    "SOF": "sofia", "OTP": "bucharest",
    "CPH": "copenhagen", "OSL": "oslo", "ARN": "stockholm",
    "HEL": "helsinki",
    "RIX": "riga", "VNO": "vilnius", "TLL": "tallinn",
    "DUB": "dublin", "BRU": "brussels",
    "IST": "istanbul", "RAK": "marrakech",
}

# Dynamic lookup cache for FlixBus UUIDs not in the static map
_flixbus_uuid_cache: dict[str, str | None] = {}


def _get_http_client() -> httpx.Client:
    return httpx.Client(
        follow_redirects=True,
        timeout=15,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Accept": "application/json",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )


# --- FlixBus ---

def _resolve_flixbus_uuid(city: str) -> str | None:
    """Resolve a city name to FlixBus UUID, with dynamic lookup fallback."""
    city_lower = city.lower().strip()

    # Check static map first
    if city_lower in FLIXBUS_CITIES:
        return FLIXBUS_CITIES[city_lower]

    # Check dynamic cache
    if city_lower in _flixbus_uuid_cache:
        return _flixbus_uuid_cache[city_lower]

    # Dynamic lookup via autocomplete
    try:
        client = _get_http_client()
        resp = client.get(
            "https://global.api.flixbus.com/search/autocomplete/cities",
            params={"q": city, "lang": "en", "country": "de"},
        )
        if resp.status_code == 200:
            data = resp.json()
            if data:
                uuid = data[0]["id"]
                _flixbus_uuid_cache[city_lower] = uuid
                FLIXBUS_CITIES[city_lower] = uuid  # Persist in static map
                return uuid
    except Exception as e:
        logger.debug(f"FlixBus autocomplete failed for {city}: {e}")

    _flixbus_uuid_cache[city_lower] = None
    return None


def search_flixbus(
    origin_code: str,
    dest_code: str,
    date: str,
    max_results: int = 10,
) -> list[dict]:
    """Search FlixBus for bus/train routes. date format: YYYY-MM-DD"""
    cache_key = _cache_key("flixbus", origin_code, dest_code, date)
    cached = _get_cached(cache_key)
    if cached is not None:
        return cached[:max_results]

    origin_city = AIRPORT_TO_CITY.get(origin_code.upper(), "").lower()
    dest_city = AIRPORT_TO_CITY.get(dest_code.upper(), "").lower()

    origin_uuid = _resolve_flixbus_uuid(origin_city) if origin_city else None
    dest_uuid = _resolve_flixbus_uuid(dest_city) if dest_city else None

    if not origin_uuid or not dest_uuid:
        logger.debug(f"FlixBus: no UUID for {origin_code}({origin_city}) or {dest_code}({dest_city})")
        return []

    # Convert YYYY-MM-DD to DD.MM.YYYY
    try:
        dt = datetime.strptime(date, "%Y-%m-%d")
        flix_date = dt.strftime("%d.%m.%Y")
    except ValueError:
        return []

    try:
        client = _get_http_client()
        resp = client.get(
            "https://global.api.flixbus.com/search/service/v4/search",
            params={
                "from_city_id": origin_uuid,
                "to_city_id": dest_uuid,
                "departure_date": flix_date,
                "products": json.dumps({"adult": 1}),
                "currency": "EUR",
                "locale": "en",
                "search_by": "cities",
                "include_after_midnight_rides": "1",
            },
        )
    except Exception as e:
        logger.error(f"FlixBus request failed: {e}")
        return []

    if resp.status_code != 200:
        try:
            err_body = resp.json()
            logger.warning(f"FlixBus HTTP {resp.status_code} for {origin_code}->{dest_code}: {err_body.get('message', '')}")
        except Exception:
            logger.warning(f"FlixBus HTTP {resp.status_code} for {origin_code}->{dest_code}")
        return []

    results = []
    try:
        data = resp.json()
        for trip in data.get("trips", []):
            for uid, item in trip.get("results", {}).items():
                if item.get("status") != "available":
                    continue

                dep_info = item.get("departure", {})
                arr_info = item.get("arrival", {})
                price_info = item.get("price", {})
                dur_info = item.get("duration", {})
                transfer_type = item.get("transfer_type", "")

                dep_dt = dep_info.get("date", "")
                arr_dt = arr_info.get("date", "")
                price = price_info.get("total", 0)

                if not price or price <= 0:
                    continue

                # Parse departure/arrival times
                dep_time = ""
                arr_time = ""
                dep_date_str = ""
                if dep_dt:
                    try:
                        d = datetime.fromisoformat(dep_dt)
                        dep_time = d.strftime("%H:%M")
                        dep_date_str = d.strftime("%Y-%m-%d")
                    except (ValueError, TypeError):
                        pass
                if arr_dt:
                    try:
                        d = datetime.fromisoformat(arr_dt)
                        arr_time = d.strftime("%H:%M")
                    except (ValueError, TypeError):
                        pass

                # Duration
                hours = dur_info.get("hours", 0) or 0
                minutes = dur_info.get("minutes", 0) or 0
                duration_str = f"{hours}h {minutes:02d}m" if hours or minutes else ""

                # Stops
                legs = item.get("legs", [])
                stops = max(0, len(legs) - 1)

                # Determine transport type from legs
                transport = "bus"
                for leg in legs:
                    mot = leg.get("means_of_transport", "")
                    if mot == "train":
                        transport = "train"
                        break

                # Operator name
                operator = item.get("provider", "FlixBus")
                if operator == "flixbus":
                    operator = "FlixBus"
                elif operator == "flixtrain":
                    operator = "FlixTrain"
                    transport = "train"

                # Build booking URL
                booking_url = (
                    f"https://shop.flixbus.com/search?"
                    f"departureCity={origin_uuid}&arrivalCity={dest_uuid}"
                    f"&rideDate={flix_date}&adult=1&_locale=en"
                )

                results.append({
                    "origin_code": origin_code,
                    "origin_city": _get_city(origin_code),
                    "destination_code": dest_code,
                    "destination_city": _get_city(dest_code),
                    "destination_country": _get_country(dest_code),
                    "outbound_date": dep_date_str or date,
                    "return_date": "",
                    "nights": 0,
                    "outbound_airline": operator,
                    "return_airline": "",
                    "outbound_departure_time": dep_time,
                    "outbound_arrival_time": arr_time,
                    "return_departure_time": "",
                    "return_arrival_time": "",
                    "price": float(price),
                    "booking_url": booking_url,
                    "outbound_stops": stops,
                    "return_stops": 0,
                    "duration": duration_str,
                    "transport_type": transport,
                })
    except Exception as e:
        logger.error(f"FlixBus parse error: {e}")

    # Keep only cheapest per time slot (some results duplicate across stops)
    seen = set()
    unique = []
    for r in sorted(results, key=lambda x: x["price"]):
        key = f"{r['outbound_departure_time']}|{r['outbound_arrival_time']}"
        if key not in seen:
            seen.add(key)
            unique.append(r)

    if unique:
        _set_cache(cache_key, unique)

    return unique[:max_results]


# --- DB REST API (Trains) ---

def _resolve_db_station(city: str) -> str | None:
    """Resolve a city name to DB station ID."""
    city_lower = city.lower().strip()
    if city_lower in DB_STATIONS:
        return DB_STATIONS[city_lower]
    return None


def search_trains(
    origin_code: str,
    dest_code: str,
    date: str,
    max_results: int = 8,
) -> list[dict]:
    """Search trains via DB REST API. date format: YYYY-MM-DD"""
    cache_key = _cache_key("train", origin_code, dest_code, date)
    cached = _get_cached(cache_key)
    if cached is not None:
        return cached[:max_results]

    origin_city = AIRPORT_TO_CITY.get(origin_code.upper(), "").lower()
    dest_city = AIRPORT_TO_CITY.get(dest_code.upper(), "").lower()

    origin_id = _resolve_db_station(origin_city) if origin_city else None
    dest_id = _resolve_db_station(dest_city) if dest_city else None

    if not origin_id or not dest_id:
        logger.debug(f"DB: no station for {origin_code}({origin_city}) or {dest_code}({dest_city})")
        return []

    try:
        departure_iso = f"{date}T06:00:00+02:00"
        client = _get_http_client()
        resp = client.get(
            "https://v6.db.transport.rest/journeys",
            params={
                "from": origin_id,
                "to": dest_id,
                "departure": departure_iso,
                "results": str(max_results),
            },
        )
        # Retry once on 503
        if resp.status_code == 503:
            import time as _time
            _time.sleep(1)
            resp = client.get(
                "https://v6.db.transport.rest/journeys",
                params={
                    "from": origin_id,
                    "to": dest_id,
                    "departure": departure_iso,
                    "results": str(max_results),
                },
            )
    except Exception as e:
        logger.error(f"DB REST request failed: {e}")
        return []

    if resp.status_code != 200:
        logger.warning(f"DB REST HTTP {resp.status_code} for {origin_code}->{dest_code}")
        return []

    results = []
    try:
        data = resp.json()
        for journey in data.get("journeys", []):
            legs = journey.get("legs", [])
            price_info = journey.get("price", {})
            price = price_info.get("amount")

            if not legs or not price:
                continue

            first_leg = legs[0]
            last_leg = legs[-1]

            dep_dt = first_leg.get("departure", "")
            arr_dt = last_leg.get("arrival", "")

            # Parse times
            dep_time = ""
            arr_time = ""
            dep_date_str = ""
            if dep_dt:
                try:
                    d = datetime.fromisoformat(dep_dt)
                    dep_time = d.strftime("%H:%M")
                    dep_date_str = d.strftime("%Y-%m-%d")
                except (ValueError, TypeError):
                    pass
            if arr_dt:
                try:
                    d = datetime.fromisoformat(arr_dt)
                    arr_time = d.strftime("%H:%M")
                except (ValueError, TypeError):
                    pass

            # Train names and changes
            train_names = []
            for leg in legs:
                line = leg.get("line", {})
                name = line.get("name", "")
                if name:
                    train_names.append(name)

            # Filter out walking legs for stop count
            real_legs = [l for l in legs if l.get("line")]
            changes = max(0, len(real_legs) - 1)

            # Duration
            if dep_dt and arr_dt:
                try:
                    d1 = datetime.fromisoformat(dep_dt)
                    d2 = datetime.fromisoformat(arr_dt)
                    dur_mins = int((d2 - d1).total_seconds() / 60)
                    hours, mins = divmod(dur_mins, 60)
                    duration_str = f"{hours}h {mins:02d}m"
                except (ValueError, TypeError):
                    duration_str = ""
            else:
                duration_str = ""

            # Operator name
            operator_name = ", ".join(train_names[:2]) if train_names else "Train"

            # Only include reasonable journeys (< 24h, < 5 changes)
            if changes > 4:
                continue

            # Booking URL (DB)
            booking_url = (
                f"https://www.bahn.de/buchung/fahrplan/suche#"
                f"hin={date}&time={dep_time or '06:00'}"
                f"&von={origin_city.title()}&nach={dest_city.title()}"
            )

            results.append({
                "origin_code": origin_code,
                "origin_city": _get_city(origin_code),
                "destination_code": dest_code,
                "destination_city": _get_city(dest_code),
                "destination_country": _get_country(dest_code),
                "outbound_date": dep_date_str or date,
                "return_date": "",
                "nights": 0,
                "outbound_airline": operator_name,
                "return_airline": "",
                "outbound_departure_time": dep_time,
                "outbound_arrival_time": arr_time,
                "return_departure_time": "",
                "return_arrival_time": "",
                "price": float(price),
                "booking_url": booking_url,
                "outbound_stops": changes,
                "return_stops": 0,
                "duration": duration_str,
                "transport_type": "train",
            })
    except Exception as e:
        logger.error(f"DB REST parse error: {e}")

    results.sort(key=lambda x: x["price"])

    if results:
        _set_cache(cache_key, results)

    return results[:max_results]


# --- Combined search ---

async def search_ground_transport(
    origin_code: str,
    dest_code: str,
    date: str,
    max_results: int = 15,
) -> list[dict]:
    """Search both buses and trains for a route."""
    import asyncio

    bus_task = asyncio.to_thread(search_flixbus, origin_code, dest_code, date)
    train_task = asyncio.to_thread(search_trains, origin_code, dest_code, date)

    bus_results, train_results = await asyncio.gather(bus_task, train_task)

    combined = bus_results + train_results
    combined.sort(key=lambda x: x["price"])

    logger.info(
        f"Ground transport {origin_code}->{dest_code} on {date}: "
        f"{len(bus_results)} bus + {len(train_results)} train = {len(combined)} total"
    )

    return combined[:max_results]
