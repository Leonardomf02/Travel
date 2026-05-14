"""
Fast HTTP-based Google Flights scraper using primp (no browser needed).

Uses primp to impersonate Chrome at the TLS level, handles EU GDPR consent,
and extracts flight data from Google Flights' embedded JavaScript payload.
~10x faster than Playwright (~1-2s vs ~8-10s per request).
"""

import hashlib
import json
import logging
import re
import time
from datetime import date as date_type
from typing import Optional

from primp import Client
from selectolax.lexbor import LexborHTMLParser

logger = logging.getLogger(__name__)

# --- In-memory cache ---
_cache: dict[str, dict] = {}
CACHE_TTL = 3600 * 6  # 6 hours


def _cache_key(origin: str, dest: str, date_out: str, date_return: str = "") -> str:
    raw = f"http|{origin}|{dest}|{date_out}|{date_return}"
    return hashlib.md5(raw.encode()).hexdigest()


def _get_cached(key: str) -> list | None:
    entry = _cache.get(key)
    if entry and (time.time() - entry["ts"]) < CACHE_TTL:
        return entry["data"]
    return None


def _set_cache(key: str, data: list):
    _cache[key] = {"data": data, "ts": time.time()}


# --- Airport lookup ---
_airport_map: dict[str, dict] = {}


def set_airport_map(airports: list[dict]):
    for a in airports:
        _airport_map[a["code"]] = a


# --- HTTP fetcher with EU consent bypass ---

def _fetch_with_consent(url: str) -> str:
    """Fetch a Google page, handling EU GDPR consent redirect."""
    client = Client(
        impersonate="chrome_131",
        impersonate_os="macos",
        follow_redirects=False,
        referer=True,
        cookie_store=True,
    )

    resp = client.get(url)

    # If no redirect, return directly
    if resp.status_code != 302:
        if resp.status_code == 200:
            return resp.text
        # Try with follow_redirects
        client2 = Client(
            impersonate="chrome_131",
            impersonate_os="macos",
            follow_redirects=True,
            referer=True,
            cookie_store=True,
        )
        return client2.get(url).text

    # Handle consent redirect
    consent_url = resp.headers.get("location", "")
    if not consent_url or "consent" not in consent_url:
        # Not a consent redirect, just follow it
        return client.get(consent_url).text

    # GET consent page
    resp2 = client.get(consent_url)
    parser = LexborHTMLParser(resp2.text)

    # Find and submit the "Accept all" form
    for form in parser.css("form"):
        action = form.attributes.get("action", "")
        if "/save" not in action:
            continue

        hidden = {}
        for inp in form.css("input[type=hidden]"):
            name = inp.attributes.get("name", "")
            value = inp.attributes.get("value", "")
            if name:
                hidden[name] = value

        save_url = action if action.startswith("http") else f"https://consent.google.com{action}"
        resp3 = client.post(save_url, data=hidden)

        if resp3.status_code in (301, 302, 303):
            redirect = resp3.headers.get("location", "")
            if redirect:
                resp4 = client.get(redirect)
                return resp4.text

    # Fallback
    logger.warning("Could not bypass consent page")
    return resp.text


def _extract_js_data(html: str, script_class: str = "ds:1") -> list | None:
    """Extract JSON data from a Google Flights script tag."""
    parser = LexborHTMLParser(html)
    escaped_class = script_class.replace(":", r"\:")
    script = parser.css_first(f"script.{escaped_class}")
    if not script:
        return None

    js = script.text()
    try:
        data_start = js.index("data:") + 5
    except ValueError:
        return None

    # Find the matching bracket for the data array
    depth = 0
    i = data_start
    while i < len(js):
        if js[i] == "[":
            depth += 1
        elif js[i] == "]":
            depth -= 1
            if depth == 0:
                break
        i += 1

    try:
        return json.loads(js[data_start : i + 1])
    except json.JSONDecodeError:
        return None


# --- Flight data parsing ---

def _build_booking_url(origin: str, dest: str, date_out: str, date_return: str = "") -> str:
    """Build Google Flights deep link."""
    if date_return:
        return (
            f"https://www.google.com/travel/flights?q=Flights+from+{origin}+to+{dest}"
            f"+on+{date_out}+return+{date_return}&curr=EUR"
        )
    return f"https://www.google.com/travel/flights?q=Flights+from+{origin}+to+{dest}+on+{date_out}&curr=EUR"


def _fmt_time(t: list) -> str:
    """Format a [hour, minute] list as 'HH:MM'."""
    if not t or not isinstance(t, list):
        return ""
    h = t[0] if len(t) > 0 else 0
    m = t[1] if len(t) > 1 else 0
    return f"{h:02d}:{m:02d}"


def _fmt_date(d: list) -> str:
    """Format a [year, month, day] list as 'YYYY-MM-DD'."""
    if not d or not isinstance(d, list) or len(d) < 3:
        return ""
    return f"{d[0]:04d}-{d[1]:02d}-{d[2]:02d}"


