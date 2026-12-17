"""Sugestões do dia: 4 sítios para visitar, com 3 a 5 atrações cada, geradas pela
IA uma vez por dia e por user.

- Uma chamada à IA por dia (o iaedu é partilhado e tem limite de pedidos): o
  resultado fica guardado e é o mesmo o dia todo.
- Personalizadas: não sugere países onde já se foi, sítios já guardados nem o
  que já sugeriu nos últimos 60 dias; tem em conta o mês, o budget e se é
  estudante.
- Todas são sítios com voo direto barato a partir dos aeroportos do user (os
  preços vêm do histórico do scan de deals), e cada sugestão mostra o voo mais
  barato que houver para lá. Pede-se à IA um par a mais e ficam só as que têm
  voo.
- Se a IA falhar, mostram-se as do último dia que correu bem.
"""
import asyncio
import json
import logging
import time
from datetime import datetime, timedelta

import calendar
from datetime import date

import deals_engine
import models
import trip_finder
import visited_filter
from place_names import country_key

logger = logging.getLogger(__name__)

N_PLACES = 4
HISTORY_DAYS = 60
PRICE_MAX_AGE_DAYS = 7

_locks: dict[int, asyncio.Lock] = {}
_running: set[int] = set()
_last_fail: dict[int, float] = {}  # user -> quando a IA falhou (para não insistir)
_dirty: set[int] = set()  # mudou as preferências a meio de uma geração
RETRY_AFTER = 30 * 60

MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
             "agosto", "setembro", "outubro", "novembro", "dezembro"]


def today() -> str:
    # o contentor e o Mac correm em hora de Lisboa (TZ)
    return datetime.now().strftime("%Y-%m-%d")


def _latest(db, user_id: int, before: str | None = None):
    q = db.query(models.DailySuggestion).filter(models.DailySuggestion.user_id == user_id)
    if before:
        q = q.filter(models.DailySuggestion.day < before)
    return q.order_by(models.DailySuggestion.day.desc()).first()


def prefs(user) -> dict:
    """Quando o user quer viajar: meses (só os que ainda não passaram) e noites."""
    try:
        months = json.loads(user.sugg_months) if user.sugg_months else []
    except ValueError:
        months = []
    this_month = datetime.now().strftime("%Y-%m")
    months = sorted(m for m in months if isinstance(m, str) and m >= this_month)
    lo = user.sugg_min_nights or None
    hi = user.sugg_max_nights or None
    if lo and hi and hi < lo:
        lo, hi = hi, lo
    return {"months": months, "min_nights": lo, "max_nights": hi}


def _months_text(months: list[str]) -> str:
    names = [f"{MONTHS_PT[int(m[5:7]) - 1]} de {m[:4]}" for m in months]
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " ou " + names[-1]


async def _window_flights(user, p: dict, seen_countries: set[str]) -> list[dict]:
    """Ida e volta mais barata por destino nos meses e noites que o user quer
    (pesquisa a sério na Ryanair/Wizz, como a aba Procurar em "qualquer lado")."""
    origins = deals_engine.user_origins(user)
    if not origins or not p["months"]:
        return []
    first, last = p["months"][0], p["months"][-1]
    d_from = max(date.today(), date(int(first[:4]), int(first[5:7]), 1))
    y, m = int(last[:4]), int(last[5:7])
    d_to = date(y, m, calendar.monthrange(y, m)[1])
    lo = p["min_nights"] or 2
    hi = p["max_nights"] or max(lo, 5)
    results = await trip_finder.search(
        origins=origins, country_names=[], date_from=d_from, date_to=d_to,
        min_nights=lo, max_nights=hi, visited_countries=seen_countries,
        trip_type="roundtrip", max_results=300,
    )
    wanted = set(p["months"])
    out = []
    for r in results:
        if (r.get("outbound_date") or "")[:7] not in wanted:
            continue
        out.append({
            "code": r["destination_code"], "city": r["destination_city"],
            "country": r["destination_country"], "price": round(r["price"]),
            "origin": r["origin_code"], "nights": r["nights"],
            "outbound_date": r["outbound_date"], "return_date": r["return_date"],
            "booking_url": r["booking_url"],
            "airline": deals_engine.airline_label(r.get("outbound_airline"), r.get("return_airline")),
        })
    return sorted(out, key=lambda f: f["price"])


