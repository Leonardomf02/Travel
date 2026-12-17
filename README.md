# Travel

Personal app to organize trips, keep track of places I've been to and search flights.

Stack: React + FastAPI + SQLite.

## What it does

- trip planning
- explore any place — country, region, island or city (Lapland, the Dolomites, ...) — with AI guides
- a wishlist of dream places, from whole regions down to single spots
- list of visited places with notes and ratings
- flight search combining Ryanair + Wizz Air prices directly (no API keys, no quotas)
- optional "more airlines" mode adding easyJet/Vueling/TAP/... via Google Flights
- price history + deal alerts by email when a route drops below its usual price
- a few AI suggestions
- login/register

## Running it locally

You'll need Python 3.10+ and Node 18+. No API keys required for flight search.

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
playwright install chromium   # optional: browser fallback for the "more airlines" mode
```

Optional `.env` in `backend/` (defaults work without it):

```
# WIZZ_ENABLED=false          # disable the Wizz Air source
# WIZZ_MAX_ROUTES=20          # routes per origin in interactive searches
# WIZZ_SCAN_MAX_ROUTES=60     # routes per origin in the nightly deal scan
# DEAL_SCAN_CRON=0 6 * * *    # deal scan schedule
# GOOGLE_FLIGHTS_ENABLED=false   # disable the "more airlines" source
# GOOGLE_FLIGHTS_CONCURRENCY=5   # parallel requests when it runs
# GOOGLE_FLIGHTS_MODE=http       # http (default, no browser) or browser (Playwright)
```

### AI

Place guides, itineraries and suggestions go through three engines, in order —
see `backend/ai_engine.py`:

1. `AI_API_URL` / `AI_API_KEY` / `AI_CHANNEL_ID` — main agent (large model, web search)
2. `FALLBACK_AI_API_*` — backup agent, used when the main one fails or rate-limits
3. Ollama on localhost (`OLLAMA_MODEL`, default `qwen3.5:9b`) — free, no queue,
   never leaves the machine. Slower (~3 min per guide) and truncates long answers,
   so it only kicks in when both agents are down. `LOCAL_AI=0` disables it.

No error code stops the cascade: a 404 means the agent was deleted on their side,
and that can't leave the app without AI. `GET /api/ai/status` says which engine
answered last — `degraded: true` means the app is running on the safety net.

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
