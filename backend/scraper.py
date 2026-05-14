"""
Google Flights Scraper using Playwright (headless Chromium).
Returns REAL flight prices by scraping Google Flights directly.
"""

import asyncio
import hashlib
import logging
import re
import time
from typing import Optional

from fast_flights import FlightQuery, Passengers, create_query
from playwright.async_api import async_playwright

logger = logging.getLogger(__name__)

# --- In-memory cache ---
_cache: dict[str, dict] = {}
CACHE_TTL = 3600 * 6  # 6 hours


def _cache_key(origin: str, dest: str, date_out: str, date_return: str = "") -> str:
    raw = f"{origin}|{dest}|{date_out}|{date_return}"
    return hashlib.md5(raw.encode()).hexdigest()


def _get_cached(key: str) -> list | None:
    entry = _cache.get(key)
    if entry and (time.time() - entry["ts"]) < CACHE_TTL:
        return entry["data"]
    return None


def _set_cache(key: str, data: list):
    _cache[key] = {"data": data, "ts": time.time()}


# --- URL builders ---

def _build_search_url(origin: str, destination: str, date_out: str, date_return: str = "") -> str:
    """Build Google Flights search URL using protobuf encoding."""
    if date_return:
        flight_data = [
            FlightQuery(date=date_out, from_airport=origin, to_airport=destination),
            FlightQuery(date=date_return, from_airport=destination, to_airport=origin),
        ]
        trip = "round-trip"
    else:
        flight_data = [
            FlightQuery(date=date_out, from_airport=origin, to_airport=destination),
        ]
        trip = "one-way"
    query_obj = create_query(
        flights=flight_data,
        trip=trip,
        seat="economy",
        passengers=Passengers(adults=1),
        currency="EUR",
        language="en",
    )
    return query_obj.url()


def _build_booking_url(origin: str, dest: str, date_out: str) -> str:
    """Build a clean Google Flights URL for the user to book."""
    return f"https://www.google.com/travel/flights?q=Flights+from+{origin}+to+{dest}+on+{date_out}&curr=EUR"


# --- Scraper ---

async def scrape_flights(
    origin: str,
    destination: str,
    date_out: str,
    date_return: str = "",
    max_results: int = 30,
) -> list[dict]:
    """
    Scrape Google Flights for real flight prices.
    Supports both one-way and round-trip.
    """
    cache_key = _cache_key(origin, destination, date_out, date_return)
    cached = _get_cached(cache_key)
    if cached is not None:
        return cached[:max_results]

    url = _build_search_url(origin, destination, date_out, date_return)
    logger.info(f"Scraping: {origin} -> {destination} ({date_out})")

    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=True)
            context = await browser.new_context(
                locale="en-US",
                viewport={"width": 1280, "height": 900},
                user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                           "AppleWebKit/537.36 (KHTML, like Gecko) "
                           "Chrome/131.0.0.0 Safari/537.36",
            )
            await context.add_cookies([
                {
                    "name": "CONSENT",
                    "value": "YES+cb.20240101-00-p0.en+FX+111",
                    "domain": ".google.com",
                    "path": "/",
                },
                {
                    "name": "SOCS",
                    "value": "CAISNggjEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjQwMjI3MDgzMl9SQzIaAmVuIAEaBgiA_L6uBg",
                    "domain": ".google.com",
                    "path": "/",
                },
            ])

            page = await context.new_page()
            await page.goto(url, wait_until="domcontentloaded", timeout=30000)

            # Accept cookies if consent page appears
            try:
                btn = page.locator('button:has-text("Accept all")')
                if await btn.count() > 0:
                    await btn.first.click()
                    await page.wait_for_timeout(2000)
            except Exception:
                pass

            # Wait for results to load
            await page.wait_for_timeout(8000)

            # Extract flight data
            raw_flights = await page.evaluate(r"""() => {
                const results = [];
                const allSpans = document.querySelectorAll('span');
                const priceSpans = [];
                const seen = new Set();

                for (const span of allSpans) {
                    const text = span.textContent.trim();
                    if (/^[\u20AC\$\u00A3][\d,]+$/.test(text) && span.offsetParent !== null) {
                        const rect = span.getBoundingClientRect();
                        const key = Math.round(rect.top) + '|' + text;
                        if (!seen.has(key)) {
                            seen.add(key);
                            priceSpans.push({el: span, text: text});
                        }
                    }
                }

                for (const {el: priceEl, text: priceText} of priceSpans) {
                    let card = priceEl;
                    let found = false;
                    for (let i = 0; i < 15; i++) {
                        card = card.parentElement;
                        if (!card) break;
                        const t = card.textContent || '';
                        if (/\d{1,2}:\d{2}\s*[AP]M/.test(t) && /\d+\s*hr/.test(t)) {
                            const imgs = card.querySelectorAll('img');
                            if (imgs.length < 20) {
                                found = true;
                                break;
                            }
                        }
                    }

                    if (!found) continue;

                    const text = card.textContent || '';

                    // Detect transport type: train, bus, or flight
                    let transportType = 'flight';
                    const textLower = text.toLowerCase();
                    if (/\b(train|comboio|trem|rail|hauptbahnhof|gare|estação|station|zug|tgv|intercit)/i.test(text)) {
                        transportType = 'train';
                    } else if (/\b(bus|autocarro|coach|flixbus|ônibus)/i.test(text)) {
                        transportType = 'bus';
                    }

                    // Times appear duplicated: "7:35 PM7:35 PM on ... – 10:25 PM10:25 PM on ..."
                    // Deduplicate consecutive identical times
                    const allTimes = text.match(/\d{1,2}:\d{2}\s*[AP]M/g) || [];
                    const times = [];
                    for (const t of allTimes) {
                        if (times.length === 0 || times[times.length - 1] !== t) {
                            times.push(t);
                        }
                    }

                    // Airline: appears after last time mention, before duration
                    // Text pattern: "...10:25 PM on Mon, Jun 15easyJet1 hr 50 min..."
                    let airline = '';
                    const airlineMatch = text.match(
                        /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s*\w+\s*\d+([a-zA-Z][\w\s\u00B7.\-]+?)(?=\d+\s*hr)/
                    );
                    if (airlineMatch) {
                        airline = airlineMatch[1].trim();
                    }
                    if (!airline) {
                        // Fallback: look between PM/AM and duration
                        const fallback = text.match(
                            /[AP]M[^a-zA-Z]*(?:on\s+\w+,\s*\w+\s*\d+)?([a-zA-Z][\w\s\u00B7.\-]+?)(?=\d+\s*hr)/
                        );
                        if (fallback) {
                            airline = fallback[1].trim();
                        }
                    }
                    // Clean up "Operated by..." suffix
                    if (airline.includes('Operated by')) {
                        airline = airline.split('Operated by')[0].trim();
                    }
                    // Clean up combined airlines like "VuelingIberia" -> "Vueling, Iberia"
                    airline = airline.replace(/([a-z])([A-Z])/g, '$1, $2');
                    // Fix known airline names that get split incorrectly
                    airline = airline.replace(/easy,\s*Jet/gi, 'easyJet');
                    airline = airline.replace(/Wizz,\s*Air/gi, 'Wizz Air');

                    const durMatch = text.match(/(\d+\s*hr?\s*(?:\d+\s*min)?)/i);
                    const duration = durMatch ? durMatch[1].trim() : '';

                    let stops = -1;
                    if (/\bNonstop\b/i.test(text)) stops = 0;
                    else {
                        const sm = text.match(/(\d+)\s*stop/i);
                        if (sm) stops = parseInt(sm[1]);
                    }

                    const routeMatch = text.match(
                        /([A-Z]{3})[^A-Z]*(?:[\w\s]+Airport)?\s*[\u2013\-]+\s*([A-Z]{3})/
                    );

                    results.push({
                        price: priceText,
                        times: times.slice(0, 2),
                        airline: airline,
                        duration: duration,
                        stops: stops,
                        route: routeMatch ? [routeMatch[1], routeMatch[2]] : [],
                        transportType: transportType,
                    });
                }

                return results;
            }""")

            await browser.close()

    except Exception as e:
        logger.error(f"Scraper error: {e}")
        return []

    parsed = _parse_results(raw_flights, origin, destination, date_out, date_return)

    if parsed:
        _set_cache(cache_key, parsed)

    return parsed[:max_results]