def _cheap_flights(db, user) -> list[dict]:
    """Voo de ida e volta mais barato por destino, dos aeroportos do user, nos
    últimos dias de scan. Ordenado do mais barato."""
    origins = deals_engine.user_origins(user)
    if not origins:
        return []
    since = datetime.utcnow() - timedelta(days=PRICE_MAX_AGE_DAYS)
    rows = (
        db.query(models.PriceSnapshot)
        .filter(models.PriceSnapshot.origin.in_(origins),
                models.PriceSnapshot.captured_at >= since)
        .all()
    )
    best: dict[str, models.PriceSnapshot] = {}
    for r in rows:
        if r.outbound_date and r.outbound_date < today():
            continue
        cur = best.get(r.destination)
        if not cur or r.price < cur.price:
            best[r.destination] = r
    return [{
        "code": r.destination, "city": r.dest_city, "country": r.dest_country,
        "price": round(r.price), "origin": r.origin, "nights": r.nights,
        "outbound_date": r.outbound_date, "return_date": r.return_date,
        "booking_url": r.booking_url,
        "airline": deals_engine.airline_label(r.outbound_airline, r.return_airline),
    } for r in sorted(best.values(), key=lambda r: r.price)]


def _prompt(user, visited: list[str], avoid: list[str], flights: list[dict], p: dict) -> str:
    now = datetime.now()
    month = MONTHS_PT[now.month - 1]
    next_month = MONTHS_PT[now.month % 12]
    perfil = []
    if user.age:
        perfil.append(f"{user.age} anos")
    if user.is_student:
        perfil.append("estudante")
    budget = {"low": "budget baixo", "mid": "budget médio", "high": "budget alto"}.get(user.budget_level or "")
    if budget:
        perfil.append(budget)
    voos = "\n".join(f"- {f['code']}: {f['city']}, {f['country']} (desde {f['price']} €)"
                     for f in flights[:40])
    pedir = N_PLACES + 2 if flights else N_PLACES

    if p["months"]:
        quando = f"Quero viajar em {_months_text(p['months'])}"
    else:
        quando = f"Hoje é {now.day} de {month}; pensa em viagens para {month}, {next_month} ou os meses a seguir"
    if p["min_nights"] and p["max_nights"]:
        quando += f", viagens de {p['min_nights']} a {p['max_nights']} noites (o sítio tem de dar para ver bem nesse tempo)"
    return (
        f"Sugere {pedir} sítios para eu visitar. {quando}.\n"
        + (f"Sobre mim: {', '.join(perfil)}.\n" if perfil else "")
        + ("Países onde já fui (NÃO sugiras nada neles): " + ", ".join(visited) + ".\n" if visited else "")
        + ("Não repitas nenhum destes (já sugeridos ou já guardados): " + ", ".join(avoid) + ".\n" if avoid else "")
        + (f"\nDestinos com voo direto barato a partir dos meus aeroportos:\n{voos}\n"
           "TODAS as sugestões têm de ser sítios servidos por um destes aeroportos (a própria "
           "cidade ou uma zona perto dele). Põe sempre o código do aeroporto em \"airport\".\n"
           if flights else "")
        + "\nVaria: mistura cidades, regiões, ilhas e natureza, e coisas conhecidas com "
        "sítios menos óbvios mas que valem mesmo a pena.\n\n"
        "Responde APENAS com JSON válido (sem texto antes ou depois, sem ```):\n"
        "{\n"
        '  "suggestions": [\n'
        "    {\n"
        '      "name": "<nome do sítio em português>",\n'
        '      "kind": "<cidade|região|ilha|natureza>",\n'
        '      "region": "<onde fica, em português (ex: Montenegro, Escócia)>",\n'
        '      "country": "<país em INGLÊS (ex: Montenegro, United Kingdom)>",\n'
        '      "why": "<1 frase curta, no máximo 20 palavras: porque vale a pena ir>",\n'
        '      "best_time": "<melhor altura para ir, curto>",\n'
        '      "days": <quantos dias, int>,\n'
        '      "image_query": "<nome do sítio em INGLÊS para procurar fotos>",\n'
        '      "airport": "<código do aeroporto da lista>",\n'
        '      "attractions": [ { "name": "<atração real>", "description": "<1 frase>", '
        '"image_query": "<nome da atração em INGLÊS>" } ]\n'
        "    }\n"
        "  ]\n"
        "}\n\n"
        "Regras:\n"
        "- Português de Portugal. Frases curtas e diretas, sem travessões (—) nem frases de brochura.\n"
        "- 3 a 5 atrações por sítio, todas reais e dentro desse sítio (servem para as fotos).\n"
        "- Cada sugestão num país diferente.\n"
        "- Só sítios e atrações que existem; não inventes nada.\n"
    )


