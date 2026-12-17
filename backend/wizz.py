"""Cliente Wizz Air (API privada, via curl_cffi com TLS impersonation).

A Wizz está atrás de Akamai e é hostil a automação:
  - a versão da API muda → descoberta dinâmica do bundle;
  - só o **primeiro POST de cada sessão** passa (os seguintes dão `InvalidProtocol`)
    → uma sessão nova (com warmup de cookies) por rota;
  - rate-limit agressivo (503) → retry com backoff e concorrência moderada.
Ida e volta vêm numa **única** chamada timetable (flightList com 2 pernas).

Degrada graciosamente: se algo partir devolve [], e a engine segue só com Ryanair.
Síncrono por design (curl_cffi); o trip_finder chama via asyncio.to_thread.
"""

import logging
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor

from curl_cffi import requests as creq

import fx
from ryanair import Leg

logger = logging.getLogger(__name__)

_BUNDLE = "https://wizzair.com/"
_VERSION_RE = re.compile(r"be\.wizzair\.com/[\d.]+/Api")

_base_cache: dict = {"base": None, "expires_at": 0}
_map_cache: dict = {"cities": None, "expires_at": 0}
_MAP_TTL = 24 * 3600


def enabled() -> bool:
    return os.getenv("WIZZ_ENABLED", "true").lower() != "false"


def _headers() -> dict:
    return {"Origin": "https://wizzair.com", "Referer": "https://wizzair.com/",
            "Content-Type": "application/json"}


def _new_session() -> tuple[creq.Session, str]:
    """Sessão fresca + HTML da homepage (warmup de cookies do Akamai)."""
    s = creq.Session(impersonate="chrome")
    html = s.get(_BUNDLE, timeout=20).text
    return s, html


def _api_base(html: str = "") -> str | None:
    if _base_cache["base"] and _base_cache["expires_at"] > time.time():
        return _base_cache["base"]
    if not html:
        try:
            _, html = _new_session()
        except Exception as e:
            logger.warning(f"Wizz _api_base: {e}")
            return None
    m = _VERSION_RE.search(html)
    if not m:
        logger.warning("Wizz: versão da API não encontrada no bundle")
        return None
    base = "https://" + m.group(0)
    _base_cache.update(base=base, expires_at=time.time() + 6 * 3600)
    return base


def get_map() -> list[dict]:
    """Lista de cidades Wizz com connections. 1 chamada global, cache 24h."""
    if _map_cache["cities"] and _map_cache["expires_at"] > time.time():
        return _map_cache["cities"]
    try:
        s, html = _new_session()
        base = _api_base(html)
        if not base:
            return []
        r = s.get(f"{base}/asset/map?languageCode=en-gb", headers=_headers(), timeout=20)
        cities = r.json().get("cities", [])
        _map_cache.update(cities=cities, expires_at=time.time() + _MAP_TTL)
        return cities
    except Exception as e:
        logger.warning(f"Wizz get_map: {e}")
        return []


def routes_from(origin: str) -> list[dict]:
    """[{code, country_name, country_code, city}] dos destinos Wizz de `origin`."""
    cities = get_map()
    by_iata = {c.get("iata"): c for c in cities}
    src = by_iata.get(origin)
    if not src:
        return []
    out = []
    for conn in src.get("connections", []):
        dest = by_iata.get(conn.get("iata"))
        if not dest:
            continue
        out.append({
            "code": dest["iata"],
            "country_name": dest.get("countryName", ""),
            "country_code": (dest.get("countryCode") or "").lower(),
            "city": dest.get("shortName", dest["iata"]),
        })
    return out


def airports() -> list[dict]:
    """Aeroportos Wizz: [{code, city, country}] a partir do mapa de cidades."""
    return [{
        "code": c["iata"],
        "city": c.get("shortName", c["iata"]),
        "country": c.get("countryName", ""),
        "lat": c.get("latitude"),
        "lng": c.get("longitude"),
    } for c in get_map() if c.get("iata")]


