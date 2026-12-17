import { COUNTRIES, countryCode, countryNamePt } from './countries';
import { CITIES } from './cities';
import { fold, prepare, rank, searchBy, strictThenFuzzy } from './search';

// Pesquisa de destinos nos seletores de voos: aceita nomes em PT e EN, com ou
// sem acentos, cidades ("Edimburgo"), países ("Reino Unido") e regiões que não
// são países mas toda a gente procura ("Escócia", "Canárias", "Sicília").

export { fold };

// Nomes das cidades em PT (e grafias comuns), por código de aeroporto.
export const CITY_ALIASES = {
  TIA: ['Tirana'],
  EVN: ['Erevan', 'Ierevan'],
  VIE: ['Viena'],
  SZG: ['Salzburgo'],
  GYD: ['Bacu'],
  BRU: ['Bruxelas'],
  CRL: ['Bruxelas', 'Charleroi'],
  SJJ: ['Saraievo'],
  SOF: ['Sófia'],
  LCA: ['Lárnaca'],
  PFO: ['Pafos'],
  PRG: ['Praga'],
  CPH: ['Copenhaga'],
  ALY: ['Alexandria'],
  SPX: ['Cairo'],
  SSH: ['Sharm el-Sheikh'],
  TLL: ['Talin', 'Tallin'],
  HEL: ['Helsínquia'],
  RVN: ['Rovaniemi'],
  MLH: ['Basileia', 'Mulhouse', 'Friburgo'],
  LYS: ['Lião', 'Lyon'],
  MRS: ['Marselha'],
  PAR: ['Paris'],
  BVA: ['Paris'],
  ORY: ['Paris'],
  XCR: ['Paris'],
  PGF: ['Perpinhã'],
  KUT: ['Kutaisi', 'Geórgia'],
  BER: ['Berlim'],
  CGN: ['Colónia'],
  NRN: ['Düsseldorf', 'Dusseldórfia'],
  HHN: ['Francoforte', 'Frankfurt'],
  HAM: ['Hamburgo'],
  LBC: ['Lübeck', 'Hamburgo'],
  FMM: ['Memmingen', 'Munique', 'Munich', 'München'],
  FMO: ['Munster'],
  NUE: ['Nuremberga'],
  STR: ['Estugarda'],
  ATH: ['Atenas'],
  CHQ: ['Chania', 'Creta'],
  CFU: ['Corfu', 'Corfú'],
  HER: ['Heraklion', 'Creta'],
  EFL: ['Cefalónia'],
  JMK: ['Míconos', 'Mikonos'],
  RHO: ['Rodes'],
  JTR: ['Santorini', 'Santorino', 'Thira'],
  SKG: ['Salónica', 'Tessalónica'],
  ZTH: ['Zante', 'Zacinto'],
  BUD: ['Budapeste'],
  KEF: ['Reiquiavique'],
  TLV: ['Telavive', 'Tel Aviv'],
  BLQ: ['Bolonha'],
  FRL: ['Bolonha', 'Forlì', 'Ravena'],
  CTA: ['Catânia'],
  GOA: ['Génova'],
  MIL: ['Milão'],
  BGY: ['Milão', 'Bérgamo'],
  MXP: ['Milão'],
  NAP: ['Nápoles'],
  PMO: ['Palermo'],
  PEG: ['Perúgia'],
  ROM: ['Roma'],
  CIA: ['Roma'],
  FCO: ['Roma'],
  QSR: ['Salerno', 'Costa Amalfitana', 'Amalfi'],
  TRN: ['Turim'],
  VEN: ['Veneza'],
  VCE: ['Veneza'],
  TSF: ['Veneza', 'Treviso'],
  PSA: ['Pisa', 'Florença', 'Toscana'],
  AMM: ['Amã'],
  PRN: ['Pristina'],
  KUN: ['Kaunas'],
  VNO: ['Vílnius'],
  LUX: ['Luxemburgo'],
  MLA: ['Valeta', 'Valletta'],
  RMO: ['Chisinau', 'Quichinau'],
  RAK: ['Marraquexe', 'Marrakech'],
  FEZ: ['Fez', 'Fès'],
  TNG: ['Tânger'],
  TTU: ['Tetuão'],
  RBA: ['Rabat'],
  ESU: ['Essaouira', 'Mogador'],
  AMS: ['Amesterdão', 'Amsterdão'],
  NLM: ['Eindhoven', 'Maastricht'],
  SKP: ['Escópia', 'Skopje'],
  OSL: ['Oslo'],
  OOS: ['Oslo'],
  TRF: ['Oslo'],
  TOS: ['Tromsø'],
  BGO: ['Bergen'],
  GDN: ['Gdańsk', 'Danzig'],
  KRK: ['Cracóvia', 'Kraków'],
  LCJ: ['Łódź'],
  POZ: ['Poznań'],
  WSW: ['Varsóvia'],
  WAW: ['Varsóvia'],
  WMI: ['Varsóvia'],
  RDO: ['Varsóvia', 'Radom'],
  WRO: ['Breslávia', 'Wrocław'],
  LIS: ['Lisboa'],
  FNC: ['Funchal'],
  GHV: ['Braşov'],
  BBU: ['Bucareste'],
  OTP: ['Bucareste'],
  CND: ['Constança'],
  JED: ['Jidá', 'Jeddah', 'Meca'],
  BEG: ['Belgrado'],
  BTS: ['Bratislava'],
  TAT: ['Tatras'],
  LJU: ['Liubliana'],
  LEI: ['Almería'],
  OVD: ['Astúrias', 'Oviedo'],
  BCN: ['Barcelona'],
  GRO: ['Barcelona', 'Girona', 'Costa Brava'],
  REU: ['Barcelona', 'Reus', 'Tarragona'],
  CDT: ['Castellón', 'Valência'],
  LPA: ['Grã Canária', 'Gran Canária'],
  IBZ: ['Ibiza', 'Ibiça'],
  MAH: ['Minorca'],
  AGP: ['Málaga', 'Costa do Sol'],
  RMU: ['Múrcia'],
  PMI: ['Maiorca', 'Mallorca', 'Palma de Maiorca'],
  SCQ: ['Santiago de Compostela', 'Galiza'],
  SVQ: ['Sevilha'],
  TFN: ['Tenerife', 'Tenerife Norte'],
  TFS: ['Tenerife', 'Tenerife Sul'],
  VLC: ['Valência'],
  VIT: ['Vitória', 'País Basco'],
  ZAZ: ['Saragoça'],
  BIO: ['Bilbau', 'País Basco'],
  GOT: ['Gotemburgo', 'Göteborg'],
  MMX: ['Malmö'],
  STO: ['Estocolmo'],
  ARN: ['Estocolmo'],
  NYO: ['Estocolmo'],
  VST: ['Estocolmo'],
  BSL: ['Basileia'],
  ESB: ['Ancara'],
  AYT: ['Antália'],
  IST: ['Istambul'],
  DXB: ['Dubai'],
  AUH: ['Abu Dabi'],
  ABZ: ['Aberdeen'],
  BFS: ['Belfast'],
  CWL: ['Cardiff'],
  EDI: ['Edimburgo'],
  GLA: ['Glasgow', 'Glásgua'],
  PIK: ['Glasgow', 'Prestwick'],
  LON: ['Londres'],
  LGW: ['Londres', 'Gatwick'],
  LTN: ['Londres', 'Luton'],
  STN: ['Londres', 'Stansted'],
  LHR: ['Londres', 'Heathrow'],
  NQY: ['Newquay'],
  MME: ['Teesside', 'Middlesbrough'],
};

