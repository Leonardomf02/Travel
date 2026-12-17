"""Fonte Google Flights (traz companhias fora da Ryanair/Wizz: easyJet,
Vueling, TAP, Transavia, ...).

Dois modos (GOOGLE_FLIGHTS_MODE):
  - "http" (omissão): um GET com TLS de Chrome (curl_cffi) e o cookie de
    consentimento. O Google já manda os cartões dos voos renderizados no HTML,
    com o mesmo aria-label que o browser mostra. Leve e sem Chromium, por isso
    funciona também na NAS (ARMv7, onde não há Playwright).
  - "browser": Playwright headless, como antes. Só serve onde há Chromium.
Em "http", se nenhuma pesquisa trouxer voos e o Playwright existir, tenta-se o
browser antes de desistir.

A API da easyJet (Akamai com prova-de-trabalho) bloqueia automação; o Google
não, e mostra a easyJet e a TAP na mesma.

Faz só pesquisas ONE-WAY e devolve Legs diretas (nonstop) — o trip_finder
emparelha ida+volta como já faz com a Ryanair/Wizz. É uma fonte CARA (um
pedido por rota+data), por isso: várias em paralelo, e só no modo com filtro
de país (poucas rotas) e opt-in (include_more_airlines).
"""

import asyncio
import html as _html
import logging
import os
import re
from datetime import datetime

from ryanair import Leg

logger = logging.getLogger(__name__)

_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
       "(KHTML, like Gecko) Chrome/124 Safari/537.36")

# Cookies de consentimento: sem eles, na UE o Google redireciona para
# consent.google.com. O curto chega ao browser (que ainda clica no botão se
# for preciso); por HTTP só o SOCS completo passa a parede.
_SOCS = "CAISNQgDEitib3F1ZXN0"
_SOCS_HTTP = "CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg"

# Regex sobre o aria-label de cada cartão (parte estável do DOM)
_RE_PRICE = re.compile(r"From\s+([\d,]+)\s+euros", re.I)
_RE_AIRLINE = re.compile(r"flight with\s+(.+?)\.\s*(?:Operated by|Leaves|This)", re.I)
_RE_TIMES = re.compile(
    r"at\s+(\d{1,2}:\d{2}\s*[AP]M)\s+on.*?arrives.*?at\s+(\d{1,2}:\d{2}\s*[AP]M)\s+on",
    re.I | re.S)
# No HTML cru: os aria-label dos cartões começam sempre por "From N euros"
_RE_HTML_CARD = re.compile(r'aria-label="(From [\d,]+ euros[^"]*)"')


def enabled() -> bool:
    return os.getenv("GOOGLE_FLIGHTS_ENABLED", "true").lower() != "false"


def _mode() -> str:
    return os.getenv("GOOGLE_FLIGHTS_MODE", "http").lower()


def _to_24h(t: str) -> str:
    """'6:10 AM' -> '06:10' (o Google separa a hora do AM/PM com um espaço estreito)."""
    try:
        return datetime.strptime(re.sub(r"\s+", "", t).upper(), "%I:%M%p").strftime("%H:%M")
    except ValueError:
        return ""


def _oneway_url(o: str, d: str, day: str) -> str:
    return (f"https://www.google.com/travel/flights?hl=en&curr=EUR&gl=US"
            f"&q=Flights%20from%20{o}%20to%20{d}%20on%20{day}%20one%20way")


async def _accept_consent(page) -> None:
    for label in ("Accept all", "Reject all"):
        try:
            btn = page.get_by_role("button", name=label)
            if await btn.count():
                await btn.first.click(timeout=2500)
                await page.wait_for_timeout(1500)
                return
        except Exception:
            pass


def _legs_from_arias(arias, origin: str, dest: str, day: str,
                     dest_city: str, dest_country: str, nonstop_only: bool) -> list[Leg]:
    legs: list[Leg] = []
    for aria in arias:
        if "euro" not in aria.lower():
            continue
        if nonstop_only and "nonstop flight" not in aria.lower():
            continue
        mp = _RE_PRICE.search(aria)
        if not mp:
            continue
        price = float(mp.group(1).replace(",", ""))
        airline = "Other"
        ma = _RE_AIRLINE.search(aria)
        if ma:
            airline = re.sub(r"\s+", " ", ma.group(1)).strip()
        dep_time = arr_time = ""
        mt = _RE_TIMES.search(aria)
        if mt:
            dep_time, arr_time = _to_24h(mt.group(1)), _to_24h(mt.group(2))
        legs.append(Leg(airline, origin, dest, dest_city, dest_country, day,
                        dep_time, arr_time, price, _oneway_url(origin, dest, day)))
    # dedupe por (companhia, partida); manter o mais barato
    best: dict = {}
    for l in legs:
        k = (l.airline, l.dep_time)
        if k not in best or l.price < best[k].price:
            best[k] = l
    return sorted(best.values(), key=lambda l: l.price)


def _parse_html(text: str, origin: str, dest: str, day: str,
                dest_city: str, dest_country: str, nonstop_only: bool) -> list[Leg]:
    arias = [_html.unescape(a) for a in _RE_HTML_CARD.findall(text)]
    return _legs_from_arias(arias, origin, dest, day, dest_city, dest_country, nonstop_only)


