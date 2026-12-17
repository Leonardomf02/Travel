// Pesquisa de nomes de sítios usada em toda a app. Ignora acentos e maiúsculas,
// aceita o nome em qualquer língua que esteja nos sinónimos e perdoa gralhas
// pequenas ("edimburg", "edinbrugh", "cracovia").

export const fold = (s) =>
  (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

// Distância de edição com trocas de letras vizinhas (Damerau, versão OSA).
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

// Gralhas aceites: nenhuma até 3 letras, 1 até 7, 2 a partir de 8.
const allowed = (w) => (w.length <= 3 ? 0 : w.length <= 7 ? 1 : 2);

function wordRank(w, tokens, fuzzy) {
  if (tokens.some((t) => t === w)) return 0;
  if (tokens.some((t) => t.startsWith(w))) return 1;
  // Nada de "aparece no meio": "edin" dava Medinat (Israel) e "uk" Banja Luka.
  const max = fuzzy ? allowed(w) : 0;
  if (max === 0) return Infinity;
  // a palavra escrita pode ser o início de um nome ("edimburg" → "edinburgh"),
  // mas aí só com uma gralha, senão "munchen" dava Manchester
  const hit = tokens.some(
    (t) => distance(w, t, max) <= max || (t.length > w.length && distance(w, t.slice(0, w.length), 1) <= 1)
  );
  return hit ? 2 : Infinity;
}

// Prepara os nomes de uma coisa para serem comparados muitas vezes.
export function prepare(names) {
  const list = (Array.isArray(names) ? names : [names]).flatMap((n) =>
    typeof n === 'string' ? n.split('|') : []
  );
  const full = list.map(fold).filter(Boolean);
  const tokens = [...new Set(full.flatMap(words))];
  return { full, tokens };
}

// Quanto menor, melhor. Infinity = não bate.
//   0 igual a um dos nomes · 1 um nome começa pela pesquisa · depois, palavra
//   a palavra (vale a pior): 2 igual · 3 começo de uma palavra · 4 com gralhas.
// `fuzzy: false` → só nomes certos (sem gralhas).
export function rank(query, prepared, fuzzy = true) {
  const q = fold(query);
  if (!q) return Infinity;
  const p = prepared.tokens ? prepared : prepare(prepared);
  if (p.full.includes(q)) return 0;
  if (p.full.some((n) => n.startsWith(q))) return 1;
  let worst = 0;
  for (const w of words(q)) {
    const r = wordRank(w, p.tokens, fuzzy);
    if (r === Infinity) return Infinity;
    worst = Math.max(worst, r);
  }
  return worst + 2;
}

// Corre `scoreOf(fuzzy)` primeiro sem gralhas e só se nada bater é que as
// aceita: com "escocia" a Escócia certa ganha, e não aparece também a Escópia
// (Skopje) nem a Estónia por estarem a uma letra.
export function strictThenFuzzy(items, scoreOf) {
  const run = (fuzzy) =>
    items
      .map((item, i) => ({ item, i, r: scoreOf(item, fuzzy) }))
      .filter((x) => x.r !== Infinity)
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.item);
  const strict = run(false);
  return strict.length ? strict : run(true);
}

// Filtra e ordena: os melhores primeiro e, no empate, pela ordem original.
export function searchBy(query, items, namesOf, limit = Infinity) {
  if (!fold(query)) return [];
  return strictThenFuzzy(items, (item, fuzzy) => rank(query, namesOf(item), fuzzy)).slice(0, limit);
}
