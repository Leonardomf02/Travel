"""Motor de deals: scan de preços por rota + deteção de bons negócios.

Fluxo:
  1. scan: corre o motor de voos para os aeroportos-base e grava um PriceSnapshot
     (par ida+volta mais barato) por rota.
  2. deteção: por user, compara o preço de hoje de cada rota com a MEDIANA do seu
     histórico. É deal se cair >= threshold% abaixo (e poupar >= MIN_ABS_SAVING),
     excluindo países já visitados, com dedupe de DEDUPE_DAYS dias.

Tudo async (chamado pelo scheduler, pelo catch-up de arranque e pelo endpoint).
A baseline usa só snapshots ANTERIORES ao início deste scan, para não se contaminar
com o preço de hoje.
"""

import json
import logging
import statistics
from datetime import date, datetime, timedelta

import models
import trip_finder
import email_sender
import visited_filter
from place_names import country_key

logger = logging.getLogger(__name__)

# Parâmetros da deteção (afináveis)
BASELINE_DAYS = 90        # janela de histórico para a mediana
MIN_SAMPLES = 5           # nº mínimo de snapshots p/ ter baseline
MIN_DISTINCT_DAYS = 5     # ... espalhados por dias distintos
MIN_ABS_SAVING = 8.0      # poupança mínima absoluta (€) p/ não alertar ruído
DEDUPE_DAYS = 7           # não repetir alerta da mesma rota dentro deste prazo


def airline_label(outbound: str | None, ret: str | None) -> str:
    """Companhia(s) da viagem: uma só, ou 'X + Y' se ida e volta diferirem."""
    out = (outbound or "").strip()
    rin = (ret or "").strip()
    parts = [p for p in (out, rin) if p]
    if not parts:
        return ""
    if not rin or out == rin:
        return out or rin
    return f"{out} + {rin}"


def user_origins(user: models.User) -> list[str]:
    try:
        v = json.loads(user.home_airports) if user.home_airports else []
        return [c.upper() for c in v if isinstance(c, str)]
    except Exception:
        return []


def latest_snapshot_age_hours(db) -> float | None:
    """Idade (h) do snapshot mais recente, ou None se não houver nenhum."""
    row = (
        db.query(models.PriceSnapshot.captured_at)
        .order_by(models.PriceSnapshot.captured_at.desc())
        .first()
    )
    if not row or not row[0]:
        return None
    return (datetime.utcnow() - row[0]).total_seconds() / 3600


async def _run_scan(db, origins, min_nights, max_nights, horizon_days, scan_start):
    """Corre o motor de voos, grava snapshots e devolve {(origin,dest): result}."""
    if not origins:
        return {}
    date_from = date.today()
    date_to = date_from + timedelta(days=max(1, horizon_days))
    try:
        results = await trip_finder.scan_roundtrips(
            origins=origins,
            date_from=date_from,
            date_to=date_to,
            min_nights=min_nights,
            max_nights=max_nights,
        )
    except Exception as e:
        logger.warning("scan_roundtrips falhou: %s", e)
        return {}

    by_route: dict[tuple[str, str], dict] = {}
    for r in results:
        key = (r["origin_code"], r["destination_code"])
        # cheapest por rota (defensivo; normalmente já é único)
        if key not in by_route or r["price"] < by_route[key]["price"]:
            by_route[key] = r
        db.add(models.PriceSnapshot(
            origin=r["origin_code"],
            destination=r["destination_code"],
            dest_city=r["destination_city"],
            dest_country=r["destination_country"],
            nights=r["nights"],
            price=r["price"],
            outbound_date=r["outbound_date"],
            return_date=r["return_date"],
            outbound_airline=r.get("outbound_airline"),
            return_airline=r.get("return_airline"),
            booking_url=r.get("booking_url"),
            captured_at=scan_start,
        ))
    db.commit()
    logger.info("scan: %d origens → %d rotas gravadas", len(origins), len(by_route))
    return by_route


def _baseline(db, origin, dest, scan_start) -> float | None:
    """Mediana dos snapshots anteriores a scan_start, dentro de BASELINE_DAYS."""
    since = scan_start - timedelta(days=BASELINE_DAYS)
    rows = (
        db.query(models.PriceSnapshot.price, models.PriceSnapshot.captured_at)
        .filter(
            models.PriceSnapshot.origin == origin,
            models.PriceSnapshot.destination == dest,
            models.PriceSnapshot.captured_at >= since,
            models.PriceSnapshot.captured_at < scan_start,
        )
        .all()
    )
    if len(rows) < MIN_SAMPLES:
        return None
    if len({r[1].date() for r in rows if r[1]}) < MIN_DISTINCT_DAYS:
        return None
    return statistics.median([r[0] for r in rows])


