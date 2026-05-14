# Travel

App pessoal para organizar viagens, guardar sítios que já visitei e procurar voos.

Stack: React + FastAPI + SQLite.

## O que faz

- planeamento de viagens
- lista de sítios visitados com notas e ratings
- pesquisa de voos via Google Flights (SerpAPI)
- algumas sugestões com IA
- login/registo

## Correr localmente

Precisas de Python 3.10+, Node 18+ e uma key da [SerpAPI](https://serpapi.com) (têm um plano free).

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

Cria um `.env` em `backend/`:

```
SERPAPI_KEY=...
```

E arranca:

```bash
uvicorn main:app --reload
```

Fica em `http://localhost:8000`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

`http://localhost:5173`.

## Estrutura

```
backend/   FastAPI + SQLite + scrapers
frontend/  React (Vite) + Tailwind
deploy/    notas de deploy
```