# --- Parse helpers ---

def _parse_price(price_text: str) -> float:
    if not price_text:
        return 0
    cleaned = price_text.replace("\u20ac", "").replace("$", "").replace("\u00a3", "")
    cleaned = cleaned.replace(",", "").replace("\u00a0", "").strip()
    try:
        return float(cleaned)
    except ValueError:
        return 0


# Airport code -> city/country lookup
_airport_map: dict[str, dict] = {}


def set_airport_map(airports: list[dict]):
    """Called once at startup to populate airport code -> info mapping."""
    for a in airports:
        _airport_map[a["code"]] = a


def _parse_results(
    raw_flights: list[dict],
    origin: str,
    destination: str,
    date_out: str,
    date_return: str = "",
) -> list[dict]:
    results = []
    seen_keys = set()

    origin_info = _airport_map.get(origin, {})
    dest_info = _airport_map.get(destination, {})

    for f in raw_flights:
        price = _parse_price(f.get("price", ""))
        if price <= 0:
            continue

        times = f.get("times", [])
        dedup_key = f"{price}|{f.get('airline', '')}|{'|'.join(times)}"
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        dep_time = times[0] if len(times) > 0 else ""
        arr_time = times[1] if len(times) > 1 else ""

        transport = f.get("transportType", "flight")

        nights = 0
        if date_return:
            from datetime import date as date_type
            try:
                d_out = date_type.fromisoformat(date_out)
                d_ret = date_type.fromisoformat(date_return)
                nights = (d_ret - d_out).days
            except Exception:
                pass

        # For trains/buses, link to proper booking sites using city names
        origin_city = origin_info.get("city", origin)
        dest_city = dest_info.get("city", destination)
        if transport == "train":
            booking_url = f"https://www.google.com/search?q={origin_city.replace(' ', '+')}+to+{dest_city.replace(' ', '+')}+train+tickets+{date_out}"
        elif transport == "bus":
            booking_url = f"https://www.google.com/search?q={origin_city.replace(' ', '+')}+to+{dest_city.replace(' ', '+')}+bus+tickets+{date_out}"
        else:
            booking_url = _build_booking_url(origin, destination, date_out)

        results.append({
            "origin_code": origin,
            "origin_city": origin_info.get("city", ""),
            "destination_code": destination,
            "destination_city": dest_info.get("city", ""),
            "destination_country": dest_info.get("country", ""),
            "outbound_date": date_out,
            "return_date": date_return,
            "nights": nights,
            "outbound_airline": f.get("airline", ""),
            "return_airline": "",
            "outbound_departure_time": dep_time,
            "outbound_arrival_time": arr_time,
            "return_departure_time": "",
            "return_arrival_time": "",
            "price": price,
            "booking_url": booking_url,
            "outbound_stops": max(f.get("stops", 0), 0),
            "return_stops": 0,
            "duration": f.get("duration", ""),
            "transport_type": transport,
        })

    results.sort(key=lambda x: x["price"])
    return results