def _clean(items: list, flights_by_code: dict) -> list[dict]:
    out = []
    for s in items if isinstance(items, list) else []:
        if not isinstance(s, dict) or not s.get("name"):
            continue
        code = (s.get("airport") or "").strip().upper() or None
        attractions = [
            {"name": a["name"], "description": a.get("description") or "",
             "image_query": a.get("image_query") or a["name"]}
            for a in (s.get("attractions") or []) if isinstance(a, dict) and a.get("name")
        ][:5]
        out.append({
            "name": s["name"].strip(),
            "kind": (s.get("kind") or "").strip().lower() or None,
            "region": (s.get("region") or "").strip(),
            "country": (s.get("country") or "").strip(),
            "why": (s.get("why") or "").strip(),
            "best_time": (s.get("best_time") or "").strip(),
            "days": s.get("days") if isinstance(s.get("days"), int) else None,
            "image_query": (s.get("image_query") or s["name"]).strip(),
            "airport": code if code in flights_by_code else None,
            "attractions": attractions,
        })
    return out


async def generate(db, user) -> bool:
    """Gera as sugestões de hoje para o user. True se ficaram gravadas."""
    from routers.ai import _call_ai, _repair_truncated_json  # evita import circular

    day = today()
    if db.query(models.DailySuggestion).filter_by(user_id=user.id, day=day).first():
        return True

    visited = sorted({p.country for p in user.visited_places if p.country}
                     | {c.country for c in user.visited_countries if c.country})
    since = (datetime.now() - timedelta(days=HISTORY_DAYS)).strftime("%Y-%m-%d")
    avoid = []
    for row in (db.query(models.DailySuggestion)
                .filter(models.DailySuggestion.user_id == user.id,
                        models.DailySuggestion.day >= since).all()):
        avoid += [s.get("name", "") for s in json.loads(row.data_json)]
    avoid += [d.name for d in db.query(models.DreamPlace).filter_by(user_id=user.id).all()]
    avoid = sorted({a for a in avoid if a})

    seen_countries = visited_filter.visited_countries(user)
    p = prefs(user)
    # Com meses escolhidos, os preços são dessa altura e dessas noites (pesquisa
    # a sério); sem eles, os do histórico do scan de deals.
    flights = []
    if p["months"]:
        try:
            flights = await _window_flights(user, p, seen_countries)
        except Exception as e:
            logger.warning("sugestões do dia (user %s): pesquisa de voos falhou: %s", user.id, e)
    if not flights:
        flights = [f for f in _cheap_flights(db, user) if country_key(f["country"]) not in seen_countries]
    flights_by_code = {f["code"]: f for f in flights}

    try:
        text = await _call_ai(_prompt(user, visited, avoid, flights, p), timeout=240)
    except Exception as e:
        logger.warning("sugestões do dia (user %s): IA falhou: %s", user.id, e)
        return False
    data = _repair_truncated_json(text or "")
    items = _clean((data or {}).get("suggestions") if isinstance(data, dict) else None, flights_by_code)
    # Nunca sugerir um país onde já se foi, mesmo que a IA se esqueça.
    items = [s for s in items if country_key(s["country"]) not in seen_countries]
    # Com voos conhecidos, só ficam as sugestões com voo (do aeroporto dado ou,
    # se a IA errou o código, de outro aeroporto do mesmo país).
    if flights:
        countries_with_flight = {country_key(f["country"]) for f in flights}
        items = [s for s in items
                 if s["airport"] or country_key(s["country"]) in countries_with_flight]
    # Um sítio por país, para variar.
    seen, varied = set(), []
    for s in items:
        k = country_key(s["country"])
        if k not in seen:
            seen.add(k)
            varied.append(s)
    items = varied[:N_PLACES]
    # O voo fica gravado com a sugestão: é o da altura e das noites pedidas.
    by_country: dict[str, dict] = {}
    for f in flights:
        by_country.setdefault(country_key(f["country"]), f)
    for s in items:
        f = flights_by_code.get(s["airport"] or "")
        s["flight_elsewhere"] = not f and bool(by_country.get(country_key(s["country"])))
        s["flight"] = f or by_country.get(country_key(s["country"]))
    if not items:
        logger.warning("sugestões do dia (user %s): resposta vazia ou inválida", user.id)
        return False

    db.add(models.DailySuggestion(user_id=user.id, day=day,
                                  data_json=json.dumps(items, ensure_ascii=False)))
    db.commit()
    logger.info("sugestões do dia (user %s): %d sítios", user.id, len(items))
    return True


