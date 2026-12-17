from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List

from database import get_db
from auth import get_current_user
import models
import schemas

router = APIRouter(prefix="/api/saved-flights", tags=["saved-flights"])


@router.get("", response_model=List[schemas.SavedFlightResponse])
def list_saved(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.SavedFlight)
        .filter(models.SavedFlight.user_id == current_user.id)
        .order_by(models.SavedFlight.created_at.desc())
        .all()
    )


@router.post("", response_model=schemas.SavedFlightResponse, status_code=201)
def save_flight(
    data: schemas.SavedFlightCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Já guardado (mesmo fingerprint) → devolve o existente, é idempotente.
    existing = (
        db.query(models.SavedFlight)
        .filter(
            models.SavedFlight.user_id == current_user.id,
            models.SavedFlight.fingerprint == data.fingerprint,
        )
        .first()
    )
    if existing:
        return existing

    flight = models.SavedFlight(user_id=current_user.id, **data.model_dump())
    db.add(flight)
    db.commit()
    db.refresh(flight)
    return flight


@router.delete("/{flight_id}")
def delete_saved(
    flight_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    flight = (
        db.query(models.SavedFlight)
        .filter(
            models.SavedFlight.id == flight_id,
            models.SavedFlight.user_id == current_user.id,
        )
        .first()
    )
    if not flight:
        raise HTTPException(status_code=404, detail="Saved flight not found")

    db.delete(flight)
    db.commit()
    return {"ok": True}
