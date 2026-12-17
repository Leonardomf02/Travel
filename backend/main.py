from dotenv import load_dotenv
load_dotenv()

import asyncio
import logging
import os
from contextlib import asynccontextmanager

import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from database import engine, Base, SessionLocal
from routers import auth_router, flights, visited, trips, ai, deals, saved_flights, dreams, photos, watched, suggestions
import deals_engine
import watched_searches
import daily_suggestions

logger = logging.getLogger(__name__)


def ensure_columns(table: str, columns: dict[str, str]):
    with engine.begin() as conn:
        existing = {
            row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})").fetchall()
        }
        if not existing:
            return
        for name, ddl in columns.items():
            if name not in existing:
                conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")


ensure_columns("trips", {
    "rating_overall": "INTEGER",
    "rating_people": "INTEGER",
    "rating_food": "INTEGER",
    "rating_sights": "INTEGER",
    "rating_girls": "INTEGER",
    "review_notes": "TEXT",
    "start_time": "VARCHAR(5)",
    "end_time": "VARCHAR(5)",
    "itinerary_json": "TEXT",
    "itinerary_prompt": "TEXT",
    "itinerary_history_json": "TEXT",
    # Planeador: várias cidades por viagem e viagens ainda por marcar.
    "cities_json": "TEXT",
    "date_mode": "VARCHAR(10) DEFAULT 'exact'",
    "approx_days": "INTEGER",
    "months_json": "TEXT",
    # Fila dos planos pedidos com a IA em baixo.
    "plan_status": "VARCHAR(10)",
    "plan_prompt": "TEXT",
    "plan_attempts": "INTEGER DEFAULT 0",
    "plan_last_attempt": "DATETIME",
    "plan_error": "TEXT",
})

ensure_columns("users", {
    "is_student": "BOOLEAN DEFAULT 0",
    "age": "INTEGER",
    "budget_level": "VARCHAR(10)",
    "gender": "VARCHAR(1)",
    "sugg_months": "TEXT",
    "sugg_min_nights": "INTEGER",
    "sugg_max_nights": "INTEGER",
    "home_airports": "TEXT",
    "alert_enabled": "BOOLEAN DEFAULT 0",
    "alert_min_nights": "INTEGER DEFAULT 2",
    "alert_max_nights": "INTEGER DEFAULT 5",
    "alert_horizon_days": "INTEGER DEFAULT 60",
    "alert_threshold_pct": "INTEGER DEFAULT 35",
    "alert_email_enabled": "BOOLEAN DEFAULT 1",
})

ensure_columns("price_snapshots", {
    "outbound_airline": "VARCHAR(40)",
    "return_airline": "VARCHAR(40)",
    "booking_url": "TEXT",
})

ensure_columns("deal_alerts", {
    "outbound_airline": "VARCHAR(40)",
    "return_airline": "VARCHAR(40)",
    "outbound_departure_time": "VARCHAR(5)",
    "outbound_arrival_time": "VARCHAR(5)",
    "return_departure_time": "VARCHAR(5)",
    "return_arrival_time": "VARCHAR(5)",
    "outbound_booking_url": "TEXT",
    "return_booking_url": "TEXT",
    "mixed_airlines": "BOOLEAN DEFAULT 0",
})

# Notas por categoria e sítios dentro de cada cidade visitada.
ensure_columns("visited_places", {
    "rating_food": "FLOAT",
    "rating_sights": "FLOAT",
    "rating_night": "FLOAT",
    "rating_girls": "FLOAT",
    "spots_json": "TEXT",
})

# Os guias deixaram de ser só de países — passam a saber que tipo de sítio são.
ensure_columns("country_guides", {
    "place_kind": "VARCHAR(30)",
    "place_region": "VARCHAR(120)",
})

# Create all tables
Base.metadata.create_all(bind=engine)


def migrate_visited_rating_scale():
    """O rating de cidades passou de 1–5 para 0–10. Multiplica os valores
    antigos por 2 uma única vez (idempotente via PRAGMA user_version)."""
    with engine.begin() as conn:
        version = conn.exec_driver_sql("PRAGMA user_version").scalar() or 0
        if version < 1:
            conn.exec_driver_sql(
                "UPDATE visited_places SET rating = rating * 2 "
                "WHERE rating IS NOT NULL AND rating <= 5"
            )
            conn.exec_driver_sql("PRAGMA user_version = 1")


migrate_visited_rating_scale()


