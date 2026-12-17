import { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import PlacePhoto from '../components/PlacePhoto';
import DreamButton from '../components/DreamButton';
import Flag from '../components/Flag';
import { countryCode } from '../lib/countries';
import { EXPLORE_SUGGESTIONS } from '../lib/exploreSuggestions';
import Autocomplete from '../components/Autocomplete';
import {
  Compass,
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
} from 'lucide-react';

const QUICK = ['Lapland', 'Dolomitas', 'Açores', 'Patagónia', 'Montenegro', 'Japão'];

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

// Os guias antigos guardavam as zonas em "cities"; os novos usam "areas".
function guideAreas(data) {
  const list = Array.isArray(data?.areas) ? data.areas : data?.cities;
  return Array.isArray(list) ? list : [];
}

function AttractionCard({ spot, place }) {
  const rating = Number(spot.rating);
  return (
    <div className="rounded-2xl overflow-hidden border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm flex flex-col">
      <div className="relative">
        <PlacePhoto
          query={spot.image_query || `${spot.name} ${place}`}
          context={place}
          alt={spot.name}
          className="h-40 w-full"
        />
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
        <h4 className="font-semibold text-slate-900 dark:text-white leading-tight">{spot.name}</h4>
        {spot.area && (
          <p className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1 mt-0.5">
            <MapPin className="w-3 h-3" />
            {spot.area}
          </p>
        )}
        {spot.description && (
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">{spot.description}</p>
        )}
        <div className="flex items-center gap-2 mt-3 flex-wrap">
          {spot.category && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 capitalize">
              {spot.category}
            </span>
          )}
          <DreamButton
            className="ml-auto"
            place={{
              name: spot.name,
              region: place,
              kind: 'spot',
              image_query: spot.image_query || null,
            }}
          />
        </div>
      </div>
    </div>
  );
}

function FilterChip({ label, count, active, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`text-xs px-3 py-1.5 rounded-full transition-colors flex items-center gap-1.5 ${
        active
          ? 'bg-brand-600 text-white'
          : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-brand-900/30 dark:hover:text-brand-400'
      }`}
    >
      {label}
      <span className={active ? 'text-white/70' : 'text-slate-400 dark:text-slate-500'}>{count}</span>
    </button>
  );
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

