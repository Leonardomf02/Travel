"""Nomes de sítios em várias línguas → uma chave só, para comparar.

Os voos chegam com nomes em inglês ("Germany", "Edinburgh"), mas o utilizador
pode ter escrito "Alemanha" ou "Edimburgo" nos visitados ou numa viagem. Sem
isto o filtro de visitados não os reconhecia como o mesmo sítio.

Os dados vêm de data/place_names.json, gerado a partir das listas do frontend
(node scripts/gen-place-names.mjs).
"""
import json
import unicodedata
from pathlib import Path


def fold(s: str | None) -> str:
    s = unicodedata.normalize("NFD", s or "")
    return "".join(c for c in s if unicodedata.category(c) != "Mn").lower().strip()


_DATA = json.loads((Path(__file__).parent / "data" / "place_names.json").read_text(encoding="utf-8"))

_COUNTRY: dict[str, str] = {}   # qualquer nome dobrado -> código ISO
for code, name, name_pt, aliases in _DATA["countries"]:
    for n in [name, name_pt, *aliases]:
        _COUNTRY.setdefault(fold(n), code)
# Nomes que as companhias usam e o dataset não conhece como sinónimo.
for n, code in {
    "czech republic": "cz", "turkey": "tr", "turkiye": "tr", "macedonia": "mk",
    "bosnia & herzegovina": "ba", "bosnia-herzegovina": "ba", "holy see": "va",
    "vaticano": "va", "holanda": "nl", "england": "gb", "scotland": "gb", "wales": "gb",
    "escocia": "gb", "inglaterra": "gb", "pais de gales": "gb",
}.items():
    _COUNTRY[n] = code

_CITY: dict[str, str] = {}      # qualquer nome dobrado -> nome EN dobrado
for city, _country, aliases in _DATA["cities"]:
    for n in [city, *aliases]:
        _CITY.setdefault(fold(n), fold(city))


def country_key(name: str | None) -> str:
    """Código ISO do país (minúsculas), ou o nome dobrado se não o conhecermos."""
    f = fold(name)
    return _COUNTRY.get(f, f)


def city_key(name: str | None) -> str:
    """Nome EN da cidade, dobrado ("Edimburgo" → "edinburgh")."""
    f = fold(name)
    return _CITY.get(f, f)