def _detect(db, user, by_route, scan_start) -> list[dict]:
    """Cria DealAlerts para as rotas do user que estão abaixo do habitual.

    Devolve a lista de deals (dicts) para o email.
    """
    origins = set(user_origins(user))
    if not origins:
        return []
    threshold = (user.alert_threshold_pct or 35) / 100
    min_n = user.alert_min_nights or 2
    max_n = user.alert_max_nights or 5
    visited = visited_filter.visited_countries(user)

    deals: list[dict] = []
    for (origin, dest), r in by_route.items():
        if origin not in origins:
            continue
        nights = r.get("nights") or 0
        if nights and (nights < min_n or nights > max_n):
            continue
        if country_key(r.get("destination_country")) in visited:
            continue

        median = _baseline(db, origin, dest, scan_start)
        if median is None:
            continue  # cold start: ainda sem baseline para esta rota
        price = r["price"]
        if (median - price) < MIN_ABS_SAVING:
            continue
        discount = (median - price) / median
        if discount < threshold:
            continue

        # dedupe: já houve alerta recente e o preço não baixou mais?
        recent = (
            db.query(models.DealAlert)
            .filter(
                models.DealAlert.user_id == user.id,
                models.DealAlert.origin == origin,
                models.DealAlert.destination == dest,
                models.DealAlert.created_at >= scan_start - timedelta(days=DEDUPE_DAYS),
            )
            .order_by(models.DealAlert.created_at.desc())
            .first()
        )
        if recent and price >= recent.price:
            continue

        alert = models.DealAlert(
            user_id=user.id,
            origin=origin,
            destination=dest,
            dest_city=r["destination_city"],
            dest_country=r["destination_country"],
            nights=r["nights"],
            price=price,
            baseline_median=round(median, 2),
            discount_pct=round(discount * 100),
            outbound_date=r["outbound_date"],
            return_date=r["return_date"],
            outbound_airline=r.get("outbound_airline"),
            return_airline=r.get("return_airline"),
            outbound_departure_time=r.get("outbound_departure_time"),
            outbound_arrival_time=r.get("outbound_arrival_time"),
            return_departure_time=r.get("return_departure_time"),
            return_arrival_time=r.get("return_arrival_time"),
            booking_url=r["booking_url"],
            outbound_booking_url=r.get("outbound_booking_url"),
            return_booking_url=r.get("return_booking_url"),
            mixed_airlines=bool(r.get("mixed_airlines")),
        )
        db.add(alert)
        deals.append({
            "origin": origin,
            "destination": dest,
            "dest_city": r["destination_city"],
            "dest_country": r["destination_country"],
            "nights": r["nights"],
            "price": price,
            "discount_pct": round(discount * 100),
            "outbound_date": r["outbound_date"],
            "return_date": r["return_date"],
            "airline": airline_label(r.get("outbound_airline"), r.get("return_airline")),
            "booking_url": r["booking_url"],
            "_alert": alert,
        })
    db.commit()
    return deals


async def _notify(db, user, deals: list[dict]) -> None:
    """Envia email (se ativo) e marca os alertas como notificados."""
    if not deals:
        return
    if user.alert_email_enabled and user.email:
        ok = await email_sender.send_deal_email(user.email, deals)
        if ok:
            for d in deals:
                d["_alert"].notified = True
            db.commit()


async def scan_for_user(db, user) -> list[dict]:
    """Scan on-demand para um único user (endpoint POST /scan)."""
    scan_start = datetime.utcnow()
    origins = user_origins(user)
    by_route = await _run_scan(
        db, origins, user.alert_min_nights or 2, user.alert_max_nights or 5,
        user.alert_horizon_days or 60, scan_start,
    )
    deals = _detect(db, user, by_route, scan_start)
    await _notify(db, user, deals)
    return deals


async def scan_all_users(db) -> int:
    """Scan agendado: união das origens de todos os users com alertas ativos.

    Devolve o nº total de deals criados (somado entre users).
    """
    users = (
        db.query(models.User).filter(models.User.alert_enabled == True).all()  # noqa: E712
    )
    targets = [u for u in users if user_origins(u)]
    if not targets:
        logger.info("scan agendado: nenhum user com alertas + aeroportos")
        return 0

    scan_start = datetime.utcnow()
    origins = sorted({o for u in targets for o in user_origins(u)})
    min_n = min(u.alert_min_nights or 2 for u in targets)
    max_n = max(u.alert_max_nights or 5 for u in targets)
    horizon = max(u.alert_horizon_days or 60 for u in targets)

    by_route = await _run_scan(db, origins, min_n, max_n, horizon, scan_start)

    total = 0
    for user in targets:
        deals = _detect(db, user, by_route, scan_start)
        await _notify(db, user, deals)
        total += len(deals)
    logger.info("scan agendado: %d deals em %d users", total, len(targets))
    return total