def _calc_duration_mins(dep_date: list, dep_time: list, arr_date: list, arr_time: list) -> int:
    """Calculate flight duration in minutes from date/time lists."""
    try:
        from datetime import datetime
        dep = datetime(dep_date[0], dep_date[1], dep_date[2], dep_time[0], dep_time[1] if len(dep_time) > 1 else 0)
        arr = datetime(arr_date[0], arr_date[1], arr_date[2], arr_time[0], arr_time[1] if len(arr_time) > 1 else 0)
        return int((arr - dep).total_seconds() / 60)
    except (IndexError, TypeError, ValueError):
        return 0


def _detect_transport_type(segments: list) -> str:
    """Detect if this is a train/bus from segment airport names."""
    train_keywords = {"hauptbahnhof", "hbf", "station", "gare", "estação", "central station", "railway"}
    bus_keywords = {"bus station", "coach station", "zob"}
    for seg in segments:
        try:
            names = []
            if len(seg) > 4 and isinstance(seg[4], str):
                names.append(seg[4].lower())
            if len(seg) > 5 and isinstance(seg[5], str):
                names.append(seg[5].lower())
            for n in names:
                if any(kw in n for kw in train_keywords):
                    return "train"
                if any(kw in n for kw in bus_keywords):
                    return "bus"
        except (IndexError, TypeError):
            continue
    return "flight"


def _parse_route_data(
    data: list,
    requested_origin: str,
    requested_dest: str,
    date_out: str,
    date_return: str = "",
) -> list[dict]:
    """Parse Google Flights specific-route data.

    Google returns 'Best flights' in data[2][0] and 'Other departing flights'
    in data[3][0]. We parse both sections.
    """
    results = []

    # Collect flight groups from both sections
    all_flight_groups = []
    for idx in [2, 3]:
        try:
            section = data[idx][0]
            if isinstance(section, list):
                all_flight_groups.extend(section)
        except (IndexError, TypeError):
            continue

    if not all_flight_groups:
        return results

    origin_info = _airport_map.get(requested_origin, {})

    for flight_group in all_flight_groups:
        try:
            f = flight_group[0] if isinstance(flight_group, list) and flight_group else None
            if not f or not isinstance(f, list) or len(f) < 10:
                continue

            airline_code = f[0] or ""
            airline_names = f[1] if isinstance(f[1], list) else []
            airline_name = ", ".join(airline_names) if airline_names else airline_code
            segments = f[2] if isinstance(f[2], list) else []
            origin_code = f[3] or requested_origin
            dep_date = f[4]  # [year, month, day]
            dep_time = f[5]  # [hour, minute]
            dest_code = f[6] or requested_dest
            arr_date = f[7]  # [year, month, day]
            arr_time = f[8]  # [hour, minute]
            price = f[9]

            if not price or price <= 0:
                continue

            # Stops from layover list at index 13
            layovers = f[13] if len(f) > 13 and isinstance(f[13], list) else []
            stops = len(layovers)

            # Duration
            dur_mins = _calc_duration_mins(dep_date, dep_time, arr_date, arr_time)
            if dur_mins > 0:
                hours, mins = divmod(dur_mins, 60)
                duration_str = f"{hours}h {mins:02d}m"
            else:
                duration_str = ""

            # Transport type detection
            transport = _detect_transport_type(segments)

            dest_info = _airport_map.get(dest_code, {})

            # Calculate nights
            nights = 0
            out_d = _fmt_date(dep_date)
            ret_d = date_return or ""
            if out_d and ret_d:
                try:
                    d_out = date_type.fromisoformat(out_d)
                    d_ret = date_type.fromisoformat(ret_d)
                    nights = (d_ret - d_out).days
                except (ValueError, TypeError):
                    pass

            results.append({
                "origin_code": origin_code,
                "origin_city": origin_info.get("city", ""),
                "destination_code": dest_code,
                "destination_city": dest_info.get("city", ""),
                "destination_country": dest_info.get("country", ""),
                "outbound_date": out_d or date_out,
                "return_date": ret_d,
                "nights": nights,
                "outbound_airline": airline_name,
                "return_airline": "",
                "outbound_departure_time": _fmt_time(dep_time),
                "outbound_arrival_time": _fmt_time(arr_time),
                "return_departure_time": "",
                "return_arrival_time": "",
                "price": float(price),
                "booking_url": _build_booking_url(
                    origin_code, dest_code,
                    out_d or date_out, ret_d,
                ),
                "outbound_stops": stops,
                "return_stops": 0,
                "duration": duration_str,
                "transport_type": transport,
            })

        except (IndexError, TypeError, ValueError):
            continue

    results.sort(key=lambda x: x["price"])
    return results


