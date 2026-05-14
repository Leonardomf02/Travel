import logging
import os
import random
from datetime import date, timedelta
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from auth import get_current_user
import models
import schemas
from scraper import scrape_flights, set_airport_map
from serpapi_flights import search_flights_serpapi, set_airport_map as serpapi_set_airport_map
from http_scraper import search_flights_http, set_airport_map as http_set_airport_map
from transport_scraper import search_ground_transport, set_airport_map as transport_set_airport_map

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/flights", tags=["flights"])

# --- Airport Database (reference data for UI dropdowns) ---

AIRPORTS = [
    # Poland
    {"code": "WAW", "city": "Warsaw", "country": "Poland"},
    {"code": "WMI", "city": "Warsaw Modlin", "country": "Poland"},
    {"code": "KRK", "city": "Krakow", "country": "Poland"},
    {"code": "GDN", "city": "Gdansk", "country": "Poland"},
    {"code": "WRO", "city": "Wroclaw", "country": "Poland"},
    {"code": "KTW", "city": "Katowice", "country": "Poland"},
    {"code": "POZ", "city": "Poznan", "country": "Poland"},
    # Portugal
    {"code": "LIS", "city": "Lisbon", "country": "Portugal"},
    {"code": "OPO", "city": "Porto", "country": "Portugal"},
    {"code": "FAO", "city": "Faro", "country": "Portugal"},
    # Spain
    {"code": "BCN", "city": "Barcelona", "country": "Spain"},
    {"code": "MAD", "city": "Madrid", "country": "Spain"},
    {"code": "AGP", "city": "Malaga", "country": "Spain"},
    {"code": "VLC", "city": "Valencia", "country": "Spain"},
    {"code": "PMI", "city": "Palma de Mallorca", "country": "Spain"},
    # Italy
    {"code": "FCO", "city": "Rome", "country": "Italy"},
    {"code": "MXP", "city": "Milan", "country": "Italy"},
    {"code": "NAP", "city": "Naples", "country": "Italy"},
    {"code": "VCE", "city": "Venice", "country": "Italy"},
    {"code": "BGY", "city": "Bergamo", "country": "Italy"},
    # France
    {"code": "CDG", "city": "Paris", "country": "France"},
    {"code": "BVA", "city": "Paris Beauvais", "country": "France"},
    {"code": "MRS", "city": "Marseille", "country": "France"},
    {"code": "NCE", "city": "Nice", "country": "France"},
    # Germany
    {"code": "BER", "city": "Berlin", "country": "Germany"},
    {"code": "MUC", "city": "Munich", "country": "Germany"},
    {"code": "FRA", "city": "Frankfurt", "country": "Germany"},
    # UK
    {"code": "STN", "city": "London Stansted", "country": "United Kingdom"},
    {"code": "LTN", "city": "London Luton", "country": "United Kingdom"},
    {"code": "LGW", "city": "London Gatwick", "country": "United Kingdom"},
    {"code": "EDI", "city": "Edinburgh", "country": "United Kingdom"},
    # Netherlands
    {"code": "AMS", "city": "Amsterdam", "country": "Netherlands"},
    {"code": "EIN", "city": "Eindhoven", "country": "Netherlands"},
    # Central / Eastern Europe
    {"code": "ATH", "city": "Athens", "country": "Greece"},
    {"code": "SKG", "city": "Thessaloniki", "country": "Greece"},
    {"code": "VIE", "city": "Vienna", "country": "Austria"},
    {"code": "PRG", "city": "Prague", "country": "Czech Republic"},
    {"code": "BUD", "city": "Budapest", "country": "Hungary"},
    {"code": "ZAG", "city": "Zagreb", "country": "Croatia"},
    {"code": "SPU", "city": "Split", "country": "Croatia"},
    {"code": "DBV", "city": "Dubrovnik", "country": "Croatia"},
    {"code": "SOF", "city": "Sofia", "country": "Bulgaria"},
    {"code": "OTP", "city": "Bucharest", "country": "Romania"},
    # Nordics
    {"code": "CPH", "city": "Copenhagen", "country": "Denmark"},
    {"code": "OSL", "city": "Oslo", "country": "Norway"},
    {"code": "ARN", "city": "Stockholm", "country": "Sweden"},
    {"code": "HEL", "city": "Helsinki", "country": "Finland"},
    # Baltics
    {"code": "RIX", "city": "Riga", "country": "Latvia"},
    {"code": "VNO", "city": "Vilnius", "country": "Lithuania"},
    {"code": "TLL", "city": "Tallinn", "country": "Estonia"},
    # Other
    {"code": "DUB", "city": "Dublin", "country": "Ireland"},
    {"code": "BRU", "city": "Brussels", "country": "Belgium"},
    {"code": "IST", "city": "Istanbul", "country": "Turkey"},
    {"code": "TLV", "city": "Tel Aviv", "country": "Israel"},
    {"code": "RAK", "city": "Marrakech", "country": "Morocco"},
]

