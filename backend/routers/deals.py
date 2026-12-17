import json
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from auth import get_current_user
import models
import schemas
import deals_engine
import visited_filter
from place_names import city_key, country_key

router = APIRouter(prefix="/api/deals", tags=["deals"])

_BASELINE_DAYS = deals_engine.BASELINE_DAYS


# --- Settings (aeroportos-base + preferências de alerta) ---

@router.get("/settings", response_model=schemas.DealSettings)
def get_settings(current_user: models.User = Depends(get_current_user)):
    return schemas.DealSettings(
        home_airports=deals_engine.user_origins(current_user),
        alert_enabled=bool(current_user.alert_enabled),
        alert_min_nights=current_user.alert_min_nights or 2,
        alert_max_nights=current_user.alert_max_nights or 5,
        alert_horizon_days=current_user.alert_horizon_days or 60,
        alert_threshold_pct=current_user.alert_threshold_pct or 35,
        alert_email_enabled=current_user.alert_email_enabled is not False,
    )


@router.put("/settings", response_model=schemas.DealSettings)
def update_settings(
    data: schemas.DealSettingsUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if data.home_airports is not None:
        codes = [c.strip().upper() for c in data.home_airports if c.strip()]
        current_user.home_airports = json.dumps(sorted(set(codes)))
    if data.alert_enabled is not None:
        current_user.alert_enabled = data.alert_enabled
    if data.alert_email_enabled is not None:
        current_user.alert_email_enabled = data.alert_email_enabled
    if data.alert_min_nights is not None:
        current_user.alert_min_nights = max(1, min(30, data.alert_min_nights))
    if data.alert_max_nights is not None:
        current_user.alert_max_nights = max(
            current_user.alert_min_nights or 1, min(30, data.alert_max_nights)
        )
    if data.alert_horizon_days is not None:
        current_user.alert_horizon_days = max(7, min(180, data.alert_horizon_days))
    if data.alert_threshold_pct is not None:
        current_user.alert_threshold_pct = max(5, min(90, data.alert_threshold_pct))

    db.commit()
    db.refresh(current_user)
    return get_settings(current_user)


# --- Feed de deals ---

@router.get("", response_model=schemas.DealFeed)
def get_feed(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Um deal cuja ida já passou não se pode reservar — sai do feed.
    today = date.today().isoformat()
    alerts = (
        db.query(models.DealAlert)
        .filter(
            models.DealAlert.user_id == current_user.id,
            (models.DealAlert.outbound_date == None) | (models.DealAlert.outbound_date >= today),  # noqa: E711
        )
        .order_by(models.DealAlert.created_at.desc())
        .limit(100)
        .all()
    )
    watched_unseen = (
        db.query(models.WatchedSearch)
        .filter(models.WatchedSearch.user_id == current_user.id,
                models.WatchedSearch.seen == False)  # noqa: E712
        .count()
    )
    unseen = sum(1 for a in alerts if not a.seen) + watched_unseen
    return schemas.DealFeed(alerts=alerts, unseen=unseen)


@router.post("/seen")
def mark_seen(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.query(models.DealAlert).filter(
        models.DealAlert.user_id == current_user.id,
        models.DealAlert.seen == False,  # noqa: E712
    ).update({"seen": True})
    db.query(models.WatchedSearch).filter(
        models.WatchedSearch.user_id == current_user.id,
        models.WatchedSearch.seen == False,  # noqa: E712
    ).update({"seen": True})
    db.commit()
    return {"ok": True}


# --- Scan on-demand ("Procurar agora") ---

@router.post("/scan")
async def run_scan(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not deals_engine.user_origins(current_user):
        return {"found": 0, "alerts": [], "detail": "Sem aeroportos-base definidos."}
    deals = await deals_engine.scan_for_user(db, current_user)
    alerts = [schemas.DealAlertResponse.model_validate(d["_alert"]) for d in deals]
    return {"found": len(alerts), "alerts": alerts}


# --- Tabela de preços por destino (min/avg/max/atual) ---

@router.get("/prices", response_model=list[schemas.DealPriceRow])
def get_prices(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    origins = deals_engine.user_origins(current_user)
    if not origins:
        return []
    since = datetime.utcnow() - timedelta(days=_BASELINE_DAYS)
    snaps = (
        db.query(models.PriceSnapshot)
        .filter(
            models.PriceSnapshot.origin.in_(origins),
            models.PriceSnapshot.captured_at >= since,
        )
        .order_by(models.PriceSnapshot.captured_at.asc())
        .all()
    )
    # Mesmo critério de correspondência da pesquisa (nome de país/cidade em minúsculas)
    visited_countries = visited_filter.visited_countries(current_user)
    visited_cities = visited_filter.visited_cities(current_user)

    groups: dict[tuple[str, str], list] = {}
    for s in snaps:
        groups.setdefault((s.origin, s.destination), []).append(s)

    rows = []
    for (origin, dest), items in groups.items():
        prices = [i.price for i in items]
        latest = items[-1]  # ordenado asc → último é o mais recente
        v_country = country_key(latest.dest_country) in visited_countries
        v_city = city_key(latest.dest_city) in visited_cities
        rows.append(schemas.DealPriceRow(
            origin=origin,
            destination=dest,
            dest_city=latest.dest_city,
            dest_country=latest.dest_country,
            min_price=round(min(prices), 2),
            avg_price=round(sum(prices) / len(prices), 2),
            max_price=round(max(prices), 2),
            current_price=round(latest.price, 2),
            airline=deals_engine.airline_label(latest.outbound_airline, latest.return_airline),
            samples=len(prices),
            last_captured=latest.captured_at,
            visited=v_country,
            visited_country=v_country,
            visited_city=v_city,
        ))
    rows.sort(key=lambda r: r.current_price)
    return rows
