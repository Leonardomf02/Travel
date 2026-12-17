"""Engine Trip Finder: combina pernas de ida e volta de Ryanair + Wizz.

Para cada origem corre as duas fontes em paralelo (Ryanair via httpx async, Wizz
via threadpool). Depois, por destino, escolhe o par (ida, volta) de menor preço
total dentro da janela de noites — ida e volta podem ser de companhias diferentes.
"""

import asyncio
import logging
import os
from datetime import date, timedelta

import httpx

import google_flights
import ryanair
import wizz
from place_names import city_key, country_key
from ryanair import Leg

logger = logging.getLogger(__name__)

# Máx. de rotas a enriquecer com preço diário Ryanair (modo filtro de país)
_DAILY_MAX_ROUTES = 25

# Google Flights (opt-in): quantos destinos e datas por lado enriquecer.
# Nº de pesquisas de browser ≈ dests × 2 lados × datas → manter modesto (é lento).
_GF_MAX_DESTS = int(os.getenv("GOOGLE_FLIGHTS_MAX_DESTS", "5"))
_GF_DATES_PER_SIDE = int(os.getenv("GOOGLE_FLIGHTS_DATES_PER_SIDE", "2"))
# Teto total de pesquisas (encontrados + sementes) para não estourar o tempo
_GF_SEED_QUERY_CAP = int(os.getenv("GOOGLE_FLIGHTS_QUERY_CAP", "28"))
# Máx. de datas por semente quando sobra orçamento (poucas sementes, janela larga)
_GF_SEED_MAX_DATES = int(os.getenv("GOOGLE_FLIGHTS_SEED_MAX_DATES", "4"))


def _google_url(o: str, d: str, out: str, ret: str) -> str:
    return (f"https://www.google.com/travel/flights?q=Flights+from+{o}+to+{d}"
            f"+on+{out}+returning+{ret}&curr=EUR")


def _same_airports(out: Leg, ret: Leg) -> bool:
    """A volta tem de regressar exatamente ao aeroporto de onde a ida partiu.
    Garante que nunca se combina ida para um aeroporto com volta de outro."""
    return ret.origin == out.destination and ret.destination == out.origin


def _cheapest_by_day(legs: list[Leg]) -> dict[tuple[str, str, str], Leg]:
    """Perna mais barata por (origem, destino, dia), de qualquer companhia."""
    best: dict[tuple[str, str, str], Leg] = {}
    for l in legs:
        k = (l.origin, l.destination, l.date)
        if k not in best or l.price < best[k].price:
            best[k] = l
    return best


def _best_pairs(outs: list[Leg], ins: list[Leg], min_n: int, max_n: int,
                limit: int | None = None, return_by: date | None = None,
                departure_days: set[int] | None = None):
    """Pares (ida, volta) com nights ∈ [min_n, max_n], mais baratos primeiro.

    Considera TODAS as idas e voltas (uma por dia, a mais barata): cortar às N
    mais baratas de cada lado perdia rotas inteiras quando essas não caíam a
    2-5 noites umas das outras (ex. LIS/OPO→EDI em Nov-Dez davam zero pares).
    A volta regressa sempre ao aeroporto de onde a ida partiu.
    """
    best_in = _cheapest_by_day(ins)
    cands = []
    for o in _cheapest_by_day(outs).values():
        try:
            out_day = date.fromisoformat(o.date)
        except ValueError:
            continue
        if departure_days and out_day.weekday() not in departure_days:
            continue
        for nights in range(min_n, max_n + 1):
            ret_day = out_day + timedelta(days=nights)
            if return_by and ret_day > return_by:
                break
            i = best_in.get((o.destination, o.origin, ret_day.isoformat()))
            if i:
                cands.append((o.price + i.price, o, i, nights))
    cands.sort(key=lambda c: c[0])
    return [(o, i, nights) for _, o, i, nights in cands[:limit]]


