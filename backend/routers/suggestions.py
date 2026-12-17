import asyncio
import json

from typing import List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from database import SessionLocal, get_db
from auth import get_current_user
import daily_suggestions
import models

router = APIRouter(prefix="/api/suggestions", tags=["suggestions"])

_tasks: set = set()


class SuggestionSettings(BaseModel):
    months: List[str] = []           # ["2027-01", "2027-02"]; vazio = qualquer altura
    min_nights: Optional[int] = None
    max_nights: Optional[int] = None


def _start(user_id: int) -> None:
    task = asyncio.create_task(daily_suggestions.generate_locked(SessionLocal, user_id))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


@router.get("/settings", response_model=SuggestionSettings)
def get_settings(current_user: models.User = Depends(get_current_user)):
    p = daily_suggestions.prefs(current_user)
    return SuggestionSettings(months=p["months"], min_nights=p["min_nights"], max_nights=p["max_nights"])


@router.put("/settings", response_model=SuggestionSettings)
async def put_settings(
    data: SuggestionSettings,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Guarda quando o user quer viajar e refaz já as sugestões de hoje com isso."""
    months = sorted({m for m in data.months if len(m) == 7 and m[4] == "-"})
    lo = max(1, min(30, data.min_nights)) if data.min_nights else None
    hi = max(1, min(30, data.max_nights)) if data.max_nights else None
    if lo and hi and hi < lo:
        lo, hi = hi, lo
    current_user.sugg_months = json.dumps(months)
    current_user.sugg_min_nights = lo
    current_user.sugg_max_nights = hi
    db.query(models.DailySuggestion).filter_by(
        user_id=current_user.id, day=daily_suggestions.today()).delete()
    db.commit()
    db.refresh(current_user)
    daily_suggestions.clear_fail(current_user.id)
    if daily_suggestions.is_generating(current_user.id):
        daily_suggestions.mark_dirty(current_user.id)
    else:
        _start(current_user.id)
    return get_settings(current_user)


@router.get("/today")
async def today_suggestions(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """As sugestões de hoje. Se ainda não existem, começa a gerá-las (demora 1 a
    2 minutos) e entretanto devolve as do último dia, marcadas como antigas."""
    day = daily_suggestions.today()
    row = db.query(models.DailySuggestion).filter_by(user_id=current_user.id, day=day).first()
    generating = daily_suggestions.is_generating(current_user.id)
    if not row:
        if not generating and daily_suggestions.can_try(current_user.id):
            _start(current_user.id)
            generating = True
        row = daily_suggestions._latest(db, current_user.id, before=day)
    items = json.loads(row.data_json) if row else []
    p = daily_suggestions.prefs(current_user)
    return {
        "prefs": p,
        "day": row.day if row else None,
        "stale": bool(row) and row.day != day,
        "generating": generating,
        "items": daily_suggestions.with_flights(db, current_user, items),
    }
