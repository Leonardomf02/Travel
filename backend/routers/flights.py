import asyncio
import logging
import time
from typing import List

import httpx
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from auth import get_current_user
import models
import schemas
import ryanair
import trip_finder
import wizz

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/flights", tags=["flights"])

# Lista mínima usada só como fallback se as APIs Ryanair/Wizz falharem.
_FALLBACK_AIRPORTS = [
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

_airports_cache: dict = {"data": None, "expires_at": 0}
_AIRPORT_COUNTRY: dict[str, str] = {}


async def _all_airports() -> list[dict]:
    """Aeroportos reais Ryanair + Wizz: [{code, city, country}], cache 24h.

    Ryanair primeiro (nomes mais descritivos, ex. 'Brussels Charleroi'); a Wizz
    preenche o que falta. Cai na lista estática só se ambas as fontes falharem.
    """
    if _airports_cache["data"] and _airports_cache["expires_at"] > time.time():
        return _airports_cache["data"]

    try:
        async with httpx.AsyncClient() as client:
            ry = await ryanair.active_airports(client)
    except Exception as e:
        logger.warning(f"airports Ryanair: {e}")
        ry = []
    wz = []
    if wizz.enabled():
        try:
            wz = await asyncio.to_thread(wizz.airports)
        except Exception as e:
            logger.warning(f"airports Wizz: {e}")

    merged: dict[str, dict] = {}
    for a in ry + wz:
        merged.setdefault(a["code"], a)
    data = sorted(merged.values(), key=lambda a: (a["country"], a["city"]))
    if not data:
        data = _FALLBACK_AIRPORTS

    _airports_cache.update(data=data, expires_at=time.time() + 24 * 3600)
    _AIRPORT_COUNTRY.clear()
    _AIRPORT_COUNTRY.update({a["code"]: a["country"] for a in data})
    return data


# --- Endpoints ---

@router.get("/airports")
async def get_airports():
    return await _all_airports()


@router.get("/countries")
async def get_countries():
    """Países de destino servidos por Ryanair/Wizz, para o seletor do UI."""
    airports = await _all_airports()
    return sorted({a["country"] for a in airports if a["country"]})


@router.get("/sources")
def get_sources():
    return {"ryanair": True, "wizz": wizz.enabled()}


@router.post("/search", response_model=List[schemas.FlightResult])
async def search(
    params: schemas.FlightSearchRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not params.origins:
        return []

    # Exclusão de visitados: por cidade, por país, ambos, ou nada.
    mode = params.visited_filter or ("country" if params.exclude_visited else "off")
    visited_countries: set[str] = set()
    visited_cities: set[str] = set()
    if mode in ("city", "country", "both"):
        visited = (
            db.query(models.VisitedPlace)
            .filter(models.VisitedPlace.user_id == current_user.id)
            .all()
        )
        if mode in ("country", "both"):
            visited_countries = {v.country.lower() for v in visited if v.country}
        if mode in ("city", "both"):
            visited_cities = {v.city.lower() for v in visited if v.city}

    # Destinos por aeroporto convertidos em países (modo aeroporto do UI)
    country_names = list(params.destination_countries)
    if params.destinations and not _AIRPORT_COUNTRY:
        await _all_airports()
    for code in params.destinations:
        c = _AIRPORT_COUNTRY.get(code.upper())
        if c and c not in country_names:
            country_names.append(c)

    results = await trip_finder.search(
        origins=params.origins,
        country_names=country_names,
        date_from=params.date_from,
        date_to=params.date_to,
        min_nights=params.min_nights,
        max_nights=params.max_nights,
        visited_countries=visited_countries,
        visited_cities=visited_cities,
        trip_type=params.trip_type,
    )
    return [schemas.FlightResult(**r) for r in results]
