import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from auth import get_current_user
import models
import schemas
import watched_searches

router = APIRouter(prefix="/api/watched", tags=["watched"])


def _response(ws: models.WatchedSearch) -> schemas.WatchedSearchResponse:
    return schemas.WatchedSearchResponse(
        id=ws.id,
        label=ws.label,
        form=json.loads(ws.form_json),
        trip_type=watched_searches.params_of(ws).trip_type,
        best_price=ws.best_price,
        prev_best_price=ws.prev_best_price,
        lowest_price=ws.lowest_price,
        results=watched_searches.future_results(ws),
        history=json.loads(ws.history_json) if ws.history_json else [],
        seen=ws.seen is not False,
        expired=watched_searches.is_expired(ws),
        last_run_at=ws.last_run_at,
        last_error=ws.last_error,
        created_at=ws.created_at,
    )


def _get_own(db: Session, user: models.User, ws_id: int) -> models.WatchedSearch:
    ws = db.get(models.WatchedSearch, ws_id)
    if not ws or ws.user_id != user.id:
        raise HTTPException(status_code=404, detail="Pesquisa não encontrada")
    return ws


@router.get("", response_model=list[schemas.WatchedSearchResponse])
def list_watched(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(models.WatchedSearch)
        .filter(models.WatchedSearch.user_id == current_user.id)
        .order_by(models.WatchedSearch.created_at.desc())
        .all()
    )
    return [_response(ws) for ws in rows]


@router.post("", response_model=schemas.WatchedSearchResponse)
async def create_watched(
    data: schemas.WatchedSearchCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    form_json = json.dumps(data.form, sort_keys=True)
    existing = (
        db.query(models.WatchedSearch)
        .filter(models.WatchedSearch.user_id == current_user.id,
                models.WatchedSearch.form_json == form_json)
        .first()
    )
    if existing:
        return _response(existing)

    ws = models.WatchedSearch(
        user_id=current_user.id,
        label=data.label.strip()[:200] or "Pesquisa",
        params_json=data.params.model_dump_json(),
        form_json=form_json,
    )
    db.add(ws)
    db.commit()
    db.refresh(ws)
    # Primeira corrida já, para a pesquisa aparecer nos Deals com preços.
    await watched_searches.run(db, ws, notify=False)
    db.refresh(ws)
    return _response(ws)


@router.post("/{ws_id}/run", response_model=schemas.WatchedSearchResponse)
async def run_watched(
    ws_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ws = _get_own(db, current_user, ws_id)
    await watched_searches.run(db, ws, notify=False)
    db.refresh(ws)
    return _response(ws)


@router.delete("/{ws_id}")
def delete_watched(
    ws_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.delete(_get_own(db, current_user, ws_id))
    db.commit()
    return {"ok": True}