def _oneway_url(o: str, d: str, date: str) -> str:
    return f"https://wizzair.com/en-gb/booking/select-flight/{o}/{d}/{date}/null/1/0/0/null"


def roundtrip_url(o: str, d: str, out: str, ret: str) -> str:
    return f"https://wizzair.com/en-gb/booking/select-flight/{o}/{d}/{out}/{ret}/1/0/0/null"


def _parse_flights(flights: list, want_dep: str, want_arr: str) -> list[dict]:
    out = []
    for f in flights:
        # a Wizz agrupa estações vizinhas (KTW+KRK) → manter só a pedida
        if f.get("departureStation") != want_dep or f.get("arrivalStation") != want_arr:
            continue
        price = f.get("price", {})
        if not price.get("amount"):
            continue
        times = f.get("departureDates") or []
        dep = times[0][11:16] if times and "T" in times[0] else ""
        out.append({
            "date": (f.get("departureDate") or "")[:10],
            "dep_time": dep,
            "price_eur": fx.to_eur(price["amount"], price.get("currencyCode", "PLN")),
        })
    return out


def _fetch_route(origin: str, info: dict, out_from: str, out_to: str, in_to: str,
                 roundtrip: bool = True, retries: int = 3) -> tuple[str, dict] | None:
    """Ida (O→D) e, se roundtrip, volta (D→O) numa única chamada. Sessão fresca + retry."""
    dest = info["code"]
    flight_list = [{"departureStation": origin, "arrivalStation": dest, "from": out_from, "to": out_to}]
    if roundtrip:
        flight_list.append(
            {"departureStation": dest, "arrivalStation": origin, "from": out_from, "to": in_to})
    payload = {
        "flightList": flight_list,
        "priceType": "regular", "adultCount": 1, "childCount": 0, "infantCount": 0,
    }
    for attempt in range(retries):
        try:
            s, html = _new_session()
            base = _api_base(html)
            if not base:
                return None
            r = s.post(f"{base}/search/timetable", json=payload, headers=_headers(), timeout=20)
            if r.status_code == 200:
                body = r.json()
                outs = _parse_flights(body.get("outboundFlights") or [], origin, dest)
                ins = _parse_flights(body.get("returnFlights") or [], dest, origin)
                out_legs = [Leg("Wizz Air", origin, dest, info["city"], info["country_name"],
                                f["date"], f["dep_time"], "", f["price_eur"],
                                _oneway_url(origin, dest, f["date"])) for f in outs]
                in_legs = [Leg("Wizz Air", dest, origin, info["city"], info["country_name"],
                               f["date"], f["dep_time"], "", f["price_eur"],
                               _oneway_url(dest, origin, f["date"])) for f in ins]
                if out_legs or in_legs:
                    return dest, {"out": out_legs, "in": in_legs}
                return None
        except Exception as e:
            logger.debug(f"Wizz {origin}->{dest} tentativa {attempt}: {e}")
        time.sleep(0.8 * (attempt + 1))
    return None


def collect_legs(origin: str, dests: list[dict], out_from: str, out_to: str,
                 in_to: str, roundtrip: bool = True,
                 max_routes: int | None = None) -> dict:
    """{dest_code: {"out": [Leg], "in": [Leg]}} para os destinos Wizz da origem.

    Concorrência moderada (sessões frescas confinadas a cada thread). Síncrono —
    chamar via asyncio.to_thread.
    """
    if not enabled() or not dests:
        return {}
    if max_routes is None:
        max_routes = int(os.getenv("WIZZ_MAX_ROUTES", "20"))
    dests = dests[:max_routes]
    workers = min(4, len(dests))

    result: dict = {}
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futures = [ex.submit(_fetch_route, origin, d, out_from, out_to, in_to, roundtrip)
                   for d in dests]
        for fut in futures:
            r = fut.result()
            if r:
                result[r[0]] = r[1]
    return result
