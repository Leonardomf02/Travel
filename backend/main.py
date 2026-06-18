from dotenv import load_dotenv
load_dotenv()

import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from database import engine, Base, SessionLocal
from routers import auth_router, flights, visited, trips, ai, deals
import deals_engine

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
})

ensure_columns("users", {
    "is_student": "BOOLEAN DEFAULT 0",
    "age": "INTEGER",
    "budget_level": "VARCHAR(10)",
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


async def _startup_catch_up():
    """Ao arrancar, se o último snapshot for >20h (ou não existir), corre 1 scan.

    É o que mantém o histórico a crescer no Mac enquanto não há a VM sempre ligada.
    """
    db = SessionLocal()
    try:
        age = deals_engine.latest_snapshot_age_hours(db)
    finally:
        db.close()
    if age is None or age > 20:
        logger.info("catch-up scan ao arrancar (idade do último snapshot: %s h)", age)
        await _run_scan_all()


@asynccontextmanager
async def lifespan(app: FastAPI):
    scheduler = None
    bg_tasks: set = set()
    if os.getenv("DEAL_SCAN_ENABLED", "true").lower() != "false":
        from apscheduler.schedulers.asyncio import AsyncIOScheduler
        from apscheduler.triggers.cron import CronTrigger

        scheduler = AsyncIOScheduler()
        cron = os.getenv("DEAL_SCAN_CRON", "0 6 * * *")
        try:
            scheduler.add_job(_run_scan_all, CronTrigger.from_crontab(cron),
                              id="deal_scan", replace_existing=True)
        except ValueError:
            logger.warning("DEAL_SCAN_CRON inválido (%s); a usar 06:00", cron)
            scheduler.add_job(_run_scan_all, CronTrigger(hour=6), id="deal_scan")
        scheduler.start()
        logger.info("scheduler de deals agendado (%s)", cron)

        # catch-up em background (não bloqueia o boot)
        task = asyncio.create_task(_startup_catch_up())
        bg_tasks.add(task)
        task.add_done_callback(bg_tasks.discard)

    yield

    if scheduler:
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


@app.get("/api/health")
def health_check():
    return {"status": "ok"}
