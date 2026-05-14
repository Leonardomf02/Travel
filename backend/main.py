from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from database import engine, Base
from routers import auth_router, flights, visited, trips, ai


def ensure_trip_columns():
    required_columns = {
        "rating_overall": "INTEGER",
        "rating_people": "INTEGER",
        "rating_food": "INTEGER",
        "rating_sights": "INTEGER",
        "rating_girls": "INTEGER",
        "review_notes": "TEXT",
    }

    with engine.begin() as conn:
        existing_columns = {
            row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trips)").fetchall()
        }

        if not existing_columns:
            return

        for column_name, column_type in required_columns.items():
            if column_name not in existing_columns:
                conn.exec_driver_sql(
                    f"ALTER TABLE trips ADD COLUMN {column_name} {column_type}"
                )


ensure_trip_columns()

# Create all tables
Base.metadata.create_all(bind=engine)

app = FastAPI(title="Travel Planner API", version="1.0.0")

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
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
