// Gera src/lib/countries.data.js a partir do dataset `world-countries`.
// Corre com `npm run gen:countries` — a lib fica em devDependencies, só os
// dados gerados é que vão para o bundle.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import countries from 'world-countries';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', 'countries.data.js');

const fold = (s) =>
  (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// Territórios sem população onde ninguém vai "de visita".
const SKIP = new Set(['BV', 'HM', 'UM', 'GS']);

const rows = countries
  .filter((c) => !SKIP.has(c.cca2))
  .map((c) => {
    const code = c.cca2.toLowerCase();
    const name = c.name.common;
    const namePt = c.translations?.por?.common || name;
    // Sinónimos pesquisáveis: grafias alternativas, nome oficial e nome nativo.
    const raw = [
      ...(c.altSpellings || []),
      c.name.official,
      c.translations?.por?.official,
      ...Object.values(c.name.nativeName || {}).flatMap((n) => [n.common, n.official]),
    ];
    const skip = new Set([fold(name), fold(namePt), code]);
    const aliases = [...new Set(raw.map(fold))].filter((a) => a.length >= 2 && !skip.has(a));
    return [code, name, namePt, aliases];
  })
  .sort((a, b) => a[1].localeCompare(b[1]));

const body = rows
  .map(([code, name, namePt, aliases]) => `  ${JSON.stringify([code, name, namePt, aliases])},`)
  .join('\n');

writeFileSync(
  OUT,
  `// GERADO por scripts/gen-countries.mjs a partir do world-countries — não editar à mão.
// Cada linha: [código ISO alpha-2, nome EN, nome PT, sinónimos pesquisáveis].
export default [
${body}
];
`
);

console.log(`${rows.length} países → ${OUT}`);
