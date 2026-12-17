import json
import re
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List, Optional

from database import get_db
from auth import get_current_user
import models
import schemas

router = APIRouter(prefix="/api/trips", tags=["trips"])

MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
MAX_APPROX_DAYS = 90


def _clean_cities(cities: Optional[List[schemas.TripCity]], destination: str = "", country: str = "") -> list[dict]:
    """Lista de sítios normalizada, sem repetidos e sem entradas vazias.

    Um sítio sem "onde fica" (um país, tipicamente) fica com o próprio nome —
    o resto da app trata `country` como a zona a que o sítio pertence.
    """
    raw = [
        {"city": c.city.strip(), "country": (c.country or "").strip(), "kind": (c.kind or "").strip()}
        for c in (cities or [])
    ]
    if not raw and destination:
        raw = [{"city": destination.strip(), "country": (country or "").strip(), "kind": ""}]

    out: list[dict] = []
    seen = set()
    for c in raw:
        if not c["city"]:
            continue
        if not c["country"]:
            c["country"] = c["city"]
        if not c["kind"]:
            c.pop("kind")
        key = (c["city"].lower(), c["country"].lower())
        if key in seen:
            continue
        seen.add(key)
        out.append(c)
    return out


def _clean_months(months: List[str]) -> list[str]:
    out = sorted({m.strip() for m in months if MONTH_RE.match(m.strip())})
    return out


def _flexible_window(months: list[str], approx_days: int) -> tuple[date, date]:
    """Janela provisória de uma viagem por marcar: começa no 1º dia do mês mais
    cedo (nunca no passado) e dura os dias que o utilizador estimou.

    As datas existem para o resto da app continuar a saber contar dias — o UI
    mostra "≈N dias em Setembro", não estas datas.
    """
    year, month = int(months[0][:4]), int(months[0][5:7])
    start = date(year, month, 1)
    today = date.today()
    if start < today:
        start = today
    return start, start + timedelta(days=max(approx_days, 1) - 1)


def _resolve_dates(mode: str, start_date, end_date, approx_days, months) -> tuple[date, date]:
    if mode == "flexible":
        if not months:
            raise HTTPException(status_code=400, detail="Escolhe pelo menos um mês para a viagem.")
        if not approx_days or approx_days < 1 or approx_days > MAX_APPROX_DAYS:
            raise HTTPException(
                status_code=400,
                detail=f"Indica quantos dias (entre 1 e {MAX_APPROX_DAYS}).",
            )
        return _flexible_window(months, approx_days)

    if not start_date or not end_date:
        raise HTTPException(status_code=400, detail="Preenche a data de início e de fim.")
    if end_date < start_date:
        raise HTTPException(status_code=400, detail="A data de fim é anterior à de início.")
    return start_date, end_date


@router.get("", response_model=List[schemas.TripResponse])
def get_trips(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.Trip)
        .filter(models.Trip.user_id == current_user.id)
        .order_by(models.Trip.start_date.desc())
        .all()
    )


@router.post("", response_model=schemas.TripResponse, status_code=201)
def create_trip(
    data: schemas.TripCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    cities = _clean_cities(data.cities, data.destination or "", data.country or "")
    if not cities:
        raise HTTPException(status_code=400, detail="Adiciona pelo menos uma cidade (com país).")

    mode = "flexible" if data.date_mode == "flexible" else "exact"
    months = _clean_months(data.months)
    start, end = _resolve_dates(mode, data.start_date, data.end_date, data.approx_days, months)

    trip = models.Trip(
        user_id=current_user.id,
        destination=cities[0]["city"],
        country=cities[0]["country"],
        cities_json=json.dumps(cities, ensure_ascii=False),
        date_mode=mode,
        approx_days=data.approx_days if mode == "flexible" else None,
        months_json=json.dumps(months, ensure_ascii=False) if mode == "flexible" else None,
        start_date=start,
        end_date=end,
        start_time=data.start_time or None,
        end_time=data.end_time or None,
        travelers=data.travelers or 1,
        notes=data.notes,
    )
    db.add(trip)
    db.commit()
    db.refresh(trip)
    return trip


@router.get("/{trip_id}", response_model=schemas.TripResponse)
def get_trip(
    trip_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    return trip


@router.put("/{trip_id}", response_model=schemas.TripResponse)
def update_trip(
    trip_id: int,
    data: schemas.TripUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")

    sent = data.model_dump(exclude_unset=True)

    if "cities" in sent or "destination" in sent:
        cities = _clean_cities(
            data.cities,
            data.destination if data.destination is not None else trip.destination,
            data.country if data.country is not None else trip.country,
        )
        if not cities:
            raise HTTPException(status_code=400, detail="Adiciona pelo menos uma cidade (com país).")
        trip.cities_json = json.dumps(cities, ensure_ascii=False)
        trip.destination = cities[0]["city"]
        trip.country = cities[0]["country"]

    mode = data.date_mode if data.date_mode in ("exact", "flexible") else (trip.date_mode or "exact")
    months = _clean_months(data.months) if data.months is not None else trip.months
    approx_days = data.approx_days if "approx_days" in sent else trip.approx_days
    touches_dates = bool(
        {"date_mode", "start_date", "end_date", "approx_days", "months"} & sent.keys()
    )

    if touches_dates or mode != trip.date_mode:
        start, end = _resolve_dates(
            mode,
            data.start_date if "start_date" in sent else trip.start_date,
            data.end_date if "end_date" in sent else trip.end_date,
            approx_days,
            months,
        )
        trip.date_mode = mode
        trip.start_date = start
        trip.end_date = end
        trip.approx_days = approx_days if mode == "flexible" else None
        trip.months_json = json.dumps(months, ensure_ascii=False) if mode == "flexible" else None

    for field in ("start_time", "end_time", "travelers", "notes"):
        if field in sent:
            setattr(trip, field, sent[field])

    db.commit()
    db.refresh(trip)
    return trip


@router.delete("/{trip_id}")
def delete_trip(
    trip_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")

    db.delete(trip)
    db.commit()
    return {"ok": True}


@router.post("/{trip_id}/expenses", response_model=schemas.TripExpenseResponse, status_code=201)
def add_expense(
    trip_id: int,
    data: schemas.TripExpenseCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")

    expense = models.TripExpense(trip_id=trip_id, **data.model_dump())
    db.add(expense)
    db.commit()
    db.refresh(expense)
    return expense


@router.put("/{trip_id}/expenses/{expense_id}", response_model=schemas.TripExpenseResponse)
def update_expense(
    trip_id: int,
    expense_id: int,
    data: schemas.TripExpenseUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")

    expense = (
        db.query(models.TripExpense)
        .filter(models.TripExpense.id == expense_id, models.TripExpense.trip_id == trip_id)
        .first()
    )
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(expense, field, value)

    db.commit()
    db.refresh(expense)
    return expense


@router.delete("/{trip_id}/expenses/{expense_id}")
def delete_expense(
    trip_id: int,
    expense_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    trip = (
        db.query(models.Trip)
        .filter(models.Trip.id == trip_id, models.Trip.user_id == current_user.id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")

    expense = (
        db.query(models.TripExpense)
        .filter(models.TripExpense.id == expense_id, models.TripExpense.trip_id == trip_id)
        .first()
    )
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    db.delete(expense)
    db.commit()
    return {"ok": True}
