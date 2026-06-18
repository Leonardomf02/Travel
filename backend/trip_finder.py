"""Engine Trip Finder: combina pernas de ida e volta de Ryanair + Wizz.

Para cada origem corre as duas fontes em paralelo (Ryanair via httpx async, Wizz
via threadpool). Depois, por destino, escolhe o par (ida, volta) de menor preço
total dentro da janela de noites — ida e volta podem ser de companhias diferentes.
"""

import asyncio
import logging
from datetime import date, timedelta

import httpx

import ryanair
import wizz
from ryanair import Leg

logger = logging.getLogger(__name__)

# Quantas pernas (ordenadas por preço) considerar por lado ao emparelhar
_TOP_K = 8


def _google_url(o: str, d: str, out: str, ret: str) -> str:
    return (f"https://www.google.com/travel/flights?q=Flights+from+{o}+to+{d}"
            f"+on+{out}+returning+{ret}&curr=EUR")


def _same_airports(out: Leg, ret: Leg) -> bool:
    """A volta tem de regressar exatamente ao aeroporto de onde a ida partiu.
    Garante que nunca se combina ida para um aeroporto com volta de outro."""
    return ret.origin == out.destination and ret.destination == out.origin


def _best_pair(outs: list[Leg], ins: list[Leg], min_n: int, max_n: int):
    """Par (ida, volta) de menor soma com nights ∈ [min_n, max_n]."""
    outs = sorted(outs, key=lambda l: l.price)[:_TOP_K]
    ins = sorted(ins, key=lambda l: l.price)[:_TOP_K]
    best = None
    best_total = 1e9
    for o in outs:
        for i in ins:
            if not _same_airports(o, i):
                continue
            try:
                nights = (date.fromisoformat(i.date) - date.fromisoformat(o.date)).days
            except ValueError:
                continue
            if nights < min_n or nights > max_n:
                continue
            total = o.price + i.price
            if total < best_total:
                best_total, best = total, (o, i, nights)
    return best


def _best_pairs(outs: list[Leg], ins: list[Leg], min_n: int, max_n: int, limit: int):
    """Vários pares (ida, volta) por rota, mais baratos primeiro, com datas distintas.

    Usado quando há filtro de país: o utilizador quer ver opções (datas/durações),
    não só o par mais barato dessa rota.
    """
    outs = sorted(outs, key=lambda l: l.price)[:_TOP_K]
    ins = sorted(ins, key=lambda l: l.price)[:_TOP_K]
    cands = []
    for o in outs:
        for i in ins:
            if not _same_airports(o, i):
                continue
            try:
                nights = (date.fromisoformat(i.date) - date.fromisoformat(o.date)).days
            except ValueError:
                continue
            if nights < min_n or nights > max_n:
                continue
            cands.append((o.price + i.price, o, i, nights))
    cands.sort(key=lambda c: c[0])
    seen_dates = set()
    out = []
    for _, o, i, nights in cands:
        if (o.date, i.date) in seen_dates:
            continue
        seen_dates.add((o.date, i.date))
        out.append((o, i, nights))
        if len(out) >= limit:
            break
    return out


def _to_result(o: Leg, i: Leg, nights: int) -> dict:
    mixed = o.airline != i.airline
    origin, dest = o.origin, o.destination
    if mixed:
        out_url, ret_url = o.booking_url, i.booking_url
        combined = _google_url(origin, dest, o.date, i.date)
    else:
        out_url, ret_url = "", ""
        builder = ryanair.roundtrip_url if o.airline == "Ryanair" else wizz.roundtrip_url
        combined = builder(origin, dest, o.date, i.date)
    return {
        "origin_code": origin,
        "origin_city": origin,
        "destination_code": dest,
        "destination_city": o.dest_city,
        "destination_country": o.dest_country,
        "outbound_date": o.date,
        "return_date": i.date,
        "nights": nights,
        "outbound_airline": o.airline,
        "return_airline": i.airline,
        "outbound_departure_time": o.dep_time,
        "outbound_arrival_time": o.arr_time,
        "return_departure_time": i.dep_time,
        "return_arrival_time": i.arr_time,
        "price": round(o.price + i.price, 2),
        "booking_url": combined,
        "outbound_booking_url": out_url,
        "return_booking_url": ret_url,
        "mixed_airlines": mixed,
        "outbound_stops": 0,
        "return_stops": 0,
        "transport_type": "flight",
        "direction": "outbound",
    }


