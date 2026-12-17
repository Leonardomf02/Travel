import unicodedata

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List

from database import get_db
from auth import get_current_user
import models
import schemas

router = APIRouter(prefix="/api/dreams", tags=["dreams"])


def dedupe_key(name: str, region: str | None) -> str:
    """Identidade estável de um sonho: nome + zona, sem acentos nem maiúsculas.
    Serve para o botão fazer toggle e para não guardar o mesmo sítio duas vezes."""
    def norm(v: str) -> str:
        v = unicodedata.normalize("NFKD", (v or "").strip().lower())
        return "".join(c for c in v if not unicodedata.combining(c))

    return f"{norm(name)}|{norm(region)}"


@router.get("", response_model=List[schemas.DreamPlaceResponse])
def list_dreams(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.DreamPlace)
        .filter(models.DreamPlace.user_id == current_user.id)
        .order_by(
            models.DreamPlace.priority.desc(),
            models.DreamPlace.created_at.desc(),
        )
        .all()
    )


@router.post("", response_model=schemas.DreamPlaceResponse, status_code=201)
def add_dream(
    data: schemas.DreamPlaceCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    name = (data.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Falta o nome do sítio")

    key = dedupe_key(name, data.region)
    existing = (
        db.query(models.DreamPlace)
        .filter(
            models.DreamPlace.user_id == current_user.id,
            models.DreamPlace.dedupe_key == key,
        )
        .first()
    )
    if existing:
        return existing

    dream = models.DreamPlace(
        user_id=current_user.id,
        dedupe_key=key,
        name=name,
        region=(data.region or "").strip() or None,
        kind=(data.kind or "").strip() or None,
        notes=(data.notes or "").strip() or None,
        priority=max(1, min(3, data.priority or 2)),
        image_query=(data.image_query or "").strip() or None,
    )
    db.add(dream)
    db.commit()
    db.refresh(dream)
    return dream


@router.put("/{dream_id}", response_model=schemas.DreamPlaceResponse)
def update_dream(
    dream_id: int,
    data: schemas.DreamPlaceUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    dream = _get_owned(dream_id, current_user, db)

    fields = data.model_dump(exclude_unset=True)
    if "priority" in fields and fields["priority"] is not None:
        fields["priority"] = max(1, min(3, fields["priority"]))
    for field, value in fields.items():
        setattr(dream, field, value)

    if "region" in fields:
        dream.dedupe_key = dedupe_key(dream.name, dream.region)

    db.commit()
    db.refresh(dream)
    return dream


@router.delete("/{dream_id}")
def delete_dream(
    dream_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.delete(_get_owned(dream_id, current_user, db))
    db.commit()
    return {"ok": True}


def _get_owned(dream_id: int, user: models.User, db: Session) -> models.DreamPlace:
    dream = (
        db.query(models.DreamPlace)
        .filter(
            models.DreamPlace.id == dream_id,
            models.DreamPlace.user_id == user.id,
        )
        .first()
    )
    if not dream:
        raise HTTPException(status_code=404, detail="Sonho não encontrado")
    return dream
