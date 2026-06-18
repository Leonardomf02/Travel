import { useState, useEffect, useRef, useMemo } from 'react';
import { api } from '../api';
import MonthPicker, { monthsRange } from '../components/MonthPicker';
import CountryPicker from '../components/CountryPicker';
import Autocomplete from '../components/Autocomplete';
import FlightLeg from '../components/FlightLeg';
import Flag from '../components/Flag';
import {
  BellRing,
  Search,
  Loader2,
  ExternalLink,
  MapPin,
  TrendingDown,
  Plane,
  Sparkles,
  Calendar,
  Globe,
  EyeOff,
  Zap,
  BarChart3,
  X,
} from 'lucide-react';

const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' }) : '';

const airlineLabel = (out, ret) => {
  const o = (out || '').trim();
  const r = (ret || '').trim();
  if (!o && !r) return '';
  if (!r || o === r) return o || r;
  return `${o} + ${r}`;
};

// Meses pré-selecionados por defeito: o atual + o seguinte.
const defaultMonths = () => {
  const now = new Date();
  const k = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return [k(now), k(new Date(now.getFullYear(), now.getMonth() + 1, 1))];
};

// O que esconder dos resultados consoante o que já visitaste.
const VISITED_FILTERS = [
  { value: 'off', label: 'Mostrar tudo' },
  { value: 'city', label: 'Evitar cidades' },
  { value: 'country', label: 'Evitar países' },
];

const TABS = [
  { value: 'best', label: 'Melhores', icon: Sparkles },
  { value: 'deals', label: 'Deals', icon: BellRing },
  { value: 'prices', label: 'Preços', icon: BarChart3 },
];

// Posição do preço atual entre o mínimo e o máximo, com marca da média.
function PriceBar({ min, max, avg, current }) {
  const span = max - min;
  const clamp = (v) => Math.max(0, Math.min(100, v));
  const curPct = span > 0 ? clamp(((current - min) / span) * 100) : 0;
  const avgPct = span > 0 ? clamp(((avg - min) / span) * 100) : 50;
  return (
    <div className="mt-3">
      <div className="relative h-1.5 rounded-full bg-gradient-to-r from-emerald-400 via-amber-300 to-rose-400">
        <div
          className="absolute top-1/2 -translate-y-1/2 w-0.5 h-3 rounded bg-slate-500/60 dark:bg-slate-200/50"
          style={{ left: `${avgPct}%` }}
          title="Preço médio"
        />
        <div
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white border-2 border-slate-700 dark:border-white shadow"
          style={{ left: `${curPct}%` }}
          title="Preço atual"
        />
      </div>
      <div className="flex justify-between text-[10px] text-slate-400 dark:text-slate-500 mt-1 tabular-nums">
        <span>mín €{min.toFixed(0)}</span>
        <span>máx €{max.toFixed(0)}</span>
      </div>
    </div>
  );
}

