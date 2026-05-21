# Travel

Personal app to organize trips, keep track of places I've been to and search flights.

Stack: React + FastAPI + SQLite.

## What it does

- trip planning
- list of visited places with notes and ratings
- flight search via Amadeus Self-Service API (2000 free searches/month)
- a few AI suggestions
- login/register

## Running it locally

You'll need Python 3.10+, Node 18+ and free Amadeus API credentials: https://developers.amadeus.com (2000 flight searches/month for free, no card required).

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

Create a `.env` in `backend/`:

```
AMADEUS_API_KEY=...
AMADEUS_API_SECRET=...
# Optional: AMADEUS_ENV=production   # default is test
```

Then run:

```bash
uvicorn main:app --reload --port 8002
```

Runs on `http://localhost:8002`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

`http://localhost:3002`.

### Atalho

`./start.sh` arranca os dois (mata o que estiver nas portas) e abre o browser.

## Layout

```
backend/   FastAPI + SQLite + scrapers
frontend/  React (Vite) + Tailwind
deploy/    deploy notes
```
