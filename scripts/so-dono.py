"""Deixa numa cópia da base só a conta do dono e o que é dela.

Usado pelo deploy-nas.sh antes de enviar a base: as contas de teste criadas no
Mac não têm nada que fazer numa app aberta à internet.

    python3 scripts/so-dono.py /tmp/travel.db dono@email.pt
"""
import sqlite3
import sys

caminho, email = sys.argv[1], sys.argv[2].strip().lower()
con = sqlite3.connect(caminho)
dono = con.execute("SELECT id FROM users WHERE lower(email) = ?", (email,)).fetchone()
if not dono:
    sys.exit(f"não há nenhuma conta com o email {email}")
dono = dono[0]

# filhos primeiro: gastos das viagens e dos sítios que vão ser apagados
con.execute("DELETE FROM trip_expenses WHERE trip_id IN (SELECT id FROM trips WHERE user_id != ?)", (dono,))
con.execute(
    "DELETE FROM visited_place_expenses WHERE visited_place_id IN "
    "(SELECT id FROM visited_places WHERE user_id != ?)", (dono,))

tabelas = [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")]
for t in tabelas:
    colunas = {r[1] for r in con.execute(f"PRAGMA table_info({t})")}
    if "user_id" in colunas:
        n = con.execute(f"DELETE FROM {t} WHERE user_id != ?", (dono,)).rowcount
        if n:
            print(f"   {t}: -{n}")
n = con.execute("DELETE FROM users WHERE id != ?", (dono,)).rowcount
print(f"   users: -{n} (fica só {email})")
con.commit()
con.execute("VACUUM")
con.close()
