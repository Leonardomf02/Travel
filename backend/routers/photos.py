"""Fotos de sítios, via Unsplash.

A chave fica só do lado do servidor e as respostas ficam em cache na base de
dados: o tier gratuito do Unsplash dá poucos pedidos por hora e os mesmos
sítios repetem-se muito. Sem chave configurada (ou se o Unsplash falhar), o
endpoint devolve 'found: false' e o frontend usa as fontes da Wikimedia.
"""

import logging
import os
from datetime import datetime, timedelta

import httpx
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from auth import get_current_user
import models
import schemas

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/photos", tags=["photos"])

UNSPLASH_URL = "https://api.unsplash.com/search/photos"
# Sítios mudam pouco; guardamos as escolhas por bastante tempo.
CACHE_DAYS = 180
# Um "não encontrei" pode ser um limite de pedidos atingido — tenta outra vez cedo.
EMPTY_RETRY_HOURS = 12


def _key() -> str:
    return (os.getenv("UNSPLASH_ACCESS_KEY") or "").strip()


class RateLimited(Exception):
    """O Unsplash recusou por limite de pedidos — não é um 'não existe'."""


async def _search_unsplash(query: str) -> dict | None:
    """Primeira foto horizontal para o termo, ou None."""
    key = _key()
    if not key:
        return None
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            r = await client.get(
                UNSPLASH_URL,
                params={
                    "query": query,
                    "per_page": 10,
                    "orientation": "landscape",
                    "content_filter": "high",
                },
                headers={
                    "Authorization": f"Client-ID {key}",
                    "Accept-Version": "v1",
                },
            )
        if r.status_code in (403, 429):
            # Limite de pedidos por hora: não é resposta sobre este sítio.
            logger.warning("unsplash sem quota (%s) em '%s'", r.status_code, query)
            raise RateLimited()
        if r.status_code != 200:
            logger.warning("unsplash %s para '%s'", r.status_code, query)
            return None
        results = r.json().get("results") or []
        if not results:
            return None
        # A mais gostada das primeiras: a ordem por relevância mete céus e
        # texturas à frente das fotos que toda a gente reconhece do sítio.
        photo = max(results, key=lambda p: p.get("likes") or 0)
        user = photo.get("user") or {}
        return {
            "url": (photo.get("urls") or {}).get("regular"),
            "author": user.get("name"),
            "author_url": (user.get("links") or {}).get("html"),
            "download_location": (photo.get("links") or {}).get("download_location"),
        }
    except RateLimited:
        raise
    except Exception as e:
        logger.warning("unsplash falhou para '%s': %s", query, e)
        return None


async def _ping_download(location: str | None) -> None:
    """As regras do Unsplash pedem que se avise quando uma foto é usada."""
    if not location or not _key():
        return
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            await client.get(location, headers={"Authorization": f"Client-ID {_key()}"})
    except Exception:
        pass


@router.get("", response_model=schemas.PhotoResponse)
async def get_photo(
    q: str,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = (q or "").strip()[:200]
    # Sem chave não há nada a fazer nem a guardar — o frontend usa a Wikimedia.
    if not query or not _key():
        return schemas.PhotoResponse(found=False)

    row = (
        db.query(models.PhotoCache)
        .filter(models.PhotoCache.query == query)
        .first()
    )
    if row:
        fresh_until = row.created_at + timedelta(
            days=CACHE_DAYS if row.url else 0, hours=0 if row.url else EMPTY_RETRY_HOURS
        )
        if datetime.utcnow() < fresh_until:
            if not row.url:
                return schemas.PhotoResponse(found=False)
            return schemas.PhotoResponse(
                found=True, url=row.url, author=row.author, author_url=row.author_url,
                source=row.source,
            )

    try:
        photo = await _search_unsplash(query)
    except RateLimited:
        # Sem quota: devolve o que houver em cache (mesmo velho) e não grava nada.
        if row and row.url:
            return schemas.PhotoResponse(
                found=True, url=row.url, author=row.author, author_url=row.author_url,
                source=row.source,
            )
        return schemas.PhotoResponse(found=False)

    url = (photo or {}).get("url")

    if row:
        row.url = url
        row.author = (photo or {}).get("author")
        row.author_url = (photo or {}).get("author_url")
        row.source = "unsplash" if url else None
        row.created_at = datetime.utcnow()
    else:
        db.add(models.PhotoCache(
            query=query,
            url=url,
            author=(photo or {}).get("author"),
            author_url=(photo or {}).get("author_url"),
            source="unsplash" if url else None,
        ))
    db.commit()

    if not url:
        return schemas.PhotoResponse(found=False)

    await _ping_download((photo or {}).get("download_location"))
    return schemas.PhotoResponse(
        found=True,
        url=url,
        author=(photo or {}).get("author"),
        author_url=(photo or {}).get("author_url"),
        source="unsplash",
    )
