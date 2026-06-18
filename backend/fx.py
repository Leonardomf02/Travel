"""Conversão de moeda → EUR.

A Wizz devolve preços sempre em PLN para mercado polaco. Taxas via ECB
(frankfurter.app, grátis/sem key) com cache diário em memória e fallback fixo.
"""

import logging
import time

import httpx

logger = logging.getLogger(__name__)

# Fallbacks aproximados se a API de câmbio falhar (1 EUR = X moeda)
_FALLBACK = {"PLN": 4.30, "GBP": 0.84, "HUF": 395.0, "RON": 4.97, "CZK": 24.5,
             "SEK": 11.2, "NOK": 11.5, "DKK": 7.46, "CHF": 0.94, "BGN": 1.96}

_cache: dict = {"rates": {}, "day": ""}


def _today() -> str:
    return time.strftime("%Y-%m-%d")


def _rates() -> dict:
    """1 EUR = rates[CUR]. Refresh 1×/dia."""
    if _cache["day"] == _today() and _cache["rates"]:
        return _cache["rates"]
    try:
        r = httpx.get("https://api.frankfurter.dev/v1/latest", params={"from": "EUR"},
                      timeout=8, follow_redirects=True)
        r.raise_for_status()
        rates = r.json().get("rates", {})
        if rates:
            _cache["rates"] = rates
            _cache["day"] = _today()
            return rates
    except Exception as e:
        logger.warning(f"FX fetch falhou, a usar fallback: {e}")
    return _cache["rates"] or _FALLBACK


def to_eur(amount: float, currency: str) -> float:
    cur = (currency or "EUR").upper()
    if cur == "EUR":
        return round(float(amount), 2)
    rate = _rates().get(cur) or _FALLBACK.get(cur)
    if not rate:
        logger.warning(f"Sem taxa para {cur}, devolvo valor original")
        return round(float(amount), 2)
    return round(float(amount) / rate, 2)