# Populate scraper's airport map at import time
set_airport_map(AIRPORTS)
serpapi_set_airport_map(AIRPORTS)
http_set_airport_map(AIRPORTS)
transport_set_airport_map(AIRPORTS)

_airport_lookup = {a["code"]: a for a in AIRPORTS}


# --- Endpoints ---

@router.get("/airports")
def get_airports():
    return AIRPORTS


@router.get("/has-api-key")
def has_api_key():
    """Check if SerpAPI key is configured."""
    key = os.getenv("SERPAPI_KEY", "")
    return {"has_key": bool(key)}


@router.post("/search", response_model=List[schemas.FlightResult])
async def search_flights(
    params: schemas.FlightSearchRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not params.origins:
        return []

    use_api = params.mode == "api"
    use_explore = params.mode == "explore"

    # Validate API key if using API mode
    if use_api and not os.getenv("SERPAPI_KEY", ""):
        raise HTTPException(status_code=400, detail="SERPAPI_KEY não configurada. Adiciona a chave no ficheiro .env do backend.")

    # Collect visited cities for exclusion
    visited_cities: set = set()
    if params.exclude_visited:
        visited = (
            db.query(models.VisitedPlace)
            .filter(models.VisitedPlace.user_id == current_user.id)
            .all()
        )
        visited_cities = {(v.city.lower(), v.country.lower()) for v in visited}

    # Generate dates to search within the range
    search_dates: list[str] = []
    current = params.date_from
    while current <= params.date_to:
        if not params.departure_days or current.weekday() in params.departure_days:
            search_dates.append(current.isoformat())
        current += timedelta(days=1)

    # Limit dates to avoid too many requests (for scraper/API modes)
    if use_api:
        max_dates = 5  # API has limited quota
    elif not use_explore:
        max_dates = 7
    else:
        max_dates = 30  # Explore handles its own limiting
    if len(search_dates) > max_dates:
        step = len(search_dates) / max_dates
        search_dates = [search_dates[int(i * step)] for i in range(max_dates)]

    # Build origin/destination pairs
    origins = [o.upper() for o in params.origins]
    destinations = [d.upper() for d in params.destinations] if params.destinations else []

    if not destinations and not use_explore:
        default_dests = ["BCN", "FCO", "CDG", "BER", "AMS", "ATH", "LIS"]
        destinations = [d for d in default_dests if d not in origins][:4]

    is_roundtrip = params.trip_type == "roundtrip"

    # Search flights for each origin/destination/date combination
    all_results: list[dict] = []

    if use_explore:
        # Explore mode: HTTP requests per origin
        # When a specific destination is given, search multiple dates (one per week-ish)
        # When no destination, fewer requests since each returns many destinations
        dest_filter = ",".join(destinations) if destinations else ""
        max_explore_dates = 4 if destinations else 1
        explore_dates = search_dates[:1] if not search_dates else search_dates
        if len(explore_dates) > max_explore_dates:
            step = len(explore_dates) / max_explore_dates
            explore_dates = [explore_dates[int(i * step)] for i in range(max_explore_dates)]

        for origin in origins:
            for d in explore_dates:
                try:
                    if is_roundtrip:
                        nights = random.randint(params.min_nights, params.max_nights)
                        out_date = date.fromisoformat(d)
                        ret_date = (out_date + timedelta(days=nights)).isoformat()
                    else:
                        ret_date = ""
                    flights = await search_flights_http(origin, dest_filter, d, ret_date)
                    all_results.extend(flights)
                except Exception as e:
                    logger.error(f"Explore failed for {origin} on {d}: {e}")
                    continue
    else:
        max_dates_per_route = 3 if not use_api else 2  # Fewer for API to conserve quota
        for origin in origins:
            for dest in destinations:
                if origin == dest:
                    continue
                for d in search_dates[:max_dates_per_route]:
                    try:
                        if is_roundtrip:
                            nights = random.randint(params.min_nights, params.max_nights)
                            out_date = date.fromisoformat(d)
                            ret_date = (out_date + timedelta(days=nights)).isoformat()
                        else:
                            ret_date = ""

                        if use_api:
                            flights = await search_flights_serpapi(origin, dest, d, ret_date)
                        else:
                            flights = await scrape_flights(origin, dest, d, ret_date)
                        all_results.extend(flights)
                    except Exception as e:
                        logger.error(f"{'API' if use_api else 'Scrape'} failed for {origin}->{dest} on {d}: {e}")
                        continue

    # --- Ground transport (buses + trains) ---
    # Only search when specific destinations are given and not filtered out
    search_ground = not params.transport_modes or any(m in params.transport_modes for m in ("bus", "train"))
    ground_dests = destinations if destinations else list({r.get("destination_code", "") for r in all_results if r.get("destination_code")})
    if search_ground and ground_dests:
        # Use a date a few days ahead for better availability/prices
        ground_dates_pool = [d for d in search_dates if d >= (date.today() + timedelta(days=1)).isoformat()]
        if not ground_dates_pool:
            ground_dates_pool = search_dates[:1] if search_dates else [params.date_from.isoformat()]
        # Search up to 2 dates for ground transport
        ground_dates = ground_dates_pool[:1]
        if len(ground_dates_pool) > 7:
            ground_dates.append(ground_dates_pool[len(ground_dates_pool) // 2])

        for origin in origins:
            for dest in ground_dests:
                if origin == dest:
                    continue
                for gd in ground_dates:
                    try:
                        # Outbound: origin → destination
                        ground = await search_ground_transport(origin, dest, gd)
                        for r in ground:
                            r["direction"] = "outbound"
                        all_results.extend(ground)
                    except Exception as e:
                        logger.error(f"Ground transport failed {origin}->{dest}: {e}")

                    # Return: destination → origin (only for roundtrip)
                    if is_roundtrip:
                        try:
                            nights = random.randint(params.min_nights, params.max_nights)
                            ret_date_obj = date.fromisoformat(gd) + timedelta(days=nights)
                            ret_date_str = ret_date_obj.isoformat()
                            ground_ret = await search_ground_transport(dest, origin, ret_date_str)
                            for r in ground_ret:
                                r["direction"] = "return"
                            all_results.extend(ground_ret)
                        except Exception as e:
                            logger.error(f"Ground transport return failed {dest}->{origin}: {e}")

    # Filter out visited destinations
    if visited_cities:
        all_results = [
            r for r in all_results
            if (r.get("destination_city", "").lower(), r.get("destination_country", "").lower())
            not in visited_cities
        ]

    # Filter by max stops
    if params.max_stops is not None:
        all_results = [
            r for r in all_results
            if r.get("outbound_stops", 0) <= params.max_stops
        ]

    # Filter by transport modes
    if params.transport_modes:
        all_results = [
            r for r in all_results
            if r.get("transport_type", "flight") in params.transport_modes
        ]

    # Deduplicate and sort by price
    seen = set()
    unique_results = []
    for r in sorted(all_results, key=lambda x: x["price"]):
        direction = r.get("direction", "outbound")
        r.setdefault("direction", "outbound")
        key = f"{direction}|{r['origin_code']}|{r['destination_code']}|{r['outbound_date']}|{r['price']}|{r['outbound_airline']}"
        if key not in seen:
            seen.add(key)
            unique_results.append(schemas.FlightResult(**r))

    return unique_results[:100]
