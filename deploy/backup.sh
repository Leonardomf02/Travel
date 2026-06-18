#!/bin/bash
# Backup off-site das 3 BDs SQLite para Cloudflare R2 (10 GB grátis, egress grátis).
# OBRIGATÓRIO: a Oracle pode terminar a conta sem aviso — sem backup off-site
# perdes tudo. Corre via cron diário (ver deploy/DEPLOY.md, secção Backups).
#
# Pré-requisitos na VM:
#   - rclone configurado com um remote para R2 (rclone config → tipo "Cloudflare R2")
#   - os 3 backends a correr no Coolify (nomes dos containers em DBS abaixo)
set -euo pipefail

# Edita: "nome_do_container:/caminho/para/a.db". Os nomes vês com `docker ps`.
DBS=(
  "travel-backend:/app/data/travel.db"
  "cinespot-backend:/app/data/imdb_tracker.db"
  "cristopher-backend:/app/data/cristopher.db"
)

RCLONE_REMOTE="${RCLONE_REMOTE:-r2:cristovao-backups}"   # remote:bucket
RETENTION_DAYS="${RETENTION_DAYS:-14}"
WORKDIR="${WORKDIR:-$HOME/backups}"
STAMP="$(date +%F_%H%M)"

mkdir -p "$WORKDIR"

for entry in "${DBS[@]}"; do
  container="${entry%%:*}"
  dbpath="${entry#*:}"
  name="$(basename "$dbpath" .db)"
  out="$WORKDIR/${name}-${STAMP}.db"

  if ! docker ps --format '{{.Names}}' | grep -q "^${container}$"; then
    echo "⚠  container '$container' não está a correr — salto" >&2
    continue
  fi

  # Backup consistente (respeita WAL) usando o sqlite3 do próprio Python do container.
  docker exec "$container" python -c \
    "import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect('/tmp/_bk.db'); s.backup(d); d.close(); s.close()" \
    "$dbpath"
  docker cp "$container:/tmp/_bk.db" "$out"
  docker exec "$container" rm -f /tmp/_bk.db || true
  gzip -f "$out"
  echo "✓ $name → ${out}.gz"
done

# Envia para o R2 e aplica retenção (local + remoto)
rclone copy "$WORKDIR" "$RCLONE_REMOTE" --include "*.db.gz"
find "$WORKDIR" -name "*.db.gz" -mtime "+${RETENTION_DAYS}" -delete
rclone delete "$RCLONE_REMOTE" --min-age "${RETENTION_DAYS}d" --include "*.db.gz" 2>/dev/null || true

echo "✅ Backup $STAMP enviado para $RCLONE_REMOTE"