async def _collect_origin(client, origin, out_from, out_to, in_to,
                          min_n, max_n, country_codes):
    """Recolhe idas/voltas (RY+W6) por destino para uma origem."""
    legs: dict[str, dict] = {}  # dest -> {"out": [Leg], "in": [Leg]}

    def bucket(dest):
        return legs.setdefault(dest, {"out": [], "in": []})

    # --- Ryanair (1 chamada; por país se filtro de 1 país) ---
    ry_country = country_codes[0] if len(country_codes) == 1 else None
    in_from = out_from
    pairs = await ryanair.round_trip_fares(
        client, origin, out_from, out_to, in_from, in_to,
        dur_from=min_n, dur_to=max_n, country_code=ry_country,
    )
    for leg_out, leg_in in pairs:
        b = bucket(leg_out.destination)
        b["out"].append(leg_out)
        b["in"].append(leg_in)

    # --- Wizz (threadpool) ---
    if wizz.enabled():
        ry_routes = await ryanair.get_routes(client, origin)
        wz_routes = wizz.routes_from(origin)
        if country_codes:
            wz_routes = [r for r in wz_routes if r["country_code"] in country_codes]
        wz_legs = await asyncio.to_thread(
            wizz.collect_legs, origin, wz_routes, out_from, out_to, in_to,
        )
        for dest, data in wz_legs.items():
            b = bucket(dest)
            b["out"].extend(data["out"])
            b["in"].extend(data["in"])

    return legs


def _to_result_oneway(o: Leg) -> dict:
    return {
        "origin_code": o.origin,
        "origin_city": o.origin,
        "destination_code": o.destination,
        "destination_city": o.dest_city,
        "destination_country": o.dest_country,
        "outbound_date": o.date,
        "return_date": "",
        "nights": 0,
        "outbound_airline": o.airline,
        "return_airline": "",
        "outbound_departure_time": o.dep_time,
        "outbound_arrival_time": o.arr_time,
        "return_departure_time": "",
        "return_arrival_time": "",
        "price": round(o.price, 2),
        "booking_url": o.booking_url,
        "outbound_booking_url": "",
        "return_booking_url": "",
        "mixed_airlines": False,
        "outbound_stops": 0,
        "return_stops": 0,
        "transport_type": "flight",
        "direction": "outbound",
    }


async def _collect_oneway(client, origin, out_from, out_to, country_codes) -> dict[str, list[Leg]]:
    """Recolhe só idas (RY + W6) por destino para uma origem."""
    legs: dict[str, list[Leg]] = {}
    ry_country = country_codes[0] if len(country_codes) == 1 else None
    ry_legs = await ryanair.one_way_fares(client, origin, out_from, out_to, ry_country)
    for leg in ry_legs:
        legs.setdefault(leg.destination, []).append(leg)

    if wizz.enabled():
        wz_routes = wizz.routes_from(origin)
        if country_codes:
            wz_routes = [r for r in wz_routes if r["country_code"] in country_codes]
        wz_legs = await asyncio.to_thread(
            wizz.collect_legs, origin, wz_routes, out_from, out_to, out_to, False)
        for dest, data in wz_legs.items():
            legs.setdefault(dest, []).extend(data["out"])
    return legs


async def search(
    origins: list[str],
    country_names: list[str],
    date_from: date,
    date_to: date,
    min_nights: int,
    max_nights: int,
    visited_countries: set[str],
    visited_cities: set[str] | None = None,
    trip_type: str = "roundtrip",
    max_results: int = 100,
) -> list[dict]:
    out_from = date_from.isoformat()
    out_to = date_to.isoformat()
    in_to = (date_to + timedelta(days=max_nights + 1)).isoformat()

    # Resolver nomes de país -> códigos ISO2 (para filtro Ryanair/Wizz)
    country_names_lc = {c.strip().lower() for c in country_names if c.strip()}
    country_codes = _names_to_codes(country_names_lc)

    visited_cities = visited_cities or set()

    def keep(leg) -> bool:
        c = (leg.dest_country or "").lower()
        if country_names_lc and c not in country_names_lc:
            return False
        if c in visited_countries:
            return False
        if visited_cities and (leg.dest_city or "").lower() in visited_cities:
            return False
        return True

    # Com filtro de país, o utilizador quer ver opções (várias origens e datas);
    # sem filtro ("qualquer lado"), uma melhor opção por destino para dar variedade.
    country_filter = bool(country_names_lc)
    per_route = 6 if country_filter else 1

    results = []
    async with httpx.AsyncClient() as client:
        if trip_type == "oneway":
            per_origin = await asyncio.gather(*[
                _collect_oneway(client, o.upper(), out_from, out_to, country_codes)
                for o in origins
            ])
            for legs in per_origin:
                for dest, idas in legs.items():
                    if not idas or not keep(idas[0]):
                        continue
                    seen_dates = set()
                    for leg in sorted(idas, key=lambda l: l.price):
                        if leg.date in seen_dates:
                            continue
                        seen_dates.add(leg.date)
                        results.append(_to_result_oneway(leg))
                        if len(seen_dates) >= per_route:
                            break
        else:
            per_origin = await asyncio.gather(*[
                _collect_origin(client, o.upper(), out_from, out_to, in_to,
                                min_nights, max_nights, country_codes)
                for o in origins
            ])
            for legs in per_origin:
                for dest, data in legs.items():
                    if not data["out"] or not data["in"]:
                        continue
                    pairs = _best_pairs(data["out"], data["in"], min_nights, max_nights, per_route)
                    for best in pairs:
                        if not keep(best[0]):
                            continue
                        results.append(_to_result(*best))

    # Dedupe + ordenar por preço. Com filtro de país preservamos origem+datas
    # (várias opções); sem filtro, uma por destino.
    seen = set()
    unique = []
    for r in sorted(results, key=lambda x: x["price"]):
        if country_filter:
            key = (r["origin_code"], r["destination_code"], r["outbound_date"], r["return_date"])
        else:
            key = r["destination_code"]
        if key in seen:
            continue
        seen.add(key)
        unique.append(r)
    return unique[:max_results]