function DealCard({ d }) {
  const saving =
    d.baseline_median != null ? Math.max(0, d.baseline_median - d.price) : null;
  return (
    <div className={`card !p-4 sm:!p-5 transition-all ${!d.seen ? 'ring-1 ring-brand-200 dark:ring-brand-800' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Flag country={d.dest_country} className="w-9 h-7 mt-0.5" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                {d.dest_city || d.destination}
              </h3>
              {!d.seen && (
                <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-brand-600 text-white">
                  Novo
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-1 flex-wrap">
              <span>{d.dest_country}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">{d.destination}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span>de {d.origin}</span>
              {airlineLabel(d.outbound_airline, d.return_airline) && (
                <>
                  <span className="text-slate-300 dark:text-slate-600">·</span>
                  <span className="font-medium text-blue-600 dark:text-blue-300">
                    {airlineLabel(d.outbound_airline, d.return_airline)}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-none">
            €{d.price.toFixed(0)}
          </div>
          {d.discount_pct != null && (
            <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 mt-1.5 px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/30">
              <TrendingDown className="w-3 h-3" />
              -{d.discount_pct}%
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-700/60">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {fmtDate(d.outbound_date)}
          {d.return_date && ` → ${fmtDate(d.return_date)}`}
          {d.nights ? ` · ${d.nights} noite${d.nights > 1 ? 's' : ''}` : ''}
          {saving != null && saving > 0 && (
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
              {' '}· poupas €{saving.toFixed(0)}
            </span>
          )}
        </div>
        {d.booking_url && (
          <a
            href={d.booking_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-white text-xs font-medium px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 transition-colors shrink-0"
          >
            Reservar
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
}

function BestCard({ f, top }) {
  return (
    <div className="card !p-4 sm:!p-5 hover:shadow-md hover:border-slate-200 dark:hover:border-slate-600 transition-all">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Flag country={f.destination_country} className="w-9 h-7 mt-0.5" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                {f.destination_city}
              </h3>
              {top && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                  <Zap className="w-3 h-3 fill-current" />
                  Melhor preço
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-1 flex-wrap">
              <span>{f.destination_country}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">{f.destination_code}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span>de {f.origin_code}</span>
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-none">
            €{f.price.toFixed(0)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {f.nights ? `ida e volta · ${f.nights} noite${f.nights > 1 ? 's' : ''}` : 'ida e volta'}
          </div>
        </div>
      </div>

      {/* Pernas com dia + horas */}
      <div className="space-y-2.5 border-t border-slate-100 dark:border-slate-700/60 mt-3 pt-3">
        <FlightLeg
          label="Ida"
          labelColor="bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300"
          originCode={f.origin_code}
          destCode={f.destination_code}
          date={f.outbound_date}
          depTime={f.outbound_departure_time}
          arrTime={f.outbound_arrival_time}
          airline={f.outbound_airline}
        />
        {f.return_date && (
          <FlightLeg
            label="Volta"
            labelColor="bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
            originCode={f.destination_code}
            destCode={f.origin_code}
            date={f.return_date}
            depTime={f.return_departure_time}
            arrTime={f.return_arrival_time}
            airline={f.return_airline}
          />
        )}
      </div>

      <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-700/60">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">Direto</span>
          {f.mixed_airlines && (
            <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-1.5 py-0.5 rounded">
              Companhias diferentes
            </span>
          )}
        </div>
        {f.mixed_airlines ? (
          <div className="flex gap-1.5 shrink-0">
            <a
              href={f.outbound_booking_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-white text-xs font-medium px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 transition-colors whitespace-nowrap"
            >
              Reservar ida
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={f.return_booking_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-white text-xs font-medium px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 transition-colors whitespace-nowrap"
            >
              Reservar volta
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        ) : (
          f.booking_url && (
            <a
              href={f.booking_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-white text-xs font-medium px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 transition-colors shrink-0"
            >
              Reservar
              <ExternalLink className="w-3 h-3" />
            </a>
          )
        )}
      </div>
    </div>
  );
}

function PriceRow({ r }) {
  const atLow = r.current_price <= r.min_price * 1.02;
  return (
    <div className={`card !p-3.5 sm:!p-4 transition-all ${r.visited ? 'opacity-60' : 'hover:shadow-md'}`}>
      <div className="flex items-center gap-3">
        <Flag country={r.dest_country} className="w-9 h-7" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-900 dark:text-white truncate">
              {r.dest_city || r.destination}
            </span>
            <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
              {r.destination}
            </span>
            {atLow && !r.visited && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                no mínimo
              </span>
            )}
            {r.visited && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-500">
                visitado
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
            {r.dest_country} · de {r.origin}
            {r.airline && <span className="text-blue-500 dark:text-blue-300"> · {r.airline}</span>}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className={`text-xl font-bold leading-none ${atLow ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white'}`}>
            €{r.current_price.toFixed(0)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {r.samples} amostra{r.samples > 1 ? 's' : ''}
          </div>
        </div>
      </div>
      <PriceBar
        min={r.min_price}
        max={r.max_price}
        avg={r.avg_price}
        current={r.current_price}
      />
    </div>
  );
}

function PricesList({ rows }) {
  if (rows.length === 0) {
    return (
      <div className="card text-center py-12">
        <BarChart3 className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
        <p className="text-slate-500 dark:text-slate-400 font-medium">Ainda sem preços guardados</p>
        <p className="text-sm text-slate-400 dark:text-slate-500 mt-1">
          Carrega em "Procurar agora" para fazer o primeiro scan dos teus aeroportos.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <PriceRow key={`${r.origin}-${r.destination}`} r={r} />
      ))}
    </div>
  );
}

export default function Deals() {
  const [tab, setTab] = useState('best');
  const [alerts, setAlerts] = useState([]);
  const [prices, setPrices] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState('');

  // Aba "Melhores": pesquisa live pelos meses escolhidos
  const [months, setMonths] = useState(defaultMonths);
  const [destCountries, setDestCountries] = useState([]);
  const [visitedFilter, setVisitedFilter] = useState('country');
  const [countries, setCountries] = useState([]);
  const [bestResults, setBestResults] = useState([]);
  const [bestLoading, setBestLoading] = useState(false);
  const reqId = useRef(0);

  // Aba "Preços": filtro por país (autocomplete sobre os destinos guardados)
  const [priceCountry, setPriceCountry] = useState('');
  const priceCountryOptions = useMemo(
    () =>
      [...new Set(prices.map((p) => p.dest_country).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b))
        .map((c) => ({ label: c })),
    [prices]
  );
  const filteredPrices = useMemo(() => {
    const q = priceCountry.trim().toLowerCase();
    if (!q) return prices;
    return prices.filter((p) => (p.dest_country || '').toLowerCase().includes(q));
  }, [prices, priceCountry]);

  const load = async () => {
    const [feed, pr, st] = await Promise.all([
      api.get('/deals').catch(() => ({ alerts: [] })),
      api.get('/deals/prices').catch(() => []),
      api.get('/deals/settings').catch(() => null),
    ]);
    setAlerts(feed.alerts || []);
    setPrices(pr || []);
    setSettings(st);
    return st;
  };

  const searchBest = async () => {
    const cfg = settings;
    const { from, to } = monthsRange(months);
    if (!cfg || (cfg.home_airports || []).length === 0 || !from || !to) {
      setBestResults([]);
      return;
    }
    const id = ++reqId.current;
    setBestLoading(true);
    try {
      const data = await api.post('/flights/search', {
        origins: cfg.home_airports,
        destinations: [],
        destination_countries: destCountries,
        departure_days: [],
        min_nights: cfg.alert_min_nights,
        max_nights: cfg.alert_max_nights,
        date_from: from,
        date_to: to,
        visited_filter: visitedFilter,
        trip_type: 'roundtrip',
      });
      if (id === reqId.current) setBestResults(data);
    } catch {
      if (id === reqId.current) setBestResults([]);
    } finally {
      if (id === reqId.current) setBestLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      await load();
      setLoading(false);
      // marca o feed como visto (limpa o badge da navbar)
      api.post('/deals/seen', {}).catch(() => {});
    })();
    api.get('/flights/countries').then(setCountries).catch(() => {});
  }, []);

  // Pesquisa (com debounce) sempre que mudam os meses, o país ou as definições.
  useEffect(() => {
    if (!settings) return;
    const t = setTimeout(searchBest, 400);
    return () => clearTimeout(t);
  }, [months, destCountries, visitedFilter, settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleScan = async () => {
    setScanning(true);
    setToast('');
    try {
      const res = await api.post('/deals/scan', {});
      await load();
      if (res.detail) setToast(res.detail);
      else setToast(res.found > 0 ? `${res.found} novo${res.found > 1 ? 's' : ''} deal${res.found > 1 ? 's' : ''}!` : 'Scan feito — sem deals novos por agora.');
      setTimeout(() => setToast(''), 4000);
    } catch (e) {
      setToast(e?.message || 'Erro no scan.');
      setTimeout(() => setToast(''), 4000);
    } finally {
      setScanning(false);
    }
  };

  const counts = { best: bestResults.length, deals: alerts.length, prices: prices.length };

  return (
    <div className="max-w-3xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
            <BellRing className="w-7 h-7 text-brand-600 dark:text-brand-400" />
            Deals
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1">
            Os melhores voos e alertas de preço a partir dos teus aeroportos-base.
          </p>
        </div>
        <button
          onClick={handleScan}
          disabled={scanning}
          className="btn-primary flex items-center gap-2"
        >
          {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          {scanning ? 'A procurar...' : 'Procurar agora'}
        </button>
      </div>

      {toast && (
        <div className="mb-4 text-sm rounded-xl px-4 py-2.5 bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300 flex items-center gap-2">
          <Sparkles className="w-4 h-4" />
          {toast}
        </div>
      )}

      {/* Tabs */}
      <div className="inline-flex bg-slate-100 dark:bg-slate-700 rounded-xl p-1 mb-5">
        {TABS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            onClick={() => setTab(value)}
            className={`px-3.5 sm:px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1.5 ${
              tab === value
                ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Icon className="w-4 h-4" />
            {label}
            {counts[value] > 0 && (
              <span className={`text-xs ${tab === value ? 'text-slate-400 dark:text-slate-300' : 'text-slate-400 dark:text-slate-500'}`}>
                {counts[value]}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 gap-4">
          <Loader2 className="w-10 h-10 text-brand-600 animate-spin" />
        </div>
      ) : tab === 'best' ? (
        <div>
          {/* Filtros: meses + país de destino + visitados */}
          <div className="card !p-4 mb-5 space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                Quando queres viajar? <span className="font-normal">(escolhe um ou mais meses)</span>
              </label>
              <MonthPicker selectedMonths={months} onChange={setMonths} />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" />
                Para onde? <span className="font-normal">(vazio = qualquer país)</span>
              </label>
              <CountryPicker
                countries={countries}
                selected={destCountries}
                onChange={setDestCountries}
                placeholder="Qualquer país (ou escolhe um)"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                <EyeOff className="w-3.5 h-3.5" />
                Já visitados <span className="font-normal">(o que esconder)</span>
              </label>
              <div className="inline-flex bg-slate-100 dark:bg-slate-700 rounded-xl p-1 flex-wrap">
                {VISITED_FILTERS.map((vf) => (
                  <button
                    key={vf.value}
                    onClick={() => setVisitedFilter(vf.value)}
                    className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all ${
                      visitedFilter === vf.value
                        ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    {vf.label}
                  </button>
                ))}
              </div>
              {visitedFilter === 'country' && (
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5">
                  Esconde tudo de países onde já estiveste (cidades incluídas).
                </p>
              )}
              {visitedFilter === 'city' && (
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5">
                  Esconde só as cidades exatas que já visitaste — mostra cidades novas no mesmo país.
                </p>
              )}
            </div>
          </div>

          {!settings || (settings.home_airports || []).length === 0 ? (
            <div className="card text-center py-16">
              <Plane className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <p className="text-slate-500 dark:text-slate-400 font-medium">Sem aeroportos definidos</p>
              <p className="text-sm text-slate-400 dark:text-slate-500 mt-1 max-w-md mx-auto">
                Vai ao Perfil → Alertas de voos e escolhe os teus aeroportos-base para veres aqui
                os melhores voos para o período escolhido.
              </p>
            </div>
          ) : bestLoading ? (
            <div className="flex flex-col items-center justify-center py-20 gap-4">
              <Loader2 className="w-10 h-10 text-brand-600 animate-spin" />
              <p className="text-sm text-slate-500 dark:text-slate-400">A procurar nas companhias...</p>
            </div>
          ) : bestResults.length === 0 ? (
            <div className="card text-center py-16">
              <Plane className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <p className="text-slate-500 dark:text-slate-400 font-medium">Sem voos para este período</p>
              <p className="text-sm text-slate-400 dark:text-slate-500 mt-1">
                Experimenta um período maior ou ajusta as noites no perfil.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {bestResults.map((f, i) => (
                <BestCard key={`${f.origin_code}-${f.destination_code}-${i}`} f={f} top={i === 0} />
              ))}
            </div>
          )}
        </div>
      ) : tab === 'deals' ? (
        alerts.length === 0 ? (
          <div className="card text-center py-16">
            <BellRing className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-slate-500 dark:text-slate-400 font-medium">Sem deals por agora</p>
            <p className="text-sm text-slate-400 dark:text-slate-500 mt-1 max-w-md mx-auto">
              Os alertas precisam de uns dias de histórico para saber o preço "habitual" de cada
              rota. Define os teus aeroportos no perfil e corre alguns scans — os deals aparecem
              aqui quando os preços caírem abaixo do normal.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {alerts.map((d) => (
              <DealCard key={d.id} d={d} />
            ))}
          </div>
        )
      ) : (
        <div>
          {prices.length > 0 && (
            <div className="relative mb-4">
              <Globe className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
              <div className="[&_input]:pl-10 [&_input]:pr-9">
                <Autocomplete
                  value={priceCountry}
                  onChange={setPriceCountry}
                  onPick={(s) => setPriceCountry(s.label)}
                  suggestions={priceCountryOptions}
                  placeholder="Filtrar por país..."
                />
              </div>
              {priceCountry && (
                <button
                  onClick={() => setPriceCountry('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 z-10 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  title="Limpar filtro"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
          {prices.length > 0 && filteredPrices.length === 0 ? (
            <div className="card text-center py-12">
              <Globe className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <p className="text-slate-500 dark:text-slate-400 font-medium">
                Sem destinos em "{priceCountry}"
              </p>
              <button
                onClick={() => setPriceCountry('')}
                className="text-sm text-brand-600 hover:text-brand-700 font-medium mt-2"
              >
                Limpar filtro
              </button>
            </div>
          ) : (
            <PricesList rows={filteredPrices} />
          )}
        </div>
      )}
    </div>
  );
}