def _to_result(o: Leg, i: Leg, nights: int) -> dict:
    mixed = o.airline != i.airline
    origin, dest = o.origin, o.destination
    # Deep link de ida+volta só existe para Ryanair/Wizz e quando ambas as pernas
    # são da mesma companhia; para o resto (mistos, ou easyJet/TAP via Google)
    # usam-se os links individuais de cada perna + um combinado Google.
    single_builder = None if mixed else {
        "Ryanair": ryanair.roundtrip_url, "Wizz Air": wizz.roundtrip_url,
    }.get(o.airline)
    if single_builder:
        out_url, ret_url = "", ""
        combined = single_builder(origin, dest, o.date, i.date)
    else:
        out_url, ret_url = o.booking_url, i.booking_url
        combined = _google_url(origin, dest, o.date, i.date)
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


async def _ryanair_daily_legs(client, origin, out_from, out_to, in_to, country_codes,
                              roundtrip: bool = True,
                              dest_codes: set[str] | None = None) -> list[tuple[str, str, list[Leg]]]:
    """Preço diário Ryanair por rota filtrada por país, nas duas direções.

    O roundTripFares/oneWayFares só devolve 1 fare por destino; isto acrescenta
    o mais barato de cada dia para haver várias combinações de datas/durações.
    Devolve [(dest, "out"|"in", legs)].
    """
    routes = await ryanair.get_routes(client, origin)
    if dest_codes:
        # Aeroportos escolhidos: só essas rotas, sem o teto do modo país.
        targets = [r for r in routes if r["code"] in dest_codes]
    else:
        targets = [r for r in routes if r["country_code"] in country_codes][:_DAILY_MAX_ROUTES]
    sem = asyncio.Semaphore(8)

    async def daily(rt, o, d, d_from, d_to):
        async with sem:
            return await ryanair.cheapest_per_day(
                client, o, d, rt["city"], rt["country_name"], d_from, d_to)

    tasks = []
    for rt in targets:
        dest = rt["code"]
        tasks.append((dest, "out", daily(rt, origin, dest, out_from, out_to)))
        if roundtrip:
            tasks.append((dest, "in", daily(rt, dest, origin, out_from, in_to)))
    results = await asyncio.gather(*(t[2] for t in tasks))
    return [(dest, side, legs) for (dest, side, _), legs in zip(tasks, results) if legs]


def _distinct_dates(legs: list[Leg], n: int) -> list[str]:
    """As `n` datas distintas mais baratas de um conjunto de pernas."""
    dates: list[str] = []
    for l in sorted(legs, key=lambda x: x.price):
        if l.date and l.date not in dates:
            dates.append(l.date)
        if len(dates) >= n:
            break
    return dates


def _unique_seeds(seeds: list[dict], covered: set[str]) -> list[dict]:
    """Sementes por cobrir, sem códigos repetidos."""
    out, seen = [], set(covered)
    for s in seeds:
        code = s["code"].upper()
        if code in seen:
            continue
        seen.add(code)
        out.append(s)
    return out


def _sample_dates(out_from: str, out_to: str, n: int) -> list[str]:
    """`n` datas espalhadas uniformemente no intervalo [out_from, out_to]."""
    d0, d1 = date.fromisoformat(out_from), date.fromisoformat(out_to)
    span = (d1 - d0).days
    if n <= 1 or span <= 0:
        return [out_from]
    return [(d0 + timedelta(days=round(span * i / (n - 1)))).isoformat() for i in range(n)]


