import os
import time
from collections import defaultdict, deque

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from database import get_db
import models
import schemas
from auth import hash_password, verify_password, create_access_token, get_current_user

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Na NAS a app está aberta à internet e é só de uma pessoa: os registos fecham
# (ALLOW_REGISTER=0) e o login trava ao fim de 10 passwords erradas em 15 minutos.
_ALLOW_REGISTER = os.getenv("ALLOW_REGISTER", "1") != "0"
_MAX_FAILS = 10
_WINDOW = 15 * 60
_fails: dict[str, deque] = defaultdict(deque)


def _client_ip(request: Request) -> str:
    # Atrás do reverse proxy da NAS o cliente directo é sempre 127.0.0.1.
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or (request.client.host if request.client else "?")


def _recent_fails(ip: str) -> deque:
    q = _fails[ip]
    while q and q[0] < time.time() - _WINDOW:
        q.popleft()
    return q


@router.get("/config")
def auth_config():
    return {"register_open": _ALLOW_REGISTER}


@router.post("/register", response_model=schemas.Token)
def register(user_data: schemas.UserCreate, db: Session = Depends(get_db)):
    if not _ALLOW_REGISTER:
        raise HTTPException(status_code=403, detail="Os registos estão fechados")
    if not user_data.name or not user_data.email or not user_data.password:
        raise HTTPException(status_code=400, detail="Preenche todos os campos")

    if len(user_data.password) < 6:
        raise HTTPException(status_code=400, detail="A password tem de ter pelo menos 6 caracteres")

    existing = db.query(models.User).filter(models.User.email == user_data.email).first()
    if existing:
        raise HTTPException(status_code=400, detail="Já existe uma conta com esse email")

    if user_data.gender not in (None, "m", "f"):
        raise HTTPException(status_code=400, detail="Sexo inválido")
    user = models.User(
        gender=user_data.gender,
        name=user_data.name.strip(),
        email=user_data.email.strip().lower(),
        password_hash=hash_password(user_data.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token({"sub": str(user.id)})
    return {"access_token": token, "token_type": "bearer"}


@router.post("/login", response_model=schemas.Token)
def login(credentials: schemas.UserLogin, request: Request, db: Session = Depends(get_db)):
    ip = _client_ip(request)
    if len(_recent_fails(ip)) >= _MAX_FAILS:
        raise HTTPException(status_code=429, detail="Demasiadas tentativas. Espera 15 minutos.")
    user = (
        db.query(models.User)
        .filter(models.User.email == credentials.email.strip().lower())
        .first()
    )
    if not user or not verify_password(credentials.password, user.password_hash):
        _fails[ip].append(time.time())
        raise HTTPException(status_code=401, detail="Email ou password errados")
    _fails.pop(ip, None)

    token = create_access_token({"sub": str(user.id)})
    return {"access_token": token, "token_type": "bearer"}


@router.get("/me", response_model=schemas.UserResponse)
def get_me(current_user: models.User = Depends(get_current_user)):
    return current_user


@router.put("/profile", response_model=schemas.UserResponse)
def update_profile(
    data: schemas.UserProfileUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if data.budget_level is not None and data.budget_level not in {"low", "mid", "high"}:
        raise HTTPException(status_code=400, detail="budget_level must be low, mid, or high")
    if data.gender is not None and data.gender not in {"m", "f"}:
        raise HTTPException(status_code=400, detail="Sexo inválido")

    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(current_user, field, value)

    db.commit()
    db.refresh(current_user)
    return current_user
