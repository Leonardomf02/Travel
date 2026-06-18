# Deploy — 3 projetos online 24/7, de graça (Oracle + Coolify + Cloudflare)

Guia principal para pôr **Travel**, **Cinespot** e **Cristopher** sempre online,
sem depender do Mac, a **0€**. Arquitetura escolhida (ver `~/.claude/plans/` para
o racional):

```
Cloudflare Pages (frontends, CDN, ilimitado)        VM Oracle Always Free ARM (Frankfurt)
  travel.pages.dev ─────────┐                         └─ Coolify (dashboard, deploy, HTTPS auto)
  cinespot.pages.dev ───────┤  HTTPS + Bearer (CORS)      ├─ travel-api.duckdns.org     → travel backend
  cristopher.pages.dev ─────┘ ──────────────────────────►├─ cinespot-api.duckdns.org   → imdb backend
                                                          └─ cristopher-api.duckdns.org → cristopher backend
                              Mac (agente) ── /api/ingest ──┘        │ cron diário
                                                                     ▼
                                                        Backups SQLite → Cloudflare R2 (10GB grátis)
```

> Alternativa manual com Caddy (sem dashboard): ver [`README.md`](README.md). Este
> guia usa **Coolify** (recomendado): deploy a cada `git push` e HTTPS automático.

Ordem: **Travel → Cinespot → Cristopher** (piloto primeiro). Tempo: ~1h30 a 1ª vez.

---

## 1. VM Oracle Always Free

1. Cria conta em https://www.oracle.com/cloud/free/ → **home region Frankfurt**
   (provisiona ARM em minutos; cartão só verifica, ficas em Always Free).
2. **Create Instance**: Ubuntu 22.04, shape **VM.Standard.A1.Flex**, **4 OCPU / 24 GB**,
   IPv4 público, gera o par de chaves SSH.
   - "Out of capacity"? Tenta outra AD, ou usa o script [`oracle-capacity/`](../../oracle-capacity/), ou cria com 2/12 como ponte.
3. **Firewall** (abrir 80/443):
   - Console → VCN → Security List → Ingress: `0.0.0.0/0` TCP **80** e **443**.
   - Na VM: `sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT` (idem 443) e `sudo netfilter-persistent save`.

## 2. Coolify

```bash
ssh -i ~/.ssh/oracle.key ubuntu@<IP>
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash
```
Abre `http://<IP>:8000`, cria a conta admin. (Coolify instala Docker e o proxy/SSL
sozinho.) Em ARM, segue as notas oficiais: https://coolify.io/docs/knowledge-base/server/oracle-cloud

## 3. DNS — DuckDNS (grátis)

1. https://www.duckdns.org (login Google/GitHub).
2. Cria 3 subdomínios a apontar para o **IP da VM**:
   `travel-api`, `cinespot-api`, `cristopher-api` (→ `*.duckdns.org`).

## 4. Backends no Coolify (1 por projeto)

Para cada projeto: **+ New → Application → Public Repository** (ou liga o GitHub),
apontar para o repo, **Build Pack = Dockerfile**, **Base Directory = `/backend`**.
Define o **domínio** (ex: `https://travel-api.duckdns.org`), **Persistent Storage**
e as **Environment Variables**. Healthcheck: `/api/health` (Travel e Cristopher).

| Projeto | Domínio | Persistent Storage (host → container) | Env vars |
|---|---|---|---|
| Travel (`Leonardomf02/Travel`) | `travel-api.duckdns.org` | `…→ /app/data` | `DATABASE_URL=sqlite:////app/data/travel.db`, `ALLOWED_ORIGINS=https://travel.pages.dev`, `SERPAPI_KEY=…`, **alertas de voos** (opcionais): `RESEND_API_KEY=…`, `EMAIL_FROM=Travel <deals@teu-dominio>`, `DEAL_SCAN_CRON=0 6 * * *`, `DEAL_SCAN_ENABLED=true` |

> **Alertas de voos**: sem `RESEND_API_KEY` os deals aparecem só no feed da app (sem
> email). `EMAIL_FROM` precisa de um domínio verificado no Resend (ou usa o sender
> de testes `onboarding@resend.dev`). Na VM sempre-ligada o scan corre no `DEAL_SCAN_CRON`
> (diário 06:00 por omissão); pôr `DEAL_SCAN_ENABLED=false` desliga o scheduler.
| Cinespot (`Leonardomf02/imdb-tracker`) | `cinespot-api.duckdns.org` | `…→ /app/data` | `DB_PATH=/app/data/imdb_tracker.db`, `FRONTEND_URL=https://cinespot.pages.dev`, `TMDB_API_KEY=…`, `JWT_SECRET=…` |
| Cristopher (`Leonardomf02/Cristopher`, branch `main`) | `cristopher-api.duckdns.org` | `…→ /app/data` **e** `…→ /app/uploads` | `DATABASE_URL=sqlite:////app/data/cristopher.db`, `UPLOADS_DIR=/app/uploads`, `CLOUD=1`, `CRISTOPHER_PASSWORD=<password forte>`, `JWT_SECRET=<random>`, `INGEST_TOKEN=<random>`, `ALLOWED_ORIGINS=https://cristopher.pages.dev`, + chaves (FMP/Finnhub/Riot/WakaTime) |

