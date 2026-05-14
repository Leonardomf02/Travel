from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List

from database import get_db
from auth import get_current_user
import models
import schemas

router = APIRouter(prefix="/api/visited", tags=["visited"])


@router.get("", response_model=List[schemas.VisitedPlaceResponse])
def get_visited_places(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.VisitedPlace)
        .filter(models.VisitedPlace.user_id == current_user.id)
        .order_by(models.VisitedPlace.visit_date.desc())
        .all()
    )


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
        setattr(place, field, value)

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

    db.delete(place)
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