// Regiões que não são países. `codes` = aeroportos dentro da região.
export const REGIONS = [
  { name: 'Escócia', terms: ['Scotland', 'Escocia'], country: 'United Kingdom', codes: ['ABZ', 'EDI', 'GLA', 'PIK', 'INV'] },
  { name: 'Inglaterra', terms: ['England'], country: 'United Kingdom', codes: ['BHX', 'BOH', 'BRS', 'EMA', 'EXT', 'LBA', 'LPL', 'LON', 'LGW', 'LTN', 'STN', 'LHR', 'LCY', 'SEN', 'MAN', 'NCL', 'NQY', 'NWI', 'MME'] },
  { name: 'País de Gales', terms: ['Wales', 'Gales'], country: 'United Kingdom', codes: ['CWL'] },
  { name: 'Irlanda do Norte', terms: ['Northern Ireland'], country: 'United Kingdom', codes: ['BFS', 'BHD', 'LDY'] },
  { name: 'Canárias', terms: ['Canary Islands', 'Canarias', 'Ilhas Canárias'], country: 'Spain', codes: ['FUE', 'LPA', 'ACE', 'TFN', 'TFS', 'SPC'] },
  { name: 'Baleares', terms: ['Balearic Islands', 'Ilhas Baleares'], country: 'Spain', codes: ['IBZ', 'MAH', 'PMI'] },
  { name: 'Andaluzia', terms: ['Andalusia', 'Andalucia'], country: 'Spain', codes: ['AGP', 'SVQ', 'GRX', 'LEI', 'XRY'] },
  { name: 'Catalunha', terms: ['Catalonia', 'Cataluna'], country: 'Spain', codes: ['BCN', 'GRO', 'REU'] },
  { name: 'Algarve', terms: [], country: 'Portugal', codes: ['FAO'] },
  { name: 'Açores', terms: ['Azores'], country: 'Portugal', codes: ['PDL', 'TER', 'HOR'] },
  { name: 'Madeira', terms: [], country: 'Portugal', codes: ['FNC', 'PXO'] },
  { name: 'Sicília', terms: ['Sicily', 'Sicilia'], country: 'Italy', codes: ['CTA', 'CIY', 'PMO', 'TPS', 'LMP'] },
  { name: 'Sardenha', terms: ['Sardinia', 'Sardegna'], country: 'Italy', codes: ['AHO', 'CAG', 'OLB'] },
  { name: 'Toscana', terms: ['Tuscany'], country: 'Italy', codes: ['PSA', 'FLR'] },
  { name: 'Puglia', terms: ['Apúlia', 'Apulia'], country: 'Italy', codes: ['BRI', 'BDS'] },
  { name: 'Creta', terms: ['Crete', 'Kriti'], country: 'Greece', codes: ['CHQ', 'HER'] },
  { name: 'Ilhas Gregas', terms: ['Greek Islands'], country: 'Greece', codes: ['CHQ', 'CFU', 'HER', 'EFL', 'KGS', 'LXS', 'JMK', 'RHO', 'JTR', 'JSI', 'ZTH'] },
  { name: 'Córsega', terms: ['Corsica', 'Corse'], country: 'France', codes: ['FSC', 'AJA', 'BIA'] },
  { name: 'Lapónia', terms: ['Lapland', 'Laponia'], country: 'Finland', codes: ['RVN'] },
  { name: 'Baviera', terms: ['Bavaria', 'Bayern'], country: 'Germany', codes: ['FMM', 'NUE', 'MUC'] },
  { name: 'Riviera Francesa', terms: ['Côte d’Azur', "Cote d'Azur", 'French Riviera'], country: 'France', codes: ['NCE'] },
];

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

