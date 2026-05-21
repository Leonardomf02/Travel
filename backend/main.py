from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from database import engine, Base
from routers import auth_router, flights, visited, trips, ai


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
})

# Create all tables
Base.metadata.create_all(bind=engine)

app = FastAPI(title="Travel Planner API", version="1.0.0")

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3002", "http://localhost:5173", "http://localhost:3000"],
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


@app.get("/api/health")
def health_check():
    return {"status": "ok"}