async def _run_scan_all():
    """Corre o scan de deals com uma sessão própria (sem request)."""
    db = SessionLocal()
    try:
        await deals_engine.scan_all_users(db)
    except Exception:
        logger.exception("scan de deals falhou")
    finally:
        db.close()


async def _run_watched():
    """Repete as pesquisas seguidas que já têm mais de ~1 dia."""
    db = SessionLocal()
    try:
        await watched_searches.run_stale(db)
    except Exception:
        logger.exception("pesquisas seguidas falharam")
    finally:
        db.close()


def _backup_db():
    """Cópia diária da base (BACKUP_DIR), com VACUUM INTO para sair consistente
    mesmo com a app a escrever. Guarda BACKUP_KEEP_DAYS dias."""
    pasta = os.getenv("BACKUP_DIR", "").strip()
    url = os.getenv("DATABASE_URL", "sqlite:///./travel.db")
    if not pasta or not url.startswith("sqlite:///"):
        return
    destino = Path(pasta)
    destino.mkdir(parents=True, exist_ok=True)
    hoje = destino / f"travel-{datetime.now():%Y-%m-%d}.db"
    if hoje.exists():
        return
    try:
        with sqlite3.connect(url.replace("sqlite:///", "", 1)) as con:
            con.execute("VACUUM INTO ?", (str(hoje),))
        logger.info("backup: %s", hoje)
    except Exception:
        logger.exception("backup falhou")
        return
    limite = datetime.now() - timedelta(days=int(os.getenv("BACKUP_KEEP_DAYS", "14")))
    for f in destino.glob("travel-*.db"):
        if datetime.fromtimestamp(f.stat().st_mtime) < limite:
            f.unlink(missing_ok=True)


async def _run_daily_suggestions():
    """Prepara as sugestões do dia de manhã para quem as tem usado, para já
    estarem prontas quando a app abre."""
    if datetime.now().hour < 5:
        return
    db = SessionLocal()
    try:
        ids = daily_suggestions.active_user_ids(db)
    finally:
        db.close()
    for uid in ids:
        await daily_suggestions.generate_locked(SessionLocal, uid)


async def _run_plan_queue():
    """Volta a tentar os planos de viagem que ficaram à espera da IA."""
    db = SessionLocal()
    try:
        feitos = await ai.retry_pending_plans(db)
        if feitos:
            logger.info("fila de planos: %s plano(s) gerado(s)", feitos)
    except Exception:
        logger.exception("fila de planos falhou")
    finally:
        db.close()


# Idade (h) a partir da qual se considera o histórico "velho" e se corre novo scan.
_SCAN_STALE_HOURS = float(os.getenv("DEAL_SCAN_STALE_HOURS", "20"))


async def _scan_if_stale(reason: str):
    """Corre um scan só se o último snapshot for mais velho que _SCAN_STALE_HOURS.

    Num portátil que dorme, um cron a hora fixa nunca dispara (o event loop está
    congelado às 06:00 e o APScheduler descarta o job por misfire). Em vez disso,
    esta verificação corre em intervalo curto e faz o scan sempre que a máquina está
    acordada e já passou ~1 dia — mantém o histórico a crescer sem depender da hora.
    """
    db = SessionLocal()
    try:
        age = deals_engine.latest_snapshot_age_hours(db)
    finally:
        db.close()
    if age is None or age > _SCAN_STALE_HOURS:
        logger.info("scan (%s): idade do último snapshot = %s h", reason, age)
        await _run_scan_all()


