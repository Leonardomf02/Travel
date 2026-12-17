import { COUNTRIES, countryNamePt } from './countries';
import { CITIES } from './cities';
import { REGIONS } from './destinations';

// Sugestões do Explorar: regiões, ilhas e zonas naturais (o ponto de poder
// pesquisar "Lapland"), países e cidades. Mostradas em PT; os `terms` guardam os
// nomes em inglês e outras grafias, para "Scotland" encontrar a Escócia.
// Formato do Autocomplete: { label, sub, terms }.

const PLACES = [
  ['Escócia', 'Reino Unido', 'Scotland'],
  ['Highlands da Escócia', 'Escócia', 'Scottish Highlands, Scotland, Highlands'],
  ['Ilha de Skye', 'Escócia', 'Isle of Skye, Skye, Scotland'],
  ['Inglaterra', 'Reino Unido', 'England'],
  ['País de Gales', 'Reino Unido', 'Wales'],
  ['Irlanda do Norte', 'Reino Unido', 'Northern Ireland'],
  ['Cornualha', 'Inglaterra', 'Cornwall'],
  ['Cotswolds', 'Inglaterra', ''],
  ['Lake District', 'Inglaterra', 'Distrito dos Lagos'],
  ['Lapónia', 'Finlândia · Suécia · Noruega', 'Lapland, Laponia, Lappi'],
  ['Dolomitas', 'Itália', 'Dolomites, Dolomiti'],
  ['Toscana', 'Itália', 'Tuscany'],
  ['Cinque Terre', 'Itália', ''],
  ['Costa Amalfitana', 'Itália', 'Amalfi Coast, Amalfi'],
  ['Sicília', 'Itália', 'Sicily, Sicilia'],
  ['Sardenha', 'Itália', 'Sardinia, Sardegna'],
  ['Puglia', 'Itália', 'Apúlia, Apulia'],
  ['Lago de Como', 'Itália', 'Lake Como'],
  ['Provença', 'França', 'Provence'],
  ['Côte d’Azur', 'França', "Riviera Francesa, French Riviera, Cote d'Azur"],
  ['Normandia', 'França', 'Normandy, Normandie'],
  ['Bretanha', 'França', 'Brittany, Bretagne'],
  ['Alsácia', 'França', 'Alsace'],
  ['Córsega', 'França', 'Corsica, Corse'],
  ['Vale do Loire', 'França', 'Loire Valley'],
  ['Andaluzia', 'Espanha', 'Andalusia, Andalucia'],
  ['Catalunha', 'Espanha', 'Catalonia, Cataluna'],
  ['País Basco', 'Espanha', 'Basque Country, Euskadi'],
  ['Galiza', 'Espanha', 'Galicia'],
  ['Canárias', 'Espanha', 'Canary Islands, Canarias'],
  ['Baleares', 'Espanha', 'Balearic Islands, Maiorca, Ibiza, Menorca'],
  ['Algarve', 'Portugal', ''],
  ['Açores', 'Portugal', 'Azores'],
  ['Madeira', 'Portugal', ''],
  ['Douro', 'Portugal', 'Vale do Douro, Douro Valley'],
  ['Alentejo', 'Portugal', ''],
  ['Gerês', 'Portugal', 'Peneda-Gerês'],
  ['Baviera', 'Alemanha', 'Bavaria, Bayern'],
  ['Floresta Negra', 'Alemanha', 'Black Forest, Schwarzwald'],
  ['Tirol', 'Áustria', 'Tyrol'],
  ['Alpes Suíços', 'Suíça', 'Swiss Alps'],
  ['Ilhas Lofoten', 'Noruega', 'Lofoten'],
  ['Fiordes da Noruega', 'Noruega', 'Norwegian Fjords, Fjords'],
  ['Ilhas Faroé', 'Dinamarca', 'Faroe Islands, Faroes'],
  ['Transilvânia', 'Roménia', 'Transylvania'],
  ['Creta', 'Grécia', 'Crete, Kriti'],
  ['Santorini', 'Grécia', 'Santorino, Thira'],
  ['Ilhas Gregas', 'Grécia', 'Greek Islands, Cíclades, Cyclades'],
  ['Capadócia', 'Turquia', 'Cappadocia'],
  ['Costa Dálmata', 'Croácia', 'Dalmatia, Dalmácia'],
  ['Ístria', 'Croácia', 'Istria'],
  ['Patagónia', 'Argentina · Chile', 'Patagonia'],
  ['Bali', 'Indonésia', ''],
  ['Banff', 'Canadá', 'Banff National Park'],
  ['Islândia do Sul', 'Islândia', 'South Iceland'],
  ['Saara', 'Marrocos', 'Sahara'],
];

const fold = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function build() {
  const out = [];
  const seen = new Set();
  const add = (label, sub, terms, kind) => {
    const key = fold(label);
    if (seen.has(key)) return;
    seen.add(key);
    // "país" é o tipo, não um sítio: não entra na pesquisa
    out.push({ label, sub, kind, subSearch: kind !== 'país', terms: terms.filter(Boolean).join(' | ') });
  };

  for (const [label, sub, terms] of PLACES) add(label, sub, [terms], 'região');
  for (const r of REGIONS) add(r.name, countryNamePt(r.country), r.terms, 'região');
  for (const c of COUNTRIES) add(c.namePt, 'país', [c.name, ...c.aliases], 'país');
  for (const c of CITIES) {
    add(c.pt || c.city, countryNamePt(c.country), [c.city, ...c.aliases], 'cidade');
  }
  return out;
}

export const EXPLORE_SUGGESTIONS = build();

// Só países e regiões: para perguntas do tipo "onde fica?".
export const REGION_SUGGESTIONS = EXPLORE_SUGGESTIONS.filter((s) => s.kind !== 'cidade');