// Todos os nomes de um país: o que veio dos voos, EN, PT, oficial, nativo.
export function countryNames(name) {
  const iso = countryCode(name);
  const c = iso && COUNTRY_BY_CODE.get(iso);
  return [name, c?.name, c?.namePt, ...(c?.aliases || [])].filter(Boolean);
}

// Outros nomes de uma cidade (PT, local, grafias antigas), pela lista de cidades.
const CITY_NAMES = new Map(
  CITIES.map((c) => [`${fold(c.city)}|${countryCode(c.country) || fold(c.country)}`, c.aliases])
);
export function cityAliases(city, country) {
  return CITY_NAMES.get(`${fold(city)}|${countryCode(country) || fold(country)}`) || [];
}

// Nome da cidade em PT quando existe ("Edinburgh" → "Edimburgo").
const CITY_PT = new Map(
  CITIES.filter((c) => c.pt).map((c) => [`${fold(c.city)}|${countryCode(c.country) || fold(c.country)}`, c.pt])
);
export function cityPt(city, country) {
  if (!city) return city;
  return CITY_PT.get(`${fold(city)}|${countryCode(country) || fold(country)}`) || city;
}

// Agrupa nomes de país iguais com grafias diferentes ("Turkey"/"Türkiye") pelo
// código ISO. → [{ key, label (PT), names: [nomes originais] }]
export function groupCountries(names) {
  const groups = new Map();
  for (const name of names) {
    const key = countryCode(name) || fold(name);
    if (!groups.has(key)) groups.set(key, { key, label: countryNamePt(name), names: [] });
    groups.get(key).names.push(name);
  }
  for (const g of groups.values()) {
    // O nome do país ganha; "Escócia" também o encontra, mas atrás.
    const regions = REGIONS.filter((r) => countryCode(r.country) === g.key).flatMap((r) => [r.name, ...r.terms]);
    g.search = prepare([g.label, ...g.names.flatMap(countryNames)]);
    g.searchRegions = prepare(regions);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt'));
}

// Nome curto para chips: o PT se existir ("Edimburgo"), senão o da cidade.
export function cityShort(a) {
  return CITY_ALIASES[a.code]?.[0] || a.city_name || a.city;
}

// "Edimburgo · Edinburgh" quando há nome PT diferente do original.
export function cityLabel(a) {
  const pt = CITY_ALIASES[a.code]?.[0];
  return pt && !fold(a.city).includes(fold(pt)) ? `${pt} · ${a.city}` : a.city;
}

// Índice de pesquisa dos aeroportos (calcular uma vez por lista).
export function indexAirports(airports) {
  const regionsByCode = new Map();
  for (const r of REGIONS) {
    for (const code of r.codes) {
      if (!regionsByCode.has(code)) regionsByCode.set(code, []);
      regionsByCode.get(code).push(r.name, ...r.terms);
    }
  }
  return airports.map((a) => ({
    airport: a,
    // cidade, código e outros nomes da cidade primeiro; regiões e país atrás
    own: prepare([
      a.code,
      a.city,
      a.city_name,
      ...(a.aliases || []),
      ...(CITY_ALIASES[a.code] || []),
      ...cityAliases(a.city_name || a.city, a.country),
    ]),
    region: prepare(regionsByCode.get(a.code) || []),
    country: prepare(countryNames(a.country)),
  }));
}

// `withCountry: false` → só bate pela cidade/código/região, não pelo país
// (para "Itália" não devolver os 30 aeroportos italianos como "cidades").
export function searchAirports(index, query, { withCountry = true, fuzzy = true } = {}) {
  if (!fold(query)) return index.map((i) => i.airport);
  const scoreOf = (i, fz) => {
    let r = rank(query, i.own, fz);
    if (r === Infinity) r = rank(query, i.region, fz) + 10;
    if (r === Infinity && withCountry) r = rank(query, i.country, fz) + 20;
    return r;
  };
  const found = fuzzy ? strictThenFuzzy(index, scoreOf) : strictThenFuzzy(index, (i) => scoreOf(i, false));
  return found.map((i) => i.airport);
}

// Regiões cujo nome bate na pesquisa, só com os aeroportos que existem na lista.
export function searchRegions(airports, query, { fuzzy = true } = {}) {
  if (fold(query).length < 3) return [];
  const known = new Set(airports.map((a) => a.code));
  const found = fuzzy
    ? searchBy(query, REGIONS, (r) => [r.name, ...r.terms])
    : REGIONS.filter((r) => rank(query, [r.name, ...r.terms], false) !== Infinity);
  return found
    .map((r) => ({ ...r, codes: r.codes.filter((c) => known.has(c)) }))
    .filter((r) => r.codes.length > 0);
}

export function searchCountryGroups(groups, query, { fuzzy = true } = {}) {
  if (!fold(query)) return groups;
  const scoreOf = (g, fz) => {
    const r = rank(query, g.search, fz);
    return r !== Infinity ? r : rank(query, g.searchRegions, fz) + 10;
  };
  return fuzzy ? strictThenFuzzy(groups, scoreOf) : strictThenFuzzy(groups, (g) => scoreOf(g, false));
}
