import { useState, useEffect } from 'react';
import { api } from '../api';
import {
  Globe2,
  Search,
  Loader2,
  Star,
  MapPin,
  CalendarDays,
  Lightbulb,
  Sun,
  Coins,
  Languages,
  Wallet,
  AlertCircle,
  Trash2,
  Clock,
  X,
  Camera,
  Compass,
} from 'lucide-react';

const wikiCache = new Map();

const BAD_IMAGE = /(map|locator|flag|coat|logo|seal|emblem|icon|svg|wappen|karte|plan_|_plan|location|district|orthographic|globe|wikidata|diagram|chart)/i;

// Fotos reais do Wikimedia Commons (só JPG, sem mapas/logos). Procura por
// termos em inglês — o que dá fotografias geográficas reais e relevantes.
async function fetchCommonsPhoto(query) {
  try {
    const r = await fetch(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        query
      )}&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&format=json&origin=*`
    );
    const d = await r.json();
    const pages = d?.query?.pages;
    if (!pages) return null;
    const sorted = Object.values(pages).sort((a, b) => (a.index || 999) - (b.index || 999));
    for (const p of sorted) {
      const info = p?.imageinfo?.[0];
      if (!info) continue;
      const url = info.thumburl || info.url;
      if (info.mime === 'image/jpeg' && url && !BAD_IMAGE.test(p.title || '') && !BAD_IMAGE.test(url)) {
        return url;
      }
    }
  } catch {}
  return null;
}

async function fetchWikiImage(spot, country) {
  const q = spot.image_query || `${spot.name} ${country}`;
  const cacheKey = `${q}|${country}`;
  if (wikiCache.has(cacheKey)) return wikiCache.get(cacheKey);

  let src = await fetchCommonsPhoto(q);
  // Reforça com o país se a primeira tentativa falhar.
  if (!src && !q.toLowerCase().includes(country.toLowerCase())) {
    src = await fetchCommonsPhoto(`${q} ${country}`);
  }

  wikiCache.set(cacheKey, src || null);
  return src || null;
}

function SpotImage({ spot, country }) {
  const [src, setSrc] = useState(undefined); // undefined=loading, null=none

  useEffect(() => {
    let alive = true;
    setSrc(undefined);
    fetchWikiImage(spot, country).then((url) => {
      if (alive) setSrc(url);
    });
    return () => {
      alive = false;
    };
  }, [spot.image_query, spot.name, country]);

  if (src === undefined) {
    return (
      <div className="h-40 w-full bg-slate-100 dark:bg-slate-700 flex items-center justify-center">
        <Loader2 className="w-5 h-5 text-slate-400 animate-spin" />
      </div>
    );
  }
  if (!src) {
    return (
      <div className="h-40 w-full bg-slate-100 dark:bg-slate-700 flex items-center justify-center">
        <Camera className="w-7 h-7 text-slate-300 dark:text-slate-500" />
      </div>
    );
  }
  return <img src={src} alt={spot.name} loading="lazy" className="h-40 w-full object-cover" />;
}

function AttractionCard({ spot, country }) {
  const rating = Number(spot.rating);
  return (
    <div className="rounded-2xl overflow-hidden border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm flex flex-col">
      <div className="relative">
        <SpotImage spot={spot} country={country} />
        {!Number.isNaN(rating) && (
          <span
            className={`absolute top-2 right-2 inline-flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-lg shadow-sm ${ratingClasses(rating)}`}
          >
            <Star className="w-3 h-3 fill-current" />
            {rating.toFixed(1)}
          </span>
        )}
      </div>
      <div className="p-4 flex flex-col flex-1">
        <div className="flex items-start justify-between gap-2">
          <h4 className="font-semibold text-slate-900 dark:text-white leading-tight">{spot.name}</h4>
        </div>
        {spot.city && (
          <p className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1 mt-0.5">
            <MapPin className="w-3 h-3" />
            {spot.city}
          </p>
        )}
        {spot.description && (
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">{spot.description}</p>
        )}
        {spot.category && (
          <span className="mt-3 self-start text-xs px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 capitalize">
            {spot.category}
          </span>
        )}
      </div>
    </div>
  );
}

const COUNTRIES = [
  'Montenegro', 'Croácia', 'Grécia', 'Itália', 'Espanha', 'Portugal', 'França',
  'Alemanha', 'Países Baixos', 'Bélgica', 'Suíça', 'Áustria', 'Eslovénia',
  'Bósnia e Herzegovina', 'Sérvia', 'Albânia', 'Macedónia do Norte', 'Hungria',
  'República Checa', 'Polónia', 'Eslováquia', 'Roménia', 'Bulgária', 'Reino Unido',
  'Irlanda', 'Dinamarca', 'Suécia', 'Noruega', 'Finlândia', 'Islândia', 'Estónia',
  'Letónia', 'Lituânia', 'Turquia', 'Chipre', 'Malta', 'Marrocos', 'Egito',
  'Tunísia', 'Japão', 'Tailândia', 'Vietname', 'Indonésia', 'Filipinas',
  'Singapura', 'Malásia', 'Índia', 'China', 'Coreia do Sul',
  'Emirados Árabes Unidos', 'Jordânia', 'Estados Unidos', 'Canadá', 'México',
  'Brasil', 'Argentina', 'Chile', 'Peru', 'Colômbia', 'Costa Rica', 'Cuba',
  'Austrália', 'Nova Zelândia', 'África do Sul', 'Quénia', 'Tanzânia', 'Cabo Verde',
];

const QUICK = ['Montenegro', 'Croácia', 'Grécia', 'Japão', 'Marrocos', 'Itália'];

function ratingClasses(r) {
  if (r >= 8.5) return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400';
  if (r >= 7) return 'bg-brand-100 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400';
  if (r >= 5) return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
  return 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300';
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return '';
  }
}

function Stat({ icon: Icon, label, value }) {
  if (!value) return null;
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="w-5 h-5 text-brand-500 shrink-0 mt-0.5" />
      <div>
        <p className="text-xs text-slate-400 dark:text-slate-500">{label}</p>
        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{value}</p>
      </div>
    </div>
  );
}

export default function Countries() {
  const [query, setQuery] = useState('');
  const [guide, setGuide] = useState(null); // { id, country, created_at, data }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [current, setCurrent] = useState('');

  const [saved, setSaved] = useState([]);
  const [deletingId, setDeletingId] = useState(null);

  useEffect(() => {
    api.get('/ai/country/guides').then(setSaved).catch(() => {});
  }, []);

  const explore = async (countryArg) => {
    const country = (countryArg ?? query).trim();
    if (!country || loading) return;
    setQuery(country);
    setCurrent(country);
    setLoading(true);
    setError(null);
    setGuide(null);
    try {
      const res = await api.post('/ai/country', { country });
      setGuide(res);
      setSaved((prev) => [res, ...prev.filter((g) => g.id !== res.id)]);
    } catch (e) {
      setError(e.message || 'Algo correu mal');
    } finally {
      setLoading(false);
    }
  };

  const openSaved = (g) => {
    setGuide(g);
    setCurrent(g.country);
    setQuery(g.country);
    setError(null);
    setLoading(false);
  };

  const remove = async (id, e) => {
    e?.stopPropagation();
    setDeletingId(id);
    try {
      await api.delete(`/ai/country/guides/${id}`);
      setSaved((prev) => prev.filter((g) => g.id !== id));
      if (guide?.id === id) setGuide(null);
    } catch {
      // silencioso
    } finally {
      setDeletingId(null);
    }
  };

  const data = guide?.data || null;
  const cities = (Array.isArray(data?.cities) ? data.cities : [])
    .slice()
    .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
  const funFacts = Array.isArray(data?.fun_facts) ? data.fun_facts : [];
  const attractions = cities
    .flatMap((c) =>
      (Array.isArray(c.spots) ? c.spots : []).map((s) => ({ ...s, city: c.name }))
    )
    .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
  const guideCountry = data?.country || current;
  const rd = data?.recommended_days;
  const idealDays = rd && typeof rd === 'object' ? (rd.ideal ?? rd.max ?? rd.min) : rd;
  const rangeText =
    rd && typeof rd === 'object' && rd.min && rd.max ? `${rd.min}–${rd.max} dias no total` : null;

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
          <Globe2 className="w-7 h-7 text-brand-600 dark:text-brand-400" />
          Explorar Países
        </h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          Escolhe um país e a IA diz-te quantos dias vale a pena, que cidades visitar e o que ver em cada uma.
        </p>
      </div>

      {/* Search */}
      <div className="card mb-6">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              list="countries-list"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && explore()}
              placeholder="Ex: Montenegro"
              className="input pl-10"
            />
            <datalist id="countries-list">
              {COUNTRIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <button
            onClick={() => explore()}
            disabled={loading || !query.trim()}
            className="btn-primary flex items-center justify-center gap-2 shrink-0"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Explorar
          </button>
        </div>

        <div className="flex flex-wrap gap-2 mt-3">
          {QUICK.map((c) => (
            <button
              key={c}
              onClick={() => explore(c)}
              disabled={loading}
              className="text-xs px-3 py-1.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-brand-900/30 dark:hover:text-brand-400 transition-colors disabled:opacity-50"
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {/* Guias guardados */}
      {saved.length > 0 && (
        <div className="mb-6">
          <h3 className="text-sm font-semibold text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-2">
            <Clock className="w-4 h-4" />
            Pesquisas guardadas
          </h3>
          <div className="flex flex-wrap gap-2">
            {saved.map((g) => (
              <button
                key={g.id}
                onClick={() => openSaved(g)}
                className={`group inline-flex items-center gap-2 pl-3 pr-2 py-1.5 rounded-full text-sm border transition-colors ${
                  guide?.id === g.id
                    ? 'border-brand-400 bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400 dark:border-brand-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <span className="font-medium">{g.country}</span>
                <span className="text-xs text-slate-400 dark:text-slate-500">{formatDate(g.created_at)}</span>
                <span
                  onClick={(e) => remove(g.id, e)}
                  title="Apagar"
                  className="p-1 -mr-1 rounded-full text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                >
                  {deletingId === g.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="card flex flex-col items-center justify-center py-16 text-center">
          <Loader2 className="w-8 h-8 text-brand-500 animate-spin mb-3" />
          <p className="text-slate-600 dark:text-slate-300 font-medium">A explorar {current}…</p>
          <p className="text-sm text-slate-400 dark:text-slate-500 mt-1">A IA está a montar o guia. Pode demorar uns segundos.</p>
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div className="card border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-900/20 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-red-700 dark:text-red-400">Não consegui gerar o guia</p>
            <p className="text-sm text-red-600/80 dark:text-red-400/70">{error}</p>
          </div>
        </div>
      )}

      {/* Empty */}
      {!loading && !error && !guide && (
        <div className="card flex flex-col items-center justify-center py-16 text-center">
          <Globe2 className="w-12 h-12 text-slate-300 dark:text-slate-600 mb-3" />
          <p className="text-slate-500 dark:text-slate-400">Escreve ou escolhe um país para começar a explorar.</p>
        </div>
      )}

      {/* Results */}
      {!loading && guide && data && (
        <div className="space-y-6">
          {/* Overview */}
          <div className="card">
            <div className="flex items-center gap-3 mb-2">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{data.country || current}</h2>
              {idealDays && (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold px-3 py-1 rounded-full bg-brand-100 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400">
                  <CalendarDays className="w-4 h-4" />
                  {idealDays} dias ideais
                </span>
              )}
              <button
                onClick={() => setGuide(null)}
                title="Fechar"
                className="ml-auto shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {rangeText && <p className="text-xs text-slate-400 dark:text-slate-500 mb-3">{rangeText}</p>}
            {data.summary && <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{data.summary}</p>}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-5 pt-5 border-t border-slate-100 dark:border-slate-700">
              <Stat icon={Sun} label="Melhor altura" value={data.best_time} />
              <Stat icon={Coins} label="Moeda" value={data.currency} />
              <Stat icon={Languages} label="Língua" value={data.language} />
              <Stat icon={Wallet} label="Orçamento" value={data.budget_tip} />
            </div>
          </div>

          {/* Fun facts */}
          {funFacts.length > 0 && (
            <div className="card">
              <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 mb-3">
                <Lightbulb className="w-5 h-5 text-amber-500" />
                Sabias que?
              </h3>
              <ul className="space-y-2">
                {funFacts.map((f, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm text-slate-600 dark:text-slate-300">
                    <span className="text-amber-500 mt-0.5">•</span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Atrações */}
          {attractions.length > 0 && (
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 mb-3">
                <Compass className="w-5 h-5 text-brand-500" />
                Atrações a não perder
                <span className="text-sm font-normal text-slate-400 dark:text-slate-500">
                  {attractions.length}
                </span>
              </h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {attractions.map((spot, i) => (
                  <AttractionCard key={`${spot.city}-${spot.name}-${i}`} spot={spot} country={guideCountry} />
                ))}
              </div>
            </div>
          )}

          {/* Cities */}
          {cities.length > 0 && (
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 mb-3">
                <MapPin className="w-5 h-5 text-brand-500" />
                Cidades que valem a pena
              </h3>
              <div className="grid sm:grid-cols-2 gap-4">
                {cities.map((city, i) => {
                  const rating = Number(city.rating);
                  return (
                    <div key={i} className="card flex flex-col">
                      <div className="flex items-start justify-between gap-3 mb-1">
                        <h4 className="font-semibold text-slate-900 dark:text-white">{city.name}</h4>
                        {!Number.isNaN(rating) && (
                          <span
                            className={`inline-flex items-center gap-1 text-sm font-bold px-2.5 py-1 rounded-lg shrink-0 ${ratingClasses(rating)}`}
                          >
                            <Star className="w-3.5 h-3.5 fill-current" />
                            {rating.toFixed(1)}
                          </span>
                        )}
                      </div>

                      {city.suggested_days && (
                        <p className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1 mb-2">
                          <CalendarDays className="w-3.5 h-3.5" />
                          {city.suggested_days} {city.suggested_days === 1 ? 'dia' : 'dias'}
                        </p>
                      )}

                      {city.why && (
                        <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">{city.why}</p>
                      )}

                      {Array.isArray(city.spots) && city.spots.length > 0 && (
                        <ul className="space-y-2 mt-auto pt-3 border-t border-slate-100 dark:border-slate-700">
                          {city.spots.map((spot, j) => {
                            const sr = Number(spot.rating);
                            return (
                              <li key={j} className="flex items-start gap-2">
                                <MapPin className="w-4 h-4 text-brand-400 shrink-0 mt-0.5" />
                                <div className="flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{spot.name}</p>
                                    {!Number.isNaN(sr) && (
                                      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                                        <Star className="w-3 h-3 fill-current" />
                                        {sr.toFixed(1)}
                                      </span>
                                    )}
                                  </div>
                                  {spot.description && (
                                    <p className="text-xs text-slate-500 dark:text-slate-400">{spot.description}</p>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