async def generate_locked(session_factory, user_id: int) -> None:
    """Gera numa sessão própria, sem duas gerações em paralelo para o mesmo user."""
    lock = _locks.setdefault(user_id, asyncio.Lock())
    if lock.locked():
        return
    async with lock:
        _running.add(user_id)
        db = session_factory()
        try:
            while True:
                _dirty.discard(user_id)
                user = db.get(models.User, user_id)
                if user and not await generate(db, user):
                    _last_fail[user_id] = time.time()
                if user_id not in _dirty:
                    break
                # as preferências mudaram enquanto gerava: refaz com as novas
                db.query(models.DailySuggestion).filter_by(user_id=user_id, day=today()).delete()
                db.commit()
                db.expire_all()
        except Exception:
            logger.exception("sugestões do dia falharam (user %s)", user_id)
        finally:
            _running.discard(user_id)
            db.close()


def is_generating(user_id: int) -> bool:
    return user_id in _running


def clear_fail(user_id: int) -> None:
    _last_fail.pop(user_id, None)


def mark_dirty(user_id: int) -> None:
    _dirty.add(user_id)


def can_try(user_id: int) -> bool:
    """Depois de uma falha da IA espera meia hora antes de voltar a pedir."""
    return time.time() - _last_fail.get(user_id, 0) > RETRY_AFTER


def with_flights(db, user, items: list[dict]) -> list[dict]:
    """O voo de cada sugestão: o que ficou gravado quando foi gerada (da altura
    e das noites escolhidas) ou, nas antigas, o mais barato do histórico."""
    if items and all("flight" in s for s in items):
        return items
    by_code = {f["code"]: f for f in _cheap_flights(db, user)}
    by_country: dict[str, dict] = {}
    for f in by_code.values():
        by_country.setdefault(country_key(f["country"]), f)
    out = []
    for s in items:
        f = by_code.get(s.get("airport") or "")
        near = False
        if not f:
            f = by_country.get(country_key(s.get("country")))
            near = bool(f)
        out.append({**s, "flight": f, "flight_elsewhere": near})
    return out


def active_user_ids(db) -> list[int]:
    """Quem pediu sugestões nos últimos 7 dias: só para esses se gera de manhã
    sem ninguém pedir (contas paradas não gastam chamadas à IA)."""
    since = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d")
    rows = (db.query(models.DailySuggestion.user_id)
            .filter(models.DailySuggestion.day >= since).distinct().all())
    return [r[0] for r in rows]
