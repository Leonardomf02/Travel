"""Pesquisas seguidas: o user guarda uma pesquisa de voos e a app repete-a 1x/dia.

Cada corrida guarda os resultados, o melhor preço e um ponto no histórico. Quando
o melhor preço bate o mínimo de sempre, a pesquisa fica marcada como "por ver"
(badge nos Deals) e vai por email, se o user tiver os emails ligados.
"""

import json
import logging
from datetime import date, datetime

import email_sender
import models
import schemas
from routers.flights import run_search

logger = logging.getLogger(__name__)

STALE_HOURS = 20       # idade a partir da qual a pesquisa volta a correr
MAX_RESULTS = 100
MAX_HISTORY = 365


def params_of(ws: models.WatchedSearch) -> schemas.FlightSearchRequest:
    return schemas.FlightSearchRequest(**json.loads(ws.params_json))


def is_expired(ws: models.WatchedSearch, today: date | None = None) -> bool:
    """A janela de datas já passou toda."""
    return params_of(ws).date_to < (today or date.today())


def future_results(ws: models.WatchedSearch, today: date | None = None) -> list[dict]:
    """Resultados guardados cuja ida ainda não passou."""
    day = (today or date.today()).isoformat()
    rows = json.loads(ws.results_json) if ws.results_json else []
    return [r for r in rows if (r.get("outbound_date") or "") >= day]


def needs_run(ws: models.WatchedSearch) -> bool:
    if is_expired(ws):
        return False
    if not ws.last_run_at:
        return True
    return (datetime.utcnow() - ws.last_run_at).total_seconds() / 3600 > STALE_HOURS


async def run(db, ws: models.WatchedSearch, notify: bool = True) -> None:
    """Corre a pesquisa, guarda o resultado e avisa se houver novo mínimo."""
    today = date.today()
    params = params_of(ws)
    if params.date_to < today:
        return
    # Em modo meses a janela começa no dia da pesquisa; o que já passou cai fora.
    if params.date_from < today:
        params.date_from = today

    user = db.get(models.User, ws.user_id)
    try:
        results = await run_search(params, user)
    except Exception as e:
        logger.warning("pesquisa seguida %s falhou: %s", ws.id, e)
        ws.last_error = str(e)[:300]
        ws.last_run_at = datetime.utcnow()
        db.commit()
        return

    results = sorted(results, key=lambda r: r["price"])[:MAX_RESULTS]
    best = results[0]["price"] if results else None
    previous_low = ws.lowest_price

    if ws.last_run_at is not None:
        ws.prev_best_price = ws.best_price
    ws.best_price = best
    ws.results_json = json.dumps(results)
    ws.last_run_at = datetime.utcnow()
    ws.last_error = None

    if best is not None:
        history = json.loads(ws.history_json) if ws.history_json else []
        history = [h for h in history if h[0] != today.isoformat()]
        history.append([today.isoformat(), best])
        ws.history_json = json.dumps(history[-MAX_HISTORY:])
        ws.lowest_price = best if previous_low is None else min(previous_low, best)

    new_low = best is not None and previous_low is not None and best < previous_low - 0.01
    if new_low:
        ws.seen = False
    db.commit()

    if new_low and notify and user.alert_email_enabled and user.email:
        r = results[0]
        await email_sender.send_deal_email(user.email, [{
            "origin": r["origin_code"],
            "destination": r["destination_code"],
            "dest_city": r["destination_city"],
            "dest_country": f"{r['destination_country']} · pesquisa \"{ws.label}\"",
            "nights": r["nights"] or None,
            "price": r["price"],
            "discount_pct": round((previous_low - best) / previous_low * 100),
            "outbound_date": r["outbound_date"],
            "return_date": r["return_date"],
            "airline": r["outbound_airline"],
            "booking_url": r["booking_url"],
        }])


async def run_stale(db) -> int:
    """Corre todas as pesquisas seguidas com mais de STALE_HOURS. Devolve quantas."""
    pending = [ws for ws in db.query(models.WatchedSearch).all() if needs_run(ws)]
    for ws in pending:
        await run(db, ws)
    if pending:
        logger.info("pesquisas seguidas: %d atualizadas", len(pending))
    return len(pending)
