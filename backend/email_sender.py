"""Envio de email via Resend (HTTP API, sem SDK — só httpx).

Degrada graciosamente: sem RESEND_API_KEY é no-op (log + return False), por isso a
app funciona na mesma sem email configurado.
"""

import logging
import os

import httpx

logger = logging.getLogger(__name__)

_RESEND_URL = "https://api.resend.com/emails"


def _from_address() -> str:
    return os.getenv("EMAIL_FROM", "Travel <onboarding@resend.dev>")


def _row(d: dict) -> str:
    dates = d.get("outbound_date", "")
    if d.get("return_date"):
        dates += f" → {d['return_date']}"
    nights = d.get("nights")
    nights_txt = f"{nights} noites" if nights else ""
    airline = d.get("airline") or ""
    disc = d.get("discount_pct")
    disc_txt = f"−{disc}%" if disc is not None else ""
    url = d.get("booking_url") or "#"
    return (
        "<tr>"
        f"<td style='padding:8px 12px;border-bottom:1px solid #eee'><b>{d.get('dest_city') or d.get('destination')}</b>"
        f"<br><span style='color:#888;font-size:12px'>{d.get('dest_country','')} · de {d.get('origin','')}</span></td>"
        f"<td style='padding:8px 12px;border-bottom:1px solid #eee;font-size:13px'>{dates}<br>"
        f"<span style='color:#888;font-size:12px'>{nights_txt}{(' · ' + airline) if airline else ''}</span></td>"
        f"<td style='padding:8px 12px;border-bottom:1px solid #eee;text-align:right'>"
        f"<b style='font-size:16px'>€{d.get('price', 0):.0f}</b>"
        f"<br><span style='color:#16a34a;font-size:12px'>{disc_txt}</span></td>"
        f"<td style='padding:8px 12px;border-bottom:1px solid #eee;text-align:right'>"
        f"<a href='{url}' style='color:#2563eb;font-size:13px'>Reservar →</a></td>"
        "</tr>"
    )


def _html(deals: list[dict]) -> str:
    rows = "".join(_row(d) for d in deals)
    return (
        "<div style='font-family:system-ui,sans-serif;max-width:560px;margin:0 auto'>"
        f"<h2 style='color:#0f172a'>✈️ {len(deals)} bom{'s' if len(deals) != 1 else ''} negócio{'s' if len(deals) != 1 else ''} de voo</h2>"
        "<p style='color:#475569'>Preços abaixo do habitual nas tuas rotas vigiadas:</p>"
        "<table style='width:100%;border-collapse:collapse'>"
        f"{rows}</table>"
        "<p style='color:#94a3b8;font-size:12px;margin-top:16px'>Preços ao momento do scan; podem mudar. Ida e volta, 1 adulto.</p>"
        "</div>"
    )


async def send_deal_email(to: str, deals: list[dict]) -> bool:
    """Envia 1 email com todos os deals. Devolve True se foi aceite pelo Resend."""
    api_key = os.getenv("RESEND_API_KEY")
    if not api_key:
        logger.info("RESEND_API_KEY não definido — email saltado (%d deals)", len(deals))
        return False
    if not deals:
        return False
    payload = {
        "from": _from_address(),
        "to": [to],
        "subject": f"✈️ {len(deals)} deal{'s' if len(deals) != 1 else ''} de voo abaixo do habitual",
        "html": _html(deals),
    }
    try:
        async with httpx.AsyncClient() as client:
            r = await client.post(
                _RESEND_URL,
                json=payload,
                headers={"Authorization": f"Bearer {api_key}"},
                timeout=20,
            )
        if r.status_code >= 300:
            logger.warning("Resend %s: %s", r.status_code, r.text[:200])
            return False
        return True
    except Exception as e:
        logger.warning("Resend falhou: %s", e)
        return False
