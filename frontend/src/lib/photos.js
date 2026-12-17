// Fotos reais de sítios, das APIs da Wikimedia. A ordem das fontes é a ordem
// em que a foto costuma prestar: capa do guia do Wikivoyage, capa do artigo da
// Wikipédia e, por fim, pesquisa de ficheiros no Commons. Só JPG e sem
// mapas/bandeiras/logos — nos países a imagem do artigo é quase sempre a
// bandeira, e não é isso que se quer ver num cartão.
//
// Uma página destas pede dezenas de fotos ao mesmo tempo e a Wikimedia corta a
// torneira a quem dispara tudo de uma vez. Por isso: os pedidos por título
// exato vão todos juntos num só pedido (a API aceita dezenas de títulos), as
// pesquisas — que não se podem juntar — passam por uma fila estreita, e o que
// já se descobriu fica guardado no browser.
import { COUNTRIES, countryCode } from './countries.js';
import { api } from '../api';

const BATCH_WAIT_MS = 60; // janela para juntar títulos num só pedido
const BATCH_MAX = 40;
const MAX_PARALLEL_SEARCHES = 3;
const COOLDOWN_MS = 4000; // pausa depois de a API se queixar
const CACHE_KEY = 'placePhotos.v1';
const CACHE_TTL = 30 * 24 * 3600 * 1000;
const CACHE_MAX = 600;

const BAD_IMAGE =
  /(map|locator|flag|coat|logo|seal|emblem|icon|svg|wappen|karte|plan_|_plan|location|district|orthographic|globe|wikidata|diagram|chart|letter|manuscript|document|poster|stamp|book|cover|portrait)/i;

const ok = (url) => !!url && /\.jpe?g$/i.test(url.split('?')[0]) && !BAD_IMAGE.test(url);

const WIKIVOYAGE = 'en.wikivoyage.org';
const WIKIPEDIA_EN = 'en.wikipedia.org';
const WIKIPEDIA_PT = 'pt.wikipedia.org';

const API = (host, params) =>
  `https://${host}/w/api.php?action=query&format=json&origin=*&${params}`;

const PAGE_IMAGE = 'prop=pageimages&piprop=thumbnail&pithumbsize=800';

/* ── Cache (memória + localStorage) ─────────────────────────── */

const cache = new Map(
  (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      const fresh = Date.now() - CACHE_TTL;
      return Object.entries(raw).filter(([, v]) => v && v.t > fresh);
    } catch {
      return [];
    }
  })()
);

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const entries = [...cache.entries()].slice(-CACHE_MAX);
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // sem espaço ou modo privado — a cache em memória chega
    }
  }, 500);
}

/* ── Rede: recuo a 429 + fila para as pesquisas ─────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pausedUntil = 0;

async function getJson(url) {
  const wait = pausedUntil - Date.now();
  if (wait > 0) await sleep(wait);
  try {
    const res = await fetch(url);
    if (res.status === 429) {
      pausedUntil = Date.now() + COOLDOWN_MS;
      return null;
    }
    return await res.json();
  } catch {
    return null;
  }
}

const searchQueue = [];
let searchesRunning = 0;

function pumpSearches() {
  while (searchesRunning < MAX_PARALLEL_SEARCHES && searchQueue.length) {
    const job = searchQueue.shift();
    searchesRunning += 1;
    Promise.resolve()
      .then(job.run)
      .then(job.resolve, () => job.resolve(null))
      .finally(() => {
        searchesRunning -= 1;
        pumpSearches();
      });
  }
}

const queueSearch = (run) =>
  new Promise((resolve) => {
    searchQueue.push({ run, resolve });
    pumpSearches();
  });

/* ── Imagem de capa por título exato (em lote) ──────────────── */

const batches = new Map(); // host → { pending: Map<título, resolvers>, timer }

async function flushBatch(host) {
  const batch = batches.get(host);
  if (!batch || batch.pending.size === 0) return;
  clearTimeout(batch.timer);
  batch.timer = null;
  const pending = batch.pending;
  batch.pending = new Map();

  const titles = [...pending.keys()];
  const data = await getJson(
    API(host, `${PAGE_IMAGE}&redirects=1&titles=${encodeURIComponent(titles.join('|'))}`)
  );

  // A API normaliza e segue redirects, por isso o título devolvido pode não ser
  // o que pedimos — estes mapas levam de um ao outro.
  const alias = new Map();
  for (const { from, to } of [
    ...(data?.query?.normalized || []),
    ...(data?.query?.redirects || []),
  ]) {
    alias.set(from, to);
  }
  const byTitle = new Map(Object.values(data?.query?.pages || {}).map((p) => [p.title, p]));
  const finalTitle = (t) => {
    let cur = t;
    for (let i = 0; i < 4 && alias.has(cur); i += 1) cur = alias.get(cur);
    return cur;
  };

  for (const [title, resolvers] of pending) {
    const page = byTitle.get(finalTitle(title));
    const url =
      page && page.missing === undefined && ok(page.thumbnail?.source)
        ? page.thumbnail.source
        : null;
    resolvers.forEach((resolve) => resolve(url));
  }
}

