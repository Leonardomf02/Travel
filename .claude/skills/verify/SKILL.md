---
name: verify
description: Como verificar mudanças end-to-end neste projeto (Travel)
---

# Verificar o Travel end-to-end

## Arranque
- `./start.sh` arranca tudo, ou: backend `cd backend && ./venv/bin/uvicorn main:app --reload --port 8002`, frontend `cd frontend && npm run dev` (porta 3002, strictPort).
- Verificar se já está a correr antes de arrancar: `lsof -nP -iTCP:8002 -sTCP:LISTEN` / `:3002`.
- O backend corre com `--reload` — edits em `.py` aplicam-se sozinhos (e limpam caches em memória).

## Auth para testes de browser
- Quase tudo exige login. Criar/entrar via API:
  `POST /api/auth/register` `{name, email, password}` ou `POST /api/auth/login` `{email, password}` → `{access_token}`.
- O frontend lê o token de `localStorage.token` — em Playwright: `ctx.addInitScript(t => localStorage.setItem('token', t), token)` e ir direto à página.
- No fim, apagar o user de teste: `sqlite3 backend/travel.db "DELETE FROM users WHERE email='...'"`.

## Browser
- Playwright instala-se num scratchpad (`npm i playwright` + `npx playwright install chromium-headless-shell`); os browsers ficam em `~/Library/Caches/ms-playwright`.
- Página de voos: `/flights`. Origem: clicar no texto "De onde partes?", escrever no input "Procurar cidade ou país...", clicar na opção. Pesquisa: botão "Procurar voos".
- As pesquisas reais Ryanair/Wizz demoram (até ~2 min na primeira; caches de rotas aceleram as seguintes) — usar timeouts generosos.
- Mapa de resultados: chips `.price-chip`, popups `.leaflet-popup`, toggle vista por botões "Mapa"/"Lista".
- Dark mode: botão da sidebar com ícone lua/sol (svg `.lucide-moon`/`.lucide-sun`); confirma `documentElement.classList.contains('dark')`.

## Gotchas
- A Wizz é hostil a automação e pode falhar silenciosamente — resultados só-Ryanair não são bug.
- "Qualquer lado" ida-e-volta dá ~1 resultado por destino (poucos); só-ida dá muitos mais. Comportamento esperado do engine.