async def _google_enrich(origin: str, legs: dict, seeds: list[dict],
                         out_from: str, out_to: str, min_n: int, max_n: int) -> None:
    """Acrescenta pernas Google Flights (easyJet/Vueling/TAP...). Muta `legs`.

    Dois tipos de destino:
      - já encontrados pela Ryanair/Wizz → pesquisa nas datas que já provaram ter voos;
      - sementes (aeroportos do país que a Ryanair/Wizz não cobrem) → datas amostradas
        da janela, para trazer rotas exclusivas de outras companhias (ex. easyJet GVA).
    """
    queries: list[dict] = []

    ranked = sorted(legs.items(),
                    key=lambda kv: min([l.price for l in kv[1]["out"]], default=1e9))
    for dest, data in ranked[:_GF_MAX_DESTS]:
        ref = data["out"] or data["in"]
        if not ref:
            continue
        city, country = ref[0].dest_city, ref[0].dest_country
        for day in _distinct_dates(data["out"], _GF_DATES_PER_SIDE):
            queries.append({"origin": origin, "dest": dest, "dest_city": city,
                            "dest_country": country, "day": day, "side": "out"})
        for day in _distinct_dates(data["in"], _GF_DATES_PER_SIDE):
            queries.append({"origin": dest, "dest": origin, "dest_city": city,
                            "dest_country": country, "day": day, "side": "in"})

    # sementes ainda não cobertas (nem sequer o próprio aeroporto de origem)
    covered = set(legs) | {origin}
    pending = _unique_seeds(seeds, covered)
    # Num país sem rotas Ryanair/Wizz (ex. Suíça) as sementes são a ÚNICA fonte: com
    # poucas sementes sobra orçamento, e 2 datas fixas numa janela de meses davam
    # sempre a mesma partida e a mesma duração. Espalha o que sobra por elas.
    n_dates = _GF_DATES_PER_SIDE
    if pending:
        budget = max(0, _GF_SEED_QUERY_CAP - len(queries)) // (2 * len(pending))
        n_dates = max(_GF_DATES_PER_SIDE, min(_GF_SEED_MAX_DATES, budget))
    # Alterna as durações para não devolver todas as opções com as mesmas noites
    nights_cycle = list(range(min_n, max_n + 1)) or [max(min_n, 1)]
    for s in pending:
        if len(queries) >= _GF_SEED_QUERY_CAP:
            break
        dest = s["code"].upper()
        covered.add(dest)
        for i, od in enumerate(_sample_dates(out_from, out_to, n_dates)):
            nights = nights_cycle[i % len(nights_cycle)]
            rd = (date.fromisoformat(od) + timedelta(days=nights)).isoformat()
            queries.append({"origin": origin, "dest": dest, "dest_city": s["city"],
                            "dest_country": s["country"], "day": od, "side": "out"})
            queries.append({"origin": dest, "dest": origin, "dest_city": s["city"],
                            "dest_country": s["country"], "day": rd, "side": "in"})

    if not queries:
        return
    gf = await google_flights.collect_legs(queries)
    for dest, data in gf.items():
        b = legs.setdefault(dest, {"out": [], "in": []})
        b["out"].extend(data["out"])
        b["in"].extend(data["in"])


async def _collect_origin(client, origin, out_from, out_to, in_to,
                          min_n, max_n, country_codes, wizz_max_routes=None,
                          include_more_airlines=False, seeds=None, dest_codes=None):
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

    # --- Ryanair diário (só com filtro de país: poucas rotas, várias opções) ---
    if country_codes:
        for dest, side, day_legs in await _ryanair_daily_legs(
                client, origin, out_from, out_to, in_to, country_codes, dest_codes=dest_codes):
            bucket(dest)[side].extend(day_legs)

    # --- Wizz (threadpool) ---
    if wizz.enabled():
        wz_routes = wizz.routes_from(origin)
        if country_codes:
            wz_routes = [r for r in wz_routes if r["country_code"] in country_codes]
        wz_legs = await asyncio.to_thread(
            wizz.collect_legs, origin, wz_routes, out_from, out_to, in_to,
            True, wizz_max_routes,
        )
        for dest, data in wz_legs.items():
            b = bucket(dest)
            b["out"].extend(data["out"])
            b["in"].extend(data["in"])

    # --- Google Flights (opt-in; só com filtro de país p/ limitar nº de rotas) ---
    if include_more_airlines and country_codes and google_flights.enabled():
        await _google_enrich(origin, legs, seeds or [], out_from, out_to, min_n, max_n)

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