function pageImage(host, title) {
  return new Promise((resolve) => {
    let batch = batches.get(host);
    if (!batch) {
      batch = { pending: new Map(), timer: null };
      batches.set(host, batch);
    }
    const resolvers = batch.pending.get(title) || [];
    resolvers.push(resolve);
    batch.pending.set(title, resolvers);

    if (batch.pending.size >= BATCH_MAX) flushBatch(host);
    else if (!batch.timer) batch.timer = setTimeout(() => flushBatch(host), BATCH_WAIT_MS);
  });
}

/* ── Fontes que precisam de pesquisa (uma a uma) ────────────── */

const searchPageImage = (host, query) =>
  queueSearch(async () => {
    const pages = (
      await getJson(
        API(host, `${PAGE_IMAGE}&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=3`)
      )
    )?.query?.pages;
    if (!pages) return null;
    for (const p of Object.values(pages).sort((a, b) => (a.index || 999) - (b.index || 999))) {
      if (p.missing === undefined && ok(p?.thumbnail?.source)) return p.thumbnail.source;
    }
    return null;
  });

const searchCommons = (query) =>
  queueSearch(async () => {
    const pages = (
      await getJson(
        `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
          query
        )}&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&format=json&origin=*`
      )
    )?.query?.pages;
    if (!pages) return null;
    for (const p of Object.values(pages).sort((a, b) => (a.index || 999) - (b.index || 999))) {
      const info = p?.imageinfo?.[0];
      const url = info?.thumburl || info?.url;
      if (info?.mime === 'image/jpeg' && ok(url) && !BAD_IMAGE.test(p.title || '')) return url;
    }
    return null;
  });

/* ── Resolução ──────────────────────────────────────────────── */

// Nome inglês do sítio: os guias da IA vêm em português ("Lapónia", "Japão") e
// com esses nomes as fontes devolvem lixo. Os países saem da nossa lista (sem
// pedido nenhum); o resto vem do link interlínguas do artigo português.
async function englishName(q) {
  const code = countryCode(q);
  if (code) return COUNTRIES.find((c) => c.code === code)?.name || null;
  if (!/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(q)) return null; // já parece inglês

  const pages = (
    await queueSearch(() =>
      getJson(API(WIKIPEDIA_PT, `prop=langlinks&lllang=en&titles=${encodeURIComponent(q)}&redirects=1`))
    )
  )?.query?.pages;
  const page = pages && Object.values(pages)[0];
  return page?.langlinks?.[0]?.['*'] || null;
}

// Unsplash, através do nosso backend (é lá que está a chave e a cache).
const unsplash = (query) =>
  queueSearch(async () => {
    try {
      const r = await api.get(`/photos?q=${encodeURIComponent(query)}`);
      return r?.found && r.url
        ? { url: r.url, author: r.author, authorUrl: r.author_url, source: r.source }
        : null;
    } catch {
      return null;
    }
  });

// Artigos do Wikivoyage que são temas, não destinos — não servem de nome de sítio.
const TOPIC_ARTICLE =
  /\b(culture|cuisine|food|history|rail|travel|language|festival|music|architecture|religion|sport|hiking|driving|itinerary|shopping|people)\b/i;

// Como é que um guia de viagens chama este sítio. "Sápmi" (o nome que a
// Wikipédia portuguesa dá à Lapónia) não diz nada a um banco de fotos;
// "Lapland" diz.
async function travelTitle(query) {
  const pages = (
    await queueSearch(() =>
      getJson(
        API(WIKIVOYAGE, `generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=4`)
      )
    )
  )?.query?.pages;
  if (!pages) return null;
  for (const p of Object.values(pages).sort((a, b) => (a.index || 999) - (b.index || 999))) {
    const title = (p.title || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (title && !TOPIC_ARTICLE.test(title)) return title;
  }
  return null;
}

async function lookup(q, context) {
  const name = (await englishName(q)) || q;
  const withContext =
    context && !name.toLowerCase().includes(context.toLowerCase()) ? `${name} ${context}` : null;

  // O Unsplash é o que dá fotos de destino a sério; a Wikimedia entra quando
  // ele não tem nada (ou quando não há chave configurada).
  const steps = [
    () => unsplash(name),
    async () => {
      const alt = await travelTitle(name);
      return alt && alt.toLowerCase() !== name.toLowerCase() ? unsplash(alt) : null;
    },
    () => pageImage(WIKIVOYAGE, name),
    () => pageImage(WIKIPEDIA_EN, name),
    () => searchCommons(name),
    () => (withContext ? searchCommons(withContext) : null),
    () => searchPageImage(WIKIVOYAGE, name),
    () => searchPageImage(WIKIPEDIA_EN, name),
    () => pageImage(WIKIPEDIA_PT, q),
  ];

  for (const step of steps) {
    const found = await step();
    if (found) return typeof found === 'string' ? { url: found } : found;
  }
  return null;
}

// Devolve { url, author?, authorUrl?, source? } ou null.
// `context` (país/zona) só é usado se as tentativas com o termo sozinho falharem.
export async function fetchPlacePhoto(query, context = '') {
  const q = (query || '').trim();
  if (!q) return null;

  const key = `${q}|${context}`;
  const hit = cache.get(key);
  if (hit) return hit.photo;

  const photo = await lookup(q, context);
  // Só guardamos o que resolveu: um falhanço pode ter sido a API a recusar.
  if (photo) {
    cache.set(key, { photo, t: Date.now() });
    persist();
  }
  return photo;
}