> ⚠️ **Cristopher**: sem `CRISTOPHER_PASSWORD` a app fica **aberta a qualquer pessoa**.
> Define sempre. O `INGEST_TOKEN` tem de ser igual ao do agente (passo 7).
> Antes de deployar, faz merge da branch `feat/investment-ai-engine` → `main`.

Carrega **Deploy**. Em ~1-2 min: `curl https://travel-api.duckdns.org/api/health` → `{"status":"ok"}`.

## 5. Frontends no Cloudflare Pages

Conta grátis em https://dash.cloudflare.com → **Workers & Pages → Create → Pages → Connect to Git**.
Um projeto por frontend:

| Projeto Pages | Repo | Root dir | Build command | Output | Env var |
|---|---|---|---|---|---|
| `travel` | Travel | `frontend` | `npm run build` | `dist` | `VITE_API_URL=https://travel-api.duckdns.org` |
| `cinespot` | imdb-tracker | `frontend` | `npm run build` | `dist` | `VITE_API_URL=https://cinespot-api.duckdns.org` |
| `cristopher` | Cristopher | `frontend` | `npm run build` | `dist` | `VITE_API_URL=https://cristopher-api.duckdns.org` |

O nome do projeto define o subdomínio (`<nome>.pages.dev`) — usa o que puseste no
`ALLOWED_ORIGINS`/`FRONTEND_URL` do backend. O `public/_redirects` já trata do
routing SPA. Cada `git push` ao repo faz rebuild automático.

## 6. Seed das BDs existentes (opcional, recomendado p/ Cristopher)

Para não perder o histórico local:
```bash
# no Mac — copia a BD para o volume do container (com o backend parado no Coolify)
docker cp cristopher.db <container_cristopher>:/app/data/cristopher.db
```
(ou via `scp` para a VM e `docker cp` lá). Faz o mesmo para `travel.db` / `imdb_tracker.db` se quiseres.

## 7. Agente do Cristopher (no Mac)

Liga o Screen Time / apps do Mac à cloud. Ver [`Cristopher/agent/README.md`](../../Cristopher/agent/README.md):
```bash
cd ~/Documents/Projects/Cristopher/agent
CRISTOPHER_CLOUD_URL=https://cristopher-api.duckdns.org \
INGEST_TOKEN=<o mesmo do backend> \
./install.sh
```
Depois dá **Full Disk Access** ao Python indicado pelo script.

## 8. Backups off-site → Cloudflare R2 (obrigatório)

A Oracle pode terminar a conta sem aviso. Backup diário:
1. Cloudflare → **R2** → cria bucket `cristovao-backups` + token API (S3).
2. Na VM: `sudo apt install -y rclone && rclone config` → novo remote tipo **Cloudflare R2** (nome `r2`).
3. Cron diário com [`backup.sh`](backup.sh) (ajusta os nomes dos containers no topo):
   ```bash
   crontab -e
   # 0 4 * * *  /home/ubuntu/Travel/deploy/backup.sh >> ~/backups/backup.log 2>&1
   ```

## 9. Manter a conta Oracle viva

```bash
crontab -e
# anti-idle (a Oracle reclama VMs idle): CPU leve a cada 5 min
*/5 * * * * /usr/bin/uptime > /tmp/keepalive.log 2>&1
```
+ **Login na consola Oracle 1×/mês** e mantém o **cartão válido** (causa nº1 de
terminação é o cartão inválido num auth-hold periódico).

## 10. Verificação

- Coolify: 3 backends `Running`, HTTPS válido. `curl -I https://travel-api.duckdns.org/api/health` → 200.
- 3 frontends `*.pages.dev` carregam e falam com o backend (sem erros CORS na consola do browser).
- Travel/Cinespot: login funciona; dados persistem após **Redeploy** (volume).
- Cristopher: pede password; sem login → 401. Corre o agente no Mac → Screen Time/apps aparecem no site.
- Backup: `./deploy/backup.sh` à mão → ficheiros `.db.gz` aparecem no R2.
- Reboot da VM → tudo volta sozinho.

## Updates (depois disto)

- **Backend**: `git push` → Coolify faz redeploy automático (se ligaste o webhook) ou carrega **Deploy**.
- **Frontend**: `git push` → Cloudflare Pages faz rebuild automático.