@asynccontextmanager
async def lifespan(app: FastAPI):
    from apscheduler.schedulers.asyncio import AsyncIOScheduler
    from apscheduler.triggers.interval import IntervalTrigger

    bg_tasks: set = set()
    scheduler = AsyncIOScheduler()

    def _em_background(coro):
        task = asyncio.create_task(coro)
        bg_tasks.add(task)
        task.add_done_callback(bg_tasks.discard)

    if os.getenv("DEAL_SCAN_ENABLED", "true").lower() != "false":
        # Verifica em intervalo curto e faz scan se o histórico estiver velho. coalesce
        # + misfire_grace_time grande garantem que, ao acordar de um sono longo, corre
        # uma vez em vez de ser descartado (o que acontecia com o cron às 06:00).
        check_hours = float(os.getenv("DEAL_SCAN_CHECK_HOURS", "3"))
        scheduler.add_job(
            _scan_if_stale, IntervalTrigger(hours=check_hours),
            kwargs={"reason": "verificação periódica"},
            id="deal_scan", replace_existing=True,
            coalesce=True, misfire_grace_time=None, max_instances=1,
        )
        logger.info("scheduler de deals: verifica cada %sh, scan se >%sh",
                    check_hours, _SCAN_STALE_HOURS)
        # catch-up imediato ao arrancar (não bloqueia o boot)
        _em_background(_scan_if_stale("arranque"))

    # Pesquisas seguidas: mesmo esquema do scan (verifica a cada 3h, corre as que
    # já têm mais de ~1 dia), para não depender de a máquina estar ligada a uma hora fixa.
    scheduler.add_job(
        _run_watched, IntervalTrigger(hours=3),
        id="watched_searches", replace_existing=True,
        coalesce=True, misfire_grace_time=None, max_instances=1,
    )
    _em_background(_run_watched())

    # Sugestões do dia: verifica de hora a hora (gera só as que faltam hoje).
    scheduler.add_job(
        _run_daily_suggestions, IntervalTrigger(hours=1),
        id="daily_suggestions", replace_existing=True,
        coalesce=True, misfire_grace_time=None, max_instances=1,
    )
    _em_background(_run_daily_suggestions())

    # Cópia da base 1x/dia (só com BACKUP_DIR, ou seja, na NAS).
    if os.getenv("BACKUP_DIR"):
        scheduler.add_job(
            _backup_db, IntervalTrigger(hours=6),
            id="backup", replace_existing=True,
            coalesce=True, misfire_grace_time=None, max_instances=1,
        )
        _backup_db()

    # Planos de viagem que ficaram à espera da IA. Corre sempre: é o que faz o
    # pedido do utilizador acabar por sair mesmo quando os agentes estão em 429.
    scheduler.add_job(
        _run_plan_queue, IntervalTrigger(hours=ai.PLAN_RETRY_HOURS),
        id="plan_queue", replace_existing=True,
        coalesce=True, misfire_grace_time=None, max_instances=1,
    )
    logger.info("fila de planos: tenta de %sh em %sh", ai.PLAN_RETRY_HOURS, ai.PLAN_RETRY_HOURS)
    # Ao arrancar, tenta já — se a app esteve em baixo, a espera já foi feita.
    _em_background(_run_plan_queue())

    scheduler.start()

    yield

    scheduler.shutdown(wait=False)


app = FastAPI(title="Travel Planner API", version="1.0.0", lifespan=lifespan)

# CORS: localhost (dev) + origens de produção via ALLOWED_ORIGINS (separadas por vírgula).
# allow_origin_regex cobre os subdomínios de preview do Cloudflare Pages (*.pages.dev).
_default_origins = ["http://localhost:3002", "http://localhost:5173", "http://localhost:3000"]
_extra_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_default_origins + _extra_origins,
    allow_origin_regex=r"^https://([a-z0-9-]+\.)*pages\.dev$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Routers
app.include_router(auth_router.router)
app.include_router(flights.router)
app.include_router(visited.router)
app.include_router(trips.router)
app.include_router(ai.router)
app.include_router(deals.router)
app.include_router(saved_flights.router)
app.include_router(dreams.router)
app.include_router(photos.router)
app.include_router(watched.router)
app.include_router(suggestions.router)


@app.get("/api/health")
def health_check():
    return {"status": "ok"}


# Na NAS o mesmo servidor serve o build do React (STATIC_DIR): uma porta só, sem
# CORS, e o HTTPS resolve-se de uma vez no reverse proxy. Fica no fim de
# propósito: um mount em "/" apanha tudo o que as rotas acima não apanharam.
_STATIC_DIR = os.getenv("STATIC_DIR", "")
if _STATIC_DIR and os.path.isdir(_STATIC_DIR):
    from starlette.exceptions import HTTPException as _StarletteHTTPException

    class _SPAStaticFiles(StaticFiles):
        """Ficheiro inexistente → index.html, para os links directos abrirem a app."""

        async def get_response(self, path, scope):
            try:
                resposta = await super().get_response(path, scope)
            except _StarletteHTTPException as exc:
                # um /api/... desconhecido continua a ser 404, não a página inicial
                if exc.status_code != 404 or path.startswith("api/"):
                    raise
                path = "index.html"
                resposta = await super().get_response(path, scope)
            # o index.html não tem hash no nome: tem de ser revalidado, senão um
            # index velho em cache aponta para ficheiros que já não existem
            if path in ("", ".", "index.html"):
                resposta.headers["Cache-Control"] = "no-cache"
            return resposta

    app.mount("/", _SPAStaticFiles(directory=_STATIC_DIR, html=True), name="frontend")
