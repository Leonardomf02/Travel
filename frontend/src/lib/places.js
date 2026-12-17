import { api } from '../api';
import { CITIES } from './cities';
import { fold, rank, strictThenFuzzy } from './search';
import { countryNamePt } from './countries';
import { EXPLORE_SUGGESTIONS } from './exploreSuggestions';

// Sugestões de sítios para o planeador. Junta três fontes: as cidades da lista
// fixa, os sonhos guardados e os guias que o Explorar já gerou — assim um sítio
// recomendado no Explorar ("Baviera") entra na viagem sem se reescrever nada.

// Cidades da lista fixa e, a seguir, os países, regiões e ilhas do Explorar:
// assim "Scotland" ou "Escócia" já se sabe onde fica sem perguntar.
const CITY_SUGGESTIONS = [
  // nome PT quando há ("Edimburgo"); o EN e os outros nomes ficam nos termos
  ...CITIES.map((c) => ({
    name: c.pt || c.city,
    region: countryNamePt(c.country),
    kind: 'cidade',
    terms: [c.city, ...c.aliases],
    source: 'lista',
  })),
  ...EXPLORE_SUGGESTIONS.filter((s) => s.kind !== 'cidade').map((s) => ({
    name: s.label,
    region: s.kind === 'país' ? s.label : s.sub,
    kind: s.kind,
    terms: s.terms ? s.terms.split(/\s*[|,]\s*/).filter(Boolean) : [],
    source: 'lista',
  })),
];

let cache = null;      // sugestões do utilizador (sonhos + guias)
let inflight = null;

function normalize(place) {
  const name = (place.name || '').trim();
  if (!name) return null;
  const kind = (place.kind || '').trim().toLowerCase();
  // Um país é a sua própria zona — evita "Islândia, Europa" na etiqueta.
  const region = kind === 'país' || kind === 'pais' ? name : (place.region || '').trim() || name;
  return { name, region, kind: kind || null, terms: [], source: place.source };
}

async function fetchUserPlaces() {
  const [dreams, guides] = await Promise.all([
    api.get('/dreams').catch(() => []),
    api.get('/ai/place/guides').catch(() => []),
  ]);

  const out = [];
  const seen = new Set();
  const push = (place) => {
    const p = normalize(place);
    if (!p) return;
    const key = `${fold(p.name)}|${fold(p.region)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };

  (dreams || []).forEach((d) => push({ ...d, source: 'sonho' }));
  (guides || []).forEach((g) => push({ name: g.place, region: g.region, kind: g.kind, source: 'explorar' }));
  return out;
}

// Sonhos e guias do utilizador, procurados uma vez por sessão.
export function loadUserPlaces() {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = fetchUserPlaces()
      .then((places) => { cache = places; return places; })
      .catch(() => [])
      .finally(() => { inflight = null; });
  }
  return inflight;
}

// Invalidar quando o utilizador guarda um sonho/guia novo noutra página.
export function resetUserPlaces() {
  cache = null;
}

// Os sítios do utilizador vêm primeiro: é o que ele próprio já escolheu.
export function searchPlaces(query, { userPlaces = [], exclude = [], limit = 8 } = {}) {
  if (!fold(query)) return [];
  const taken = new Set(exclude.map((c) => `${fold(c.city)}|${fold(c.country)}`));
  // nome e sinónimos primeiro; a zona onde fica ("Itália" → cidades italianas) depois
  const rankOf = (p, fuzzy) => {
    const r = rank(query, [p.name, ...p.terms], fuzzy);
    return r !== Infinity || p.kind === 'país' ? r : rank(query, p.region, fuzzy) + 10;
  };
  const seen = new Set();
  return strictThenFuzzy([...userPlaces, ...CITY_SUGGESTIONS], rankOf)
    .filter((p) => {
      const key = `${fold(p.name)}|${fold(p.region)}`;
      if (taken.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

// Texto livre → sítio. Só resolve sozinho o que é inequívoco: um nome conhecido
// ou "Sítio, Onde fica". O resto devolve null e quem chama pergunta onde fica.
export function parsePlaceInput(text, userPlaces = []) {
  const value = text.trim();
  if (!value) return null;

  // O nome ganha aos sinónimos: os sinónimos das cidades incluem o país
  // ("Itália" está nos de Roma), e "Itália" tem de dar a Itália, não Roma.
  const all = [...userPlaces, ...CITY_SUGGESTIONS];
  const q = fold(value);
  const known =
    all.find((p) => fold(p.name) === q) ||
    all.find((p) => p.kind !== 'cidade' && p.terms.some((t) => fold(t) === q)) ||
    all.find((p) => p.terms.some((t) => fold(t) === q));
  if (known) return { city: known.name, country: known.region, kind: known.kind || undefined };

  // Sem nome exato: aceita o único sítio que bate claramente ("edinburg",
  // "edimburgh"). Com vários candidatos ao mesmo nível pergunta-se onde fica.
  if (q.length >= 4 && !value.includes(',')) {
    const score = (fuzzy) =>
      all
        .map((p) => ({ p, r: rank(value, [p.name, ...p.terms], fuzzy) }))
        .filter((x) => x.r !== Infinity)
        .sort((a, b) => a.r - b.r);
    const strict = score(false);
    const scored = strict.length ? strict : score(true);
    const best = scored[0];
    const sameName = (x) => fold(x.p.name) === fold(best.p.name) && fold(x.p.region) === fold(best.p.region);
    if (best && !scored.some((x) => x.r === best.r && !sameName(x))) {
      return { city: best.p.name, country: best.p.region, kind: best.p.kind || undefined };
    }
  }

  const [name, ...rest] = value.split(',');
  const region = rest.join(',').trim();
  if (name.trim() && region) return { city: name.trim(), country: region };
  return null;
}