export default function Explore() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [guide, setGuide] = useState(null); // { id, place, kind, region, created_at, data }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [current, setCurrent] = useState('');

  const [saved, setSaved] = useState([]);
  const [deletingId, setDeletingId] = useState(null);
  const [areaFilter, setAreaFilter] = useState(null); // zona escolhida nas atrações
  const pending = useRef(searchParams.get('place') || '');

  const explore = async (placeArg) => {
    const place = (placeArg ?? query).trim();
    if (!place || loading) return;
    setQuery(place);
    setCurrent(place);
    setLoading(true);
    setError(null);
    setGuide(null);
    try {
      const res = await api.post('/ai/place', { place });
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
    setCurrent(g.place);
    setQuery(g.place);
    setError(null);
    setLoading(false);
  };

  // Sem isto, o filtro de uma zona de Berlim ficava activo ao abrir o guia de
  // Roma e a lista aparecia vazia.
  useEffect(() => {
    setAreaFilter(null);
  }, [guide?.id]);

  // Vindo dos Guardados (?place=…): reaproveita o guia já gerado se existir,
  // senão gera um novo — sem gastar uma chamada à IA à toa.
  useEffect(() => {
    api
      .get('/ai/place/guides')
      .then((guides) => {
        setSaved(guides);
        const wanted = pending.current;
        if (!wanted) return;
        pending.current = '';
        setSearchParams({}, { replace: true });
        const match = guides.find(
          (g) => (g.place || '').toLowerCase() === wanted.toLowerCase()
        );
        if (match) openSaved(match);
        else explore(wanted);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remove = async (id, e) => {
    e?.stopPropagation();
    setDeletingId(id);
    try {
      await api.delete(`/ai/place/guides/${id}`);
      setSaved((prev) => prev.filter((g) => g.id !== id));
      if (guide?.id === id) setGuide(null);
    } catch {
      // silencioso
    } finally {
      setDeletingId(null);
    }
  };

  // Os guias já gerados aparecem primeiro: abrem sem gastar uma chamada à IA.
  const suggestions = useMemo(
    () => [...saved.map((g) => ({ label: g.place, sub: 'guia guardado', subSearch: false, terms: g.region || '', guide: g })), ...EXPLORE_SUGGESTIONS],
    [saved]
  );

  const data = guide?.data || null;
  const areas = guideAreas(data)
    .slice()
    .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
  const funFacts = Array.isArray(data?.fun_facts) ? data.fun_facts : [];
  const attractions = areas
    .flatMap((a) => (Array.isArray(a.spots) ? a.spots : []).map((s) => ({ ...s, area: a.name })))
    .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
  // Numa cidade grande saem 40+ atrações de uma vez; os chips deixam ver só as
  // de uma zona sem perder a ordenação por nota.
  const areaCounts = areas
    .map((a) => ({ name: a.name, count: (Array.isArray(a.spots) ? a.spots : []).length }))
    .filter((a) => a.name && a.count > 0);
  const shownAttractions = areaFilter
    ? attractions.filter((s) => s.area === areaFilter)
    : attractions;
  const placeName = data?.place || data?.country || guide?.place || current;
  const placeRegion = data?.region || guide?.region || '';
  const placeKind = data?.kind || guide?.kind || '';
  // Bandeira só quando o sítio explorado é (ou pertence a) um país conhecido.
  const flagCountry = [data?.country, placeName, placeRegion].find((c) => countryCode(c)) || null;
  const rd = data?.recommended_days;
  const idealDays = rd && typeof rd === 'object' ? (rd.ideal ?? rd.max ?? rd.min) : rd;
  const rangeText =
    rd && typeof rd === 'object' && rd.min && rd.max ? `${rd.min} a ${rd.max} dias no total` : null;

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
          <Compass className="w-7 h-7 text-brand-600 dark:text-brand-400" />
          Explorar
        </h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          Quantos dias precisas, que zonas visitar e o que ver em cada uma.
        </p>
      </div>

      {/* Search */}
      <div className="card mb-6">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
            <Autocomplete
              value={query}
              onChange={setQuery}
              onPick={(s) => (s.guide ? openSaved(s.guide) : explore(s.label))}
              onSubmit={(v) => v.trim() && explore(v)}
              suggestions={suggestions}
              hideExact={false}
              placeholder="Ex: Escócia, Lapland, Dolomitas, Montenegro…"
              className="input pl-10"
            />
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
                <span className="font-medium">{g.place}</span>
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
          <Compass className="w-12 h-12 text-slate-300 dark:text-slate-600 mb-3" />
          <p className="text-slate-500 dark:text-slate-400">
            Escreve um país, região, ilha ou cidade.
          </p>
        </div>
      )}

      {/* Results */}
      {!loading && guide && data && (
        <div className="space-y-6">
          {/* Overview */}
          <div className="card overflow-hidden">
            <div className="relative -mx-6 -mt-6 mb-5">
              <PlacePhoto
                query={placeName}
                context={placeRegion || data?.country || ''}
                alt={placeName}
                className="h-44 sm:h-56 w-full"
              />
              {flagCountry && (
                <Flag country={flagCountry} className="absolute bottom-3 left-3 w-10 h-7" />
              )}
            </div>
            <div className="flex items-center gap-3 mb-2 flex-wrap">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{placeName}</h2>
              {placeKind && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 capitalize">
                  {placeKind}
                </span>
              )}
              {idealDays && (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold px-3 py-1 rounded-full bg-brand-100 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400">
                  <CalendarDays className="w-4 h-4" />
                  {idealDays} dias ideais
                </span>
              )}
              <div className="ml-auto flex items-center gap-2">
                <DreamButton
                  place={{
                    name: placeName,
                    region: placeRegion || null,
                    kind: placeKind || null,
                  }}
                />
                <button
                  onClick={() => setGuide(null)}
                  title="Fechar"
                  className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-700 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {placeRegion && (
              <p className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1 mb-2">
                <MapPin className="w-3 h-3" />
                {placeRegion}
              </p>
            )}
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
                  {areaFilter ? `${shownAttractions.length} de ${attractions.length}` : attractions.length}
                </span>
              </h3>

              {areaCounts.length > 1 && (
                <div className="flex flex-wrap gap-2 mb-4">
                  <FilterChip
                    label="Todas"
                    count={attractions.length}
                    active={!areaFilter}
                    onClick={() => setAreaFilter(null)}
                  />
                  {areaCounts.map((a) => (
                    <FilterChip
                      key={a.name}
                      label={a.name}
                      count={a.count}
                      active={areaFilter === a.name}
                      onClick={() => setAreaFilter(areaFilter === a.name ? null : a.name)}
                    />
                  ))}
                </div>
              )}

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {shownAttractions.map((spot, i) => (
                  <AttractionCard key={`${spot.area}-${spot.name}-${i}`} spot={spot} place={placeName} />
                ))}
              </div>
            </div>
          )}

          {/* Zonas */}
          {areas.length > 0 && (
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 mb-3">
                <MapPin className="w-5 h-5 text-brand-500" />
                Zonas que valem a pena
              </h3>
              <div className="grid sm:grid-cols-2 gap-4">
                {areas.map((area, i) => {
                  const rating = Number(area.rating);
                  return (
                    <div key={i} className="card flex flex-col overflow-hidden">
                      <div className="-mx-6 -mt-6 mb-4">
                        <PlacePhoto
                          query={area.image_query || area.name}
                          context={placeName}
                          alt={area.name}
                          className="h-36 w-full"
                        />
                      </div>
                      <div className="flex items-start justify-between gap-3 mb-1">
                        <h4 className="font-semibold text-slate-900 dark:text-white">{area.name}</h4>
                        {!Number.isNaN(rating) && (
                          <span
                            className={`inline-flex items-center gap-1 text-sm font-bold px-2.5 py-1 rounded-lg shrink-0 ${ratingClasses(rating)}`}
                          >
                            <Star className="w-3.5 h-3.5 fill-current" />
                            {rating.toFixed(1)}
                          </span>
                        )}
                      </div>

                      {area.suggested_days && (
                        <p className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1 mb-2">
                          <CalendarDays className="w-3.5 h-3.5" />
                          {area.suggested_days} {area.suggested_days === 1 ? 'dia' : 'dias'}
                        </p>
                      )}

                      {area.why && (
                        <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">{area.why}</p>
                      )}

                      <DreamButton
                        className="self-start mb-3"
                        place={{ name: area.name, region: placeName, kind: 'zona' }}
                      />

                      {Array.isArray(area.spots) && area.spots.length > 0 && (
                        <ul className="space-y-2 mt-auto pt-3 border-t border-slate-100 dark:border-slate-700">
                          {area.spots.map((spot, j) => {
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