def _parse_explore_data(
    data: list,
    requested_origin: str,
    requested_dest: str,
    date_out: str,
    date_return: str = "",
) -> list[dict]:
    """Parse Google Flights 'explore' mode data into FlightResult format.

    Explore mode returns cheapest flights from an origin to multiple destinations.
    Each itinerary group represents a different origin airport, with segments
    showing the cheapest options to various destinations.
    """
    results = []

    try:
        groups = data[1][0][18]
    except (IndexError, TypeError):
        return results

    origin_info = _airport_map.get(requested_origin, {})

    for group in groups:
        for itin in group:
            try:
                segments = itin[0]
                meta = itin[1] if len(itin) > 1 else None
            except (IndexError, TypeError):
                continue

            # Meta contains origin city info
            origin_city_name = ""
            if meta and isinstance(meta, list) and len(meta) > 1:
                origin_city_name = meta[1] if isinstance(meta[1], str) else ""

            for seg in segments:
                try:
                    out_date = seg[0]  # "2026-06-11"
                    ret_date = seg[1] or ""  # "2026-06-17"
                    airline_code = seg[16] if len(seg) > 16 else ""
                    airline_name = seg[17] if len(seg) > 17 else ""
                    stops = seg[18] if len(seg) > 18 else 0
                    price = seg[19] if len(seg) > 19 else 0

                    # Destination info from seg[24] and seg[29]
                    dest_city = ""
                    dest_airport_code = ""
                    if len(seg) > 24 and seg[24]:
                        try:
                            dest_city = seg[24][1] if isinstance(seg[24], list) and len(seg[24]) > 1 else ""
                        except (IndexError, TypeError):
                            pass
                    if len(seg) > 29 and seg[29]:
                        dest_airport_code = seg[29]

                    if not price or price <= 0:
                        continue

    # Filter by destination if one was requested (supports comma-separated list)
                    if requested_dest and dest_airport_code:
                        dest_filter_set = {d.strip().upper() for d in requested_dest.split(",")} if "," in requested_dest else {requested_dest.upper()}
                        if dest_airport_code.upper() not in dest_filter_set:
                            continue

                    # Calculate nights
                    nights = 0
                    if out_date and ret_date:
                        try:
                            d_out = date_type.fromisoformat(out_date)
                            d_ret = date_type.fromisoformat(ret_date)
                            nights = (d_ret - d_out).days
                        except (ValueError, TypeError):
                            pass

                    # Use dest airport code for lookup
                    actual_dest_info = _airport_map.get(dest_airport_code, {})

                    results.append({
                        "origin_code": requested_origin,
                        "origin_city": origin_city_name or origin_info.get("city", ""),
                        "destination_code": dest_airport_code or requested_dest,
                        "destination_city": dest_city or actual_dest_info.get("city", ""),
                        "destination_country": actual_dest_info.get("country", ""),
                        "outbound_date": out_date or date_out,
                        "return_date": ret_date or date_return,
                        "nights": nights,
                        "outbound_airline": airline_name or "",
                        "return_airline": "",
                        "outbound_departure_time": "",
                        "outbound_arrival_time": "",
                        "return_departure_time": "",
                        "return_arrival_time": "",
                        "price": float(price),
                        "booking_url": _build_booking_url(
                            requested_origin,
                            dest_airport_code or requested_dest,
                            out_date or date_out,
                            ret_date,
                        ),
                        "outbound_stops": stops if isinstance(stops, int) else 0,
                        "return_stops": 0,
                        "duration": "",
                        "transport_type": "flight",
                    })

                except (IndexError, TypeError, ValueError):
                    continue

    results.sort(key=lambda x: x["price"])
    return results


# --- Public API ---

async def search_flights_http(
    origin: str,
    destination: str = "",
    date_out: str = "",
    date_return: str = "",
    max_results: int = 30,
) -> list[dict]:
    """
    Search flights using fast HTTP requests (no browser).
    Returns explore-mode data: cheapest prices per route/date.
    ~10x faster than Playwright.
    """
    cache_key = _cache_key(origin, destination, date_out, date_return)
    cached = _get_cached(cache_key)
    if cached is not None:
        return cached[:max_results]

    # Build the explore query URL
    if destination:
        query_parts = [f"Flights from {origin} to {destination}"]
    else:
        query_parts = [f"Flights from {origin}"]
    if date_out:
        query_parts.append(f"on {date_out}")
    if date_return:
        query_parts.append(f"return {date_return}")

    query = "+".join("+".join(p.split()) for p in query_parts)
    url = f"https://www.google.com/travel/flights?q={query}&curr=EUR&hl=en"

    logger.info(f"HTTP scrape: {origin} -> {destination} ({date_out})")

    try:
        html = _fetch_with_consent(url)
    except Exception as e:
        logger.error(f"HTTP fetch error: {e}")
        return []

    data = _extract_js_data(html, "ds:1")
    if not data:
        logger.warning("No flight data found in response")
        return []

    # When a specific destination is given, Google returns route-level data
    # at data[2][0][N][0]. For open exploration (no dest), it uses data[1][0][18].
    parsed = []
    if destination:
        parsed = _parse_route_data(data, origin, destination, date_out, date_return)
    if not parsed:
        parsed = _parse_explore_data(data, origin, destination, date_out, date_return)

    logger.info(f"HTTP scrape: found {len(parsed)} results for {origin} -> {destination}")

    if parsed:
        _set_cache(cache_key, parsed)

    return parsed[:max_results]