async def _parse_cards(page, origin: str, dest: str, day: str,
                       dest_city: str, dest_country: str, nonstop_only: bool) -> list[Leg]:
    arias = []
    for li in await page.query_selector_all("ul li"):
        aria = await li.get_attribute("aria-label") or ""
        if "euro" not in aria.lower():
            el = await li.query_selector("[aria-label*='euros']")
            aria = (await el.get_attribute("aria-label") if el else "") or ""
        arias.append(aria)
    return _legs_from_arias(arias, origin, dest, day, dest_city, dest_country, nonstop_only)


def _bucket(pairs) -> dict:
    """[(query, legs)] -> {dest_code: {"out": [Leg], "in": [Leg]}}"""
    result: dict = {}
    for q, legs in pairs:
        if not legs:
            continue
        key = q["dest"] if q["side"] == "out" else q["origin"]
        bucket = result.setdefault(key, {"out": [], "in": []})
        bucket[q["side"]].extend(legs)
    return result


async def _collect_http(queries: list[dict], nonstop_only: bool) -> dict:
    try:
        from curl_cffi.requests import AsyncSession
    except Exception as e:
        logger.warning("curl_cffi indisponível: %s", e)
        return {}
    concurrency = int(os.getenv("GOOGLE_FLIGHTS_CONCURRENCY", "5"))
    sem = asyncio.Semaphore(concurrency)
    blocked = False

    async with AsyncSession(impersonate="chrome", timeout=30) as s:
        s.cookies.set("SOCS", _SOCS_HTTP, domain=".google.com")

        async def _run(q):
            nonlocal blocked
            async with sem:
                url = _oneway_url(q["origin"], q["dest"], q["day"])
                for attempt in range(2):
                    try:
                        r = await s.get(url, headers={"Accept-Language": "en-US,en;q=0.9"})
                        if r.status_code == 429 or "/sorry/" in str(r.url):
                            blocked = True
                            return q, []
                        if "consent.google" in str(r.url):
                            raise RuntimeError("parede de consentimento")
                        if r.status_code != 200:
                            raise RuntimeError(f"HTTP {r.status_code}")
                        return q, _parse_html(r.text, q["origin"], q["dest"], q["day"],
                                              q["dest_city"], q["dest_country"], nonstop_only)
                    except Exception as e:
                        if attempt:
                            logger.debug("Google Flights %s->%s %s: %s",
                                         q["origin"], q["dest"], q["day"], e)
                        else:
                            await asyncio.sleep(1)
                return q, []

        pairs = await asyncio.gather(*[_run(q) for q in queries])
    if blocked:
        logger.warning("Google Flights travou alguns pedidos (429/captcha)")
    return _bucket(pairs)


async def _collect_browser(queries: list[dict], nonstop_only: bool) -> dict:
    concurrency = int(os.getenv("GOOGLE_FLIGHTS_CONCURRENCY", "5"))
    sel_timeout = int(os.getenv("GOOGLE_FLIGHTS_SELECTOR_TIMEOUT_MS", "12000"))

    try:
        from playwright.async_api import async_playwright
    except Exception as e:
        logger.warning("Playwright indisponível: %s", e)
        return {}

    result: dict = {}
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                headless=True, args=["--disable-blink-features=AutomationControlled"])
            ctx = await browser.new_context(user_agent=_UA, locale="en-US",
                                            viewport={"width": 1360, "height": 900})
            await ctx.add_cookies([{"name": "SOCS", "value": _SOCS,
                                    "domain": ".google.com", "path": "/"}])

            sem = asyncio.Semaphore(concurrency)

            async def _run(q):
                async with sem:
                    page = await ctx.new_page()
                    try:
                        await page.goto(_oneway_url(q["origin"], q["dest"], q["day"]),
                                        wait_until="domcontentloaded", timeout=40000)
                        await _accept_consent(page)
                        try:
                            await page.wait_for_selector("ul li", timeout=sel_timeout)
                        except Exception:
                            pass
                        await page.wait_for_timeout(600)
                        legs = await _parse_cards(page, q["origin"], q["dest"], q["day"],
                                                  q["dest_city"], q["dest_country"], nonstop_only)
                        return q, legs
                    except Exception as e:
                        logger.debug("Google Flights %s->%s %s: %s",
                                     q["origin"], q["dest"], q["day"], e)
                        return q, []
                    finally:
                        await page.close()

            result = _bucket(await asyncio.gather(*[_run(q) for q in queries]))

            await browser.close()
    except Exception as e:
        logger.warning("Google Flights indisponível: %s", e)
        return {}
    return result


def _browser_available() -> bool:
    try:
        import playwright  # noqa: F401
        return True
    except Exception:
        return False


async def collect_legs(queries: list[dict], nonstop_only: bool = True,
                       max_queries: int | None = None) -> dict:
    """Corre pesquisas one-way (várias em paralelo) e devolve
    {dest_code: {"out": [Leg], "in": [Leg]}}.

    Cada query: {origin, dest, dest_city, dest_country, day, side}  (side: "out"|"in").
    A chave do resultado é sempre o código do destino da viagem.
    """
    if not enabled() or not queries:
        return {}
    if max_queries is None:
        max_queries = int(os.getenv("GOOGLE_FLIGHTS_MAX_QUERIES", "40"))
    queries = queries[:max_queries]

    if _mode() == "browser":
        return await _collect_browser(queries, nonstop_only)
    result = await _collect_http(queries, nonstop_only)
    if not result and _browser_available():
        logger.info("Google Flights por HTTP sem resultados; a tentar com browser")
        result = await _collect_browser(queries, nonstop_only)
    return result