async def _collect_oneway(client, origin, out_from, out_to, country_codes,
                          include_more_airlines=False, seeds=None,
                          dest_codes=None) -> dict[str, list[Leg]]:
    """Recolhe só idas (RY + W6) por destino para uma origem."""
    legs: dict[str, list[Leg]] = {}
    ry_country = country_codes[0] if len(country_codes) == 1 else None
    ry_legs = await ryanair.one_way_fares(client, origin, out_from, out_to, ry_country)
    for leg in ry_legs:
        legs.setdefault(leg.destination, []).append(leg)

    if country_codes:
        for dest, _, day_legs in await _ryanair_daily_legs(
                client, origin, out_from, out_to, out_to, country_codes, roundtrip=False,
                dest_codes=dest_codes):
            legs.setdefault(dest, []).extend(day_legs)

    if wizz.enabled():
        wz_routes = wizz.routes_from(origin)
        if country_codes:
            wz_routes = [r for r in wz_routes if r["country_code"] in country_codes]
        wz_legs = await asyncio.to_thread(
            wizz.collect_legs, origin, wz_routes, out_from, out_to, out_to, False)
        for dest, data in wz_legs.items():
            legs.setdefault(dest, []).extend(data["out"])

    # --- Google Flights (opt-in; só idas: encontrados + sementes do país) ---
    if include_more_airlines and country_codes and google_flights.enabled():
        queries = []
        ranked = sorted(legs.items(),
                        key=lambda kv: min([l.price for l in kv[1]], default=1e9))
        for dest, dlegs in ranked[:_GF_MAX_DESTS]:
            if not dlegs:
                continue
            city, country = dlegs[0].dest_city, dlegs[0].dest_country
            for day in _distinct_dates(dlegs, _GF_DATES_PER_SIDE):
                queries.append({"origin": origin, "dest": dest, "dest_city": city,
                                "dest_country": country, "day": day, "side": "out"})
        pending = _unique_seeds(seeds or [], set(legs) | {origin})
        n_dates = _GF_DATES_PER_SIDE
        if pending:
            budget = max(0, _GF_SEED_QUERY_CAP - len(queries)) // len(pending)
            n_dates = max(_GF_DATES_PER_SIDE, min(_GF_SEED_MAX_DATES, budget))
        for s in pending:
            if len(queries) >= _GF_SEED_QUERY_CAP:
                break
            dest = s["code"].upper()
            for day in _sample_dates(out_from, out_to, n_dates):
                queries.append({"origin": origin, "dest": dest, "dest_city": s["city"],
                                "dest_country": s["country"], "day": day, "side": "out"})
        if queries:
            gf = await google_flights.collect_legs(queries)
            for dest, data in gf.items():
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
    return_by: date | None = None,
    include_more_airlines: bool = False,
    seed_destinations: list[dict] | None = None,
    destination_codes: list[str] | None = None,
    departure_days: list[int] | None = None,
) -> list[dict]:
    out_from = date_from.isoformat()
    out_to = date_to.isoformat()
    # Com data de regresso limite (modo "datas exatas"), a volta nunca passa dela;
    # caso contrário deixa-se a janela estender-se max_nights além da última partida.
    in_to = (return_by if return_by else date_to + timedelta(days=max_nights + 1)).isoformat()

    # Países pedidos -> códigos ISO2 (filtro Ryanair/Wizz e comparação, seja
    # qual for a língua em que o nome veio)
    country_names_lc = {country_key(c) for c in country_names if c.strip()}
    country_codes = sorted(c for c in country_names_lc if len(c) == 2)

    visited_cities = visited_cities or set()
    wanted_codes = set(destination_codes or [])

    days = set(departure_days or [])  # 0 = segunda, como date.weekday()

    def keep(leg) -> bool:
        if wanted_codes and leg.destination not in wanted_codes:
            return False
        c = country_key(leg.dest_country)
        if country_names_lc and c not in country_names_lc:
            return False
        if c in visited_countries:
            return False
        if visited_cities and city_key(leg.dest_city) in visited_cities:
            return False
        return True

    # Aeroportos escolhidos: todas as opções, só ordenadas por preço (corta só
    # no max_results). Filtro de país: várias opções por rota, mas com teto para
    # uma rota barata não esconder as outras. "Qualquer lado": uma por destino.
    country_filter = bool(country_names_lc)
    if wanted_codes:
        per_route = None
    elif country_filter:
        per_route = 10
    else:
        per_route = 1

    results = []
    async with httpx.AsyncClient() as client:
        if trip_type == "oneway":
            per_origin = await asyncio.gather(*[
                _collect_oneway(client, o.upper(), out_from, out_to, country_codes,
                                include_more_airlines, seed_destinations,
                                dest_codes=wanted_codes)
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
                        if days and date.fromisoformat(leg.date).weekday() not in days:
                            continue
                        seen_dates.add(leg.date)
                        results.append(_to_result_oneway(leg))
                        if per_route and len(seen_dates) >= per_route:
                            break
        else:
            per_origin = await asyncio.gather(*[
                _collect_origin(client, o.upper(), out_from, out_to, in_to,
                                min_nights, max_nights, country_codes,
                                include_more_airlines=include_more_airlines,
                                seeds=seed_destinations, dest_codes=wanted_codes)
                for o in origins
            ])
            for legs in per_origin:
                for dest, data in legs.items():
                    if not data["out"] or not data["in"]:
                        continue
                    pairs = _best_pairs(data["out"], data["in"], min_nights, max_nights,
                                        per_route, return_by=return_by,
                                        departure_days=days)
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


async def calendar(
    origins: list[str],
    country_names: list[str],
    date_from: date,
    date_to: date,
    min_nights: int,
    max_nights: int,
    visited_countries: set[str],
    visited_cities: set[str] | None = None,
    trip_type: str = "roundtrip",
    return_by: date | None = None,
    destination_codes: list[str] | None = None,
) -> dict:
    """Perna mais barata de cada dia por rota (Ryanair diário + Wizz), nos dois
    sentidos. Alimenta o calendário/gráfico de preços do UI, que emparelha as
    datas do lado dele. Mesmos filtros de destino/visitados da `search`."""
    out_from = date_from.isoformat()
    out_to = date_to.isoformat()
    in_to = (return_by if return_by else date_to + timedelta(days=max_nights + 1)).isoformat()
    names_lc = {country_key(c) for c in country_names if c.strip()}
    country_codes = sorted(c for c in names_lc if len(c) == 2)
    wanted = set(destination_codes or [])
    visited_cities = visited_cities or set()

    def keep_dest(code: str, country: str, city: str) -> bool:
        if wanted and code not in wanted:
            return False
        c = country_key(country)
        if names_lc and c not in names_lc:
            return False
        return c not in visited_countries and city_key(city) not in visited_cities

    out_legs: list[Leg] = []
    in_legs: list[Leg] = []
    async with httpx.AsyncClient() as client:
        if trip_type == "oneway":
            per_origin = await asyncio.gather(*[
                _collect_oneway(client, o.upper(), out_from, out_to, country_codes,
                                dest_codes=wanted)
                for o in origins
            ])
            for legs in per_origin:
                for idas in legs.values():
                    out_legs.extend(idas)
        else:
            per_origin = await asyncio.gather(*[
                _collect_origin(client, o.upper(), out_from, out_to, in_to,
                                min_nights, max_nights, country_codes, dest_codes=wanted)
                for o in origins
            ])
            for legs in per_origin:
                for data in legs.values():
                    out_legs.extend(data["out"])
                    in_legs.extend(data["in"])

    def rows(legs: list[Leg], dest_of) -> list[dict]:
        out = []
        for l in _cheapest_by_day(legs).values():
            if not keep_dest(dest_of(l), l.dest_country, l.dest_city):
                continue
            out.append({"origin": l.origin, "destination": l.destination,
                        "dest_city": l.dest_city, "dest_country": l.dest_country,
                        "date": l.date, "price": round(l.price, 2), "airline": l.airline,
                        "dep_time": l.dep_time, "arr_time": l.arr_time,
                        "booking_url": l.booking_url})
        return sorted(out, key=lambda r: (r["date"], r["price"]))

    return {
        "outbound": rows(out_legs, lambda l: l.destination),
        "inbound": rows(in_legs, lambda l: l.origin),
    }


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

    # No scan noturno a latência não importa: cobre mais rotas Wizz do que
    # o limite interativo, para o histórico de preços não ficar cego a rotas.
    wizz_max = int(os.getenv("WIZZ_SCAN_MAX_ROUTES", "60"))

    results: list[dict] = []
    async with httpx.AsyncClient() as client:
        per_origin = await asyncio.gather(*[
            _collect_origin(client, o.upper(), out_from, out_to, in_to,
                            min_nights, max_nights, [], wizz_max_routes=wizz_max)
            for o in origins
        ])
        for legs in per_origin:
            for dest, data in legs.items():
                if not data["out"] or not data["in"]:
                    continue
                pairs = _best_pairs(data["out"], data["in"], min_nights, max_nights, limit=1)
                best = pairs[0] if pairs else None
                if not best:
                    continue
                results.append(_to_result(*best))
    return results

