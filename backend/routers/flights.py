import logging
from datetime import date, timedelta
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from auth import get_current_user
import models
import schemas
from amadeus_flights import search_flights, set_airport_map, has_credentials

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

set_airport_map(AIRPORTS)


# --- Endpoints ---

@router.get("/airports")
def get_airports():
    return AIRPORTS


@router.get("/has-api-key")
def has_api_key():
    return {"has_key": has_credentials()}


@router.post("/search", response_model=List[schemas.FlightResult])
async def search(
    params: schemas.FlightSearchRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not params.origins:
        return []
    if not has_credentials():
        raise HTTPException(
            status_code=400,
            detail="AMADEUS_API_KEY/SECRET não configurados. Cria conta grátis em developers.amadeus.com e adiciona ao .env.",
        )

    # Exclude visited destinations
    visited_cities: set = set()
    if params.exclude_visited:
        visited = (
            db.query(models.VisitedPlace)
            .filter(models.VisitedPlace.user_id == current_user.id)
            .all()
        )
        visited_cities = {(v.city.lower(), v.country.lower()) for v in visited}

    # Build search dates within window
    search_dates: list[str] = []
    current = params.date_from
    while current <= params.date_to:
        if not params.departure_days or current.weekday() in params.departure_days:
            search_dates.append(current.isoformat())
        current += timedelta(days=1)

    # Limit to avoid burning quota
    max_dates = 6
    if len(search_dates) > max_dates:
        step = len(search_dates) / max_dates
        search_dates = [search_dates[int(i * step)] for i in range(max_dates)]

    origins = [o.upper() for o in params.origins]
    destinations = [d.upper() for d in params.destinations] if params.destinations else []
    if not destinations:
        # Sensible Europe-wide defaults so the UI works without picking
        defaults = ["BCN", "FCO", "CDG", "BER", "AMS", "ATH", "LIS", "MAD", "MXP"]
        destinations = [d for d in defaults if d not in origins][:4]

    is_roundtrip = params.trip_type == "roundtrip"
    nights_mid = max(1, (params.min_nights + params.max_nights) // 2)

    # Query Amadeus per origin/destination/date
    all_results: list[dict] = []
    for origin in origins:
        for dest in destinations:
            if origin == dest:
                continue
            for d in search_dates:
                ret_date = ""
                if is_roundtrip:
                    out_date = date.fromisoformat(d)
                    ret_date = (out_date + timedelta(days=nights_mid)).isoformat()
                try:
                    flights = await search_flights(
                        origin=origin,
                        destination=dest,
                        departure_date=d,
                        return_date=ret_date,
                        adults=1,
                        max_results=8,
                        non_stop=(params.max_stops == 0),
                    )
                    all_results.extend(flights)
                except Exception as e:
                    logger.error(f"Amadeus {origin}->{dest} {d}: {e}")

    # Filter visited
    if visited_cities:
        all_results = [
            r for r in all_results
            if (r.get("destination_city", "").lower(), r.get("destination_country", "").lower())
            not in visited_cities
        ]

    # Filter by stops
    if params.max_stops is not None:
        all_results = [r for r in all_results if r.get("outbound_stops", 0) <= params.max_stops]

    # Dedup + sort by price
    seen = set()
    unique: list[schemas.FlightResult] = []
    for r in sorted(all_results, key=lambda x: x["price"]):
        key = f"{r['origin_code']}|{r['destination_code']}|{r['outbound_date']}|{r['outbound_airline']}|{r['price']:.0f}"
        if key not in seen:
            seen.add(key)
            unique.append(schemas.FlightResult(**r))

    return unique[:100]
