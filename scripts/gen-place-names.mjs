// Gera backend/data/place_names.json a partir das listas do frontend (países e
// cidades com os nomes em PT, EN e outras grafias). O backend usa-o para saber
// que "Alemanha" e "Germany", ou "Edimburgo" e "Edinburgh", são o mesmo sítio.
//
//   node scripts/gen-place-names.mjs
import { writeFileSync } from 'fs';
import COUNTRIES from '../frontend/src/lib/countries.data.js';
import { CITIES } from '../frontend/src/lib/cities.js';

const out = {
  countries: COUNTRIES.map(([code, name, namePt, aliases]) => [code, name, namePt, aliases]),
  cities: CITIES.map((c) => [c.city, c.country, c.aliases]), // aliases: PT primeiro
};
const dest = new URL('../backend/data/place_names.json', import.meta.url);
writeFileSync(dest, JSON.stringify(out));
console.log(`place_names.json: ${out.countries.length} países, ${out.cities.length} cidades`);
