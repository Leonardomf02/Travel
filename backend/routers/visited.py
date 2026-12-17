from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List

from database import get_db
from auth import get_current_user
import models
import schemas

router = APIRouter(prefix="/api/visited", tags=["visited"])


def sync_visited_from_trips(user_id: int, db: Session) -> None:
    """Materializa um lugar visitado para cada viagem já concluída (data de fim
    no passado) que ainda não tenha um registo associado. Idempotente.

    Viagens por marcar (date_mode="flexible") ficam de fora: as datas delas são
    uma estimativa, e uma ideia que passou do prazo não é um sítio visitado."""
    today = date.today()
    finished_trips = (
        db.query(models.Trip)
        .filter(
            models.Trip.user_id == user_id,
            models.Trip.end_date < today,
            (models.Trip.date_mode.is_(None)) | (models.Trip.date_mode != "flexible"),
        )
        .all()
    )

    existing_trip_ids = {
        row[0]
        for row in db.query(models.VisitedPlace.trip_id)
        .filter(
            models.VisitedPlace.user_id == user_id,
            models.VisitedPlace.trip_id.isnot(None),
        )
        .all()
    }

    created = False
    for trip in finished_trips:
        if trip.id in existing_trip_ids:
            continue
        place = models.VisitedPlace(
            user_id=user_id,
            trip_id=trip.id,
            city=trip.destination,
            country=trip.country,
            visit_date=trip.end_date,
            notes=trip.notes,
            # rating_overall da viagem é 1–5; aqui a escala é 0–10
            rating=trip.rating_overall * 2 if trip.rating_overall else None,
            rating_food=trip.rating_food * 2 if trip.rating_food else None,
            rating_sights=trip.rating_sights * 2 if trip.rating_sights else None,
            rating_girls=trip.rating_girls * 2 if trip.rating_girls else None,
        )
        db.add(place)
        created = True

    if created:
        db.commit()


@router.get("", response_model=List[schemas.VisitedPlaceResponse])
def get_visited_places(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sync_visited_from_trips(current_user.id, db)
    return (
        db.query(models.VisitedPlace)
        .filter(models.VisitedPlace.user_id == current_user.id)
        .order_by(models.VisitedPlace.visit_date.desc())
        .all()
    )


@router.get("/countries", response_model=List[schemas.VisitedCountryResponse])
def get_visited_countries(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.VisitedCountry)
        .filter(models.VisitedCountry.user_id == current_user.id)
        .all()
    )


@router.put("/countries/{country}", response_model=schemas.VisitedCountryResponse)
def upsert_visited_country(
    country: str,
    data: schemas.VisitedCountryUpsert,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Nota geral + notas de um país. Cria o registo se ainda não existir."""
    record = (
        db.query(models.VisitedCountry)
        .filter(
            models.VisitedCountry.user_id == current_user.id,
            models.VisitedCountry.country == country,
        )
        .first()
    )
    if not record:
        record = models.VisitedCountry(user_id=current_user.id, country=country)
        db.add(record)

    record.rating = data.rating
    record.notes = data.notes
    db.commit()
    db.refresh(record)
    return record


@router.delete("/countries/{country}")
def delete_visited_country(
    country: str,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Deixa de marcar um país como visitado. As cidades desse país, se as
    houver, continuam lá (e o país volta a aparecer por causa delas)."""
    db.query(models.VisitedCountry).filter(
        models.VisitedCountry.user_id == current_user.id,
        models.VisitedCountry.country == country,
    ).delete()
    db.commit()
    return {"ok": True}


@router.post("", response_model=schemas.VisitedPlaceResponse, status_code=201)
def create_visited_place(
    data: schemas.VisitedPlaceCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    place = models.VisitedPlace(user_id=current_user.id, **data.model_dump())
    db.add(place)
    db.commit()
    db.refresh(place)
    return place


@router.put("/{place_id}", response_model=schemas.VisitedPlaceResponse)
def update_visited_place(
    place_id: int,
    data: schemas.VisitedPlaceUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    place = (
        db.query(models.VisitedPlace)
        .filter(
            models.VisitedPlace.id == place_id,
            models.VisitedPlace.user_id == current_user.id,
        )
        .first()
    )
    if not place:
        raise HTTPException(status_code=404, detail="Place not found")

    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(place, field, value)  # `spots` passa pelo setter do modelo (JSON)

    db.commit()
    db.refresh(place)
    return place


@router.delete("/{place_id}")
def delete_visited_place(
    place_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    place = (
        db.query(models.VisitedPlace)
        .filter(
            models.VisitedPlace.id == place_id,
            models.VisitedPlace.user_id == current_user.id,
        )
        .first()
    )
    if not place:
        raise HTTPException(status_code=404, detail="Place not found")

    country = place.country
    db.delete(place)
    db.flush()

    # Se foi a última cidade deste país, remove também a nota do país.
    remaining = (
        db.query(models.VisitedPlace)
        .filter(
            models.VisitedPlace.user_id == current_user.id,
            models.VisitedPlace.country == country,
        )
        .count()
    )
    if remaining == 0:
        db.query(models.VisitedCountry).filter(
            models.VisitedCountry.user_id == current_user.id,
            models.VisitedCountry.country == country,
        ).delete()

    db.commit()
    return {"ok": True}


@router.post("/{place_id}/expenses", response_model=schemas.VisitedPlaceExpenseResponse, status_code=201)
def add_expense(
    place_id: int,
    data: schemas.VisitedPlaceExpenseCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    place = (
        db.query(models.VisitedPlace)
        .filter(
            models.VisitedPlace.id == place_id,
            models.VisitedPlace.user_id == current_user.id,
        )
        .first()
    )
    if not place:
        raise HTTPException(status_code=404, detail="Place not found")

    expense = models.VisitedPlaceExpense(visited_place_id=place_id, **data.model_dump())
    db.add(expense)
    db.commit()
    db.refresh(expense)
    return expense


@router.delete("/{place_id}/expenses/{expense_id}")
def delete_expense(
    place_id: int,
    expense_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    place = (
        db.query(models.VisitedPlace)
        .filter(
            models.VisitedPlace.id == place_id,
            models.VisitedPlace.user_id == current_user.id,
        )
        .first()
    )
    if not place:
        raise HTTPException(status_code=404, detail="Place not found")

    expense = (
        db.query(models.VisitedPlaceExpense)
        .filter(
            models.VisitedPlaceExpense.id == expense_id,
            models.VisitedPlaceExpense.visited_place_id == place_id,
        )
        .first()
    )
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    db.delete(expense)
    db.commit()
    return {"ok": True}
