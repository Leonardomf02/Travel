# Travel

Personal app to organize trips, keep track of places I've been to and search flights.

Stack: React + FastAPI + SQLite.

## What it does

- trip planning
- list of visited places with notes and ratings
- flight search via Google Flights (SerpAPI)
- a few AI suggestions
- login/register

## Running it locally

You'll need Python 3.10+, Node 18+ and a SerpAPI key (they have a free plan): https://serpapi.com

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

Create a `.env` in `backend/`:

```
SERPAPI_KEY=...
```

Then run:

```bash
uvicorn main:app --reload
```

Runs on `http://localhost:8000`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

`http://localhost:5173`.

## Layout

```
backend/   FastAPI + SQLite + scrapers
frontend/  React (Vite) + Tailwind
deploy/    deploy notes
```
