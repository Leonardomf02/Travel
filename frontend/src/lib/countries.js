import DATA from './countries.data.js';

// Países do mundo (ISO 3166-1 alpha-2), gerados do dataset `world-countries`
// por scripts/gen-countries.mjs. Servem para as bandeiras e para as sugestões
// de país nos Sítios Visitados — incluem sítios sem aeroporto, como o Vaticano.

// [{ code, name (EN), namePt, aliases }], por ordem alfabética. Os `aliases`
// (grafias alternativas, nome oficial, nome nativo) servem para pesquisar.
export const COUNTRIES = DATA.map(([code, name, namePt, aliases]) => ({
  code,
  name,
  namePt,
  aliases,
}));

const fold = (s) =>
  (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// Nomes que os dados de voos (Ryanair/Wizz) usam e que o dataset não conhece
// como sinónimo.
const APP_ALIASES = {
  'czech republic': 'cz',
  turkey: 'tr',
  vaticano: 'va',
  'holy see': 'va',
  macedonia: 'mk',
  'bosnia & herzegovina': 'ba',
  'bosnia-herzegovina': 'ba',
  england: 'gb',
  scotland: 'gb',
  wales: 'gb',
};

const BY_NAME = (() => {
  const map = new Map();
  for (const [code, name, namePt, aliases] of DATA) {
    map.set(fold(name), code);
    map.set(fold(namePt), code);
    for (const a of aliases) if (!map.has(a)) map.set(a, code);
  }
  // Os aliases da app mandam sobre os do dataset (ex: "Macedonia" → mk).
  for (const [name, code] of Object.entries(APP_ALIASES)) map.set(fold(name), code);
  return map;
})();

// Nome de país (EN, PT, oficial ou nativo, com ou sem acentos) → código ISO.
export function countryCode(country) {
  if (!country) return null;
  return BY_NAME.get(fold(country)) || null;
}

const PT_BY_CODE = new Map(DATA.map(([code, , namePt]) => [code, namePt]));

// Nome de país em PT. O que não é um país (uma região, uma zona) volta como veio.
export function countryNamePt(country) {
  const code = countryCode(country);
  return (code && PT_BY_CODE.get(code)) || country || '';
}