async def scan_roundtrips(
    origins: list[str],
    date_from: date,
    date_to: date,
    min_nights: int,
    max_nights: int,
) -> list[dict]:
    """Scan everywhere ida+volta (usado pelo motor de deals). Sem filtros de país
    nem visitados — devolve o par mais barato por destino."""
    return await search(
        origins=origins,
        country_names=[],
        date_from=date_from,
        date_to=date_to,
        min_nights=min_nights,
        max_nights=max_nights,
        visited_countries=set(),
        trip_type="roundtrip",
        max_results=1000,
    )


async def scan_roundtrips(
    origins: list[str],
    date_from: date,
    date_to: date,
    min_nights: int,
    max_nights: int,
) -> list[dict]:
    """Par ida+volta mais barato por (origem, destino) — dados crus p/ histórico.

    Ao contrário de `search`, NÃO filtra países visitados nem faz dedupe entre
    origens: cada (origem, destino) é uma rota distinta no histórico de preços.
    Usado pelo scan de deals.
    """
    out_from = date_from.isoformat()
    out_to = date_to.isoformat()
    in_to = (date_to + timedelta(days=max_nights + 1)).isoformat()

    results: list[dict] = []
    async with httpx.AsyncClient() as client:
        per_origin = await asyncio.gather(*[
            _collect_origin(client, o.upper(), out_from, out_to, in_to,
                            min_nights, max_nights, [])
            for o in origins
        ])
        for legs in per_origin:
            for dest, data in legs.items():
                if not data["out"] or not data["in"]:
                    continue
                best = _best_pair(data["out"], data["in"], min_nights, max_nights)
                if not best:
                    continue
                results.append(_to_result(*best))
    return results


# Mapa nome→ISO2 para os países europeus servidos (filtro de destino)
_COUNTRY_CODES = {
    "spain": "es", "portugal": "pt", "italy": "it", "france": "fr",
    "germany": "de", "united kingdom": "gb", "netherlands": "nl",
    "greece": "gr", "austria": "at", "czech republic": "cz", "czechia": "cz",
    "hungary": "hu", "croatia": "hr", "bulgaria": "bg", "romania": "ro",
    "denmark": "dk", "norway": "no", "sweden": "se", "finland": "fi",
    "latvia": "lv", "lithuania": "lt", "estonia": "ee", "ireland": "ie",
    "belgium": "be", "turkey": "tr", "israel": "il", "morocco": "ma",
    "poland": "pl", "malta": "mt", "cyprus": "cy", "switzerland": "ch",
    "iceland": "is", "albania": "al", "serbia": "rs", "montenegro": "me",
    "north macedonia": "mk", "bosnia and herzegovina": "ba", "georgia": "ge",
    "armenia": "am", "moldova": "md", "ukraine": "ua", "luxembourg": "lu",
    "slovakia": "sk", "slovenia": "si", "jordan": "jo", "egypt": "eg",
    "united arab emirates": "ae", "saudi arabia": "sa",
}


def _names_to_codes(names_lc: set[str]) -> list[str]:
    return [code for name, code in _COUNTRY_CODES.items() if name in names_lc]
