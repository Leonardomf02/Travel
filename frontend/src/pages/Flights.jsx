import { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import usePersistentState from '../hooks/usePersistentState';
import MonthPicker, { monthsRange } from '../components/MonthPicker';
import CountryPicker from '../components/CountryPicker';
import AirportPicker from '../components/AirportPicker';
import Autocomplete from '../components/Autocomplete';
import FlightCard from '../components/FlightCard';
import FlightMap from '../components/FlightMap';
import PriceCalendar from '../components/PriceCalendar';
import Flag from '../components/Flag';
import SortSelect from '../components/SortSelect';
import WatchedSearchCard from '../components/WatchedSearchCard';
import { describeSearch } from '../lib/watched';
import { cityAliases, cityPt, countryNames, groupCountries } from '../lib/destinations';
import { countryNamePt } from '../lib/countries';
import { rank } from '../lib/search';
import { normalizeFlight } from '../context/SavedFlightsContext';
import {
  Plane,
  Search,
  Loader2,
  AlertCircle,
  ChevronDown,
  SlidersHorizontal,
  Globe,
  Building2,
  List,
  Map as MapIcon,
  Minus,
  Plus,
  RefreshCw,
  BellRing,
  BarChart3,
  TrendingDown,
  Calendar,
  EyeOff,
  Zap,
  X,
  Bell,
  BellOff,
  Check,
  CalendarDays,
} from 'lucide-react';

const DAYS_PT = [
  { value: 0, label: 'Seg' },
  { value: 1, label: 'Ter' },
  { value: 2, label: 'Qua' },
  { value: 3, label: 'Qui' },
  { value: 4, label: 'Sex' },
  { value: 5, label: 'Sáb' },
  { value: 6, label: 'Dom' },
];

// O que esconder dos resultados consoante o que já visitaste.
const VISITED_FILTERS = [
  { value: 'off', label: 'Mostrar tudo' },
  { value: 'city', label: 'Evitar cidades' },
  { value: 'country', label: 'Evitar países' },
];

const TABS = [
  { value: 'search', label: 'Procurar', icon: Search },
  { value: 'deals', label: 'Deals', icon: BellRing },
  { value: 'prices', label: 'Preços', icon: BarChart3 },
];

const SORT_OPTIONS = {
  search: [
    { value: 'price', label: 'Preço' },
    { value: 'country', label: 'País' },
    { value: 'destination', label: 'Destino' },
    { value: 'date', label: 'Data' },
    { value: 'duration', label: 'Duração' },
  ],
  deals: [
    { value: 'price', label: 'Preço' },
    { value: 'discount', label: 'Desconto' },
    { value: 'country', label: 'País' },
    { value: 'destination', label: 'Destino' },
    { value: 'date', label: 'Data' },
  ],
  prices: [
    { value: 'price', label: 'Preço' },
    { value: 'country', label: 'País' },
    { value: 'destination', label: 'Destino' },
  ],
};

// Defaults das datas: mês atual + seguinte, e amanhã → daqui a 2 meses.
const defaultMonths = () => {
  const now = new Date();
  const k = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return [k(now), k(new Date(now.getFullYear(), now.getMonth() + 1, 1))];
};
const isoLocal = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const defaultDateFrom = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return isoLocal(d);
};
const defaultDateTo = () => {
  const d = new Date();
  d.setMonth(d.getMonth() + 2);
  return isoLocal(d);
};

// O backend grava em UTC e serializa sem sufixo; sem o "Z" o browser lia como local.
const fmtScan = (iso) =>
  iso
    ? new Date(/[Zz]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`).toLocaleString('pt-PT', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

// Ordenação partilhada pelas abas. `get` mapeia cada chave ao campo certo de cada
// shape (Procurar usa destination_*, Deals/Preços usam dest_*).
function sortRows(rows, key, get) {
  const price = (r) => get.price(r) ?? 0;
  const num = (v) => (typeof v === 'number' ? v : parseFloat(v) || 0);
  const arr = [...rows];
  switch (key) {
    case 'country':
      arr.sort((a, b) => (get.country(a) || '').localeCompare(get.country(b) || '', 'pt') || price(a) - price(b));
      break;
    case 'destination':
      arr.sort((a, b) => (get.city(a) || '').localeCompare(get.city(b) || '', 'pt') || price(a) - price(b));
      break;
    case 'date':
      arr.sort((a, b) => (get.date?.(a) || '').localeCompare(get.date?.(b) || '') || price(a) - price(b));
      break;
    case 'duration':
      arr.sort((a, b) => num(get.duration?.(a)) - num(get.duration?.(b)) || price(a) - price(b));
      break;
    case 'discount':
      arr.sort((a, b) => (get.discount?.(b) || 0) - (get.discount?.(a) || 0) || price(a) - price(b));
      break;
    default: // 'price'
      arr.sort((a, b) => price(a) - price(b));
  }
  return arr;
}

const SEARCH_GET = {
  price: (r) => r.price,
  country: (r) => countryNamePt(r.destination_country),
  city: (r) => cityPt(r.destination_city, r.destination_country),
  date: (r) => r.outbound_date,
  // O backend não preenche `duration`; a duração útil da viagem é o nº de noites.
  duration: (r) => (r.duration ? parseFloat(r.duration) : r.nights) || 0,
};
const DEALS_GET = {
  price: (r) => r.price,
  country: (r) => countryNamePt(r.dest_country),
  city: (r) => cityPt(r.dest_city, r.dest_country),
  date: (r) => r.outbound_date,
  discount: (r) => r.discount_pct,
};
const PRICES_GET = {
  price: (r) => r.current_price,
  country: (r) => countryNamePt(r.dest_country),
  city: (r) => cityPt(r.dest_city, r.dest_country),
};

function Stepper({ value, min, max, onChange }) {
  return (
    <div className="inline-flex items-center rounded-full bg-ink/[0.05] dark:bg-white/[0.07]">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        className="p-2.5 rounded-full text-ink/40 hover:text-ink hover:bg-ink/5 dark:text-slate-500 dark:hover:text-slate-200 dark:hover:bg-white/10"
        aria-label="menos"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <span className="w-8 text-center text-sm font-semibold tabular-nums text-ink dark:text-white">
        {value}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        className="p-2.5 rounded-full text-ink/40 hover:text-ink hover:bg-ink/5 dark:text-slate-500 dark:hover:text-slate-200 dark:hover:bg-white/10"
        aria-label="mais"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function Toggle({ checked, onChange, children }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer select-none">
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch mt-0.5" />
      <span className="text-sm text-ink/75 dark:text-slate-300">{children}</span>
    </label>
  );
}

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
          className="absolute top-1/2 -translate-y-1/2 w-0.5 h-3 rounded bg-ink/40 dark:bg-slate-200/50"
          style={{ left: `${avgPct}%` }}
          title="Preço médio"
        />
        <div
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white border-2 border-ink/70 dark:border-white shadow"
          style={{ left: `${curPct}%` }}
          title="Preço atual"
        />
      </div>
      <div className="flex justify-between text-[10px] text-ink/35 dark:text-slate-500 mt-1 tabular-nums">
        <span>mín €{min.toFixed(0)}</span>
        <span>máx €{max.toFixed(0)}</span>
      </div>
    </div>
  );
}

/* ── Cartão de resultado de pesquisa ─────────────────────────── */

function ResultCard({ flight, tripType, top, index }) {
  return (
    <FlightCard
      flight={{ ...flight, trip_type: tripType }}
      source="flights"
      className="animate-fade-up"
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
      badges={
        top && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-100/80 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
            <Zap className="w-3 h-3 fill-current" />
            Melhor preço
          </span>
        )
      }
      footerLeft={
        <>
          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-brand-100/70 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300">
            Direto
          </span>
          {flight.mixed_airlines && (
            <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-amber-100/70 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              Duas companhias
            </span>
          )}
        </>
      }
    />
  );
}

/* ── Cartão de alerta de deal ────────────────────────────────── */

function DealCard({ d }) {
  const saving =
    d.baseline_median != null ? Math.max(0, d.baseline_median - d.price) : null;
  return (
    <FlightCard
      flight={normalizeFlight(d, 'deals')}
      source="deals"
      borderClass={
        d.seen
          ? 'border-ink/[0.07] dark:border-white/[0.07]'
          : 'border-brand-500/40 dark:border-brand-400/30'
      }
      badges={
        !d.seen && (
          <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-brand-700 text-white">
            Novo
          </span>
        )
      }
      priceExtra={
        d.discount_pct != null && (
          <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 mt-1.5 px-2 py-0.5 rounded-full bg-emerald-100/80 dark:bg-emerald-500/15">
            <TrendingDown className="w-3 h-3" />
            -{d.discount_pct}%
          </span>
        )
      }
      footerLeft={
        saving != null &&
        saving > 0 && (
          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-emerald-100/70 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
            poupas €{saving.toFixed(0)}
          </span>
        )
      }
    />
  );
}

/* ── Linha da tabela de preços ───────────────────────────────── */

function PriceRow({ r }) {
  const atLow = r.current_price <= r.min_price * 1.02;
  return (
    <div
      className={`bg-paper-card dark:bg-paper-dark-card rounded-2xl border border-ink/[0.07] dark:border-white/[0.07] shadow-soft p-3.5 sm:p-4 transition-all ${
        r.visited ? 'opacity-60' : 'hover:shadow-soft-lg'
      }`}
    >
      <div className="flex items-center gap-3">
        <Flag country={r.dest_country} className="w-10 h-7" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-ink dark:text-white truncate">
              {cityPt(r.dest_city, r.dest_country) || r.destination}
            </span>
            <span className="text-[11px] font-medium text-ink/45 dark:text-slate-400">
              {r.destination}
            </span>
            {atLow && !r.visited && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100/80 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                no mínimo
              </span>
            )}
            {r.visited && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-ink/[0.06] dark:bg-white/10 text-ink/50 dark:text-slate-400">
                visitado
              </span>
            )}
          </div>
          <div className="text-[11px] text-ink/40 dark:text-slate-500 truncate mt-0.5">
            {countryNamePt(r.dest_country)} · de {r.origin}
            {r.airline && <span className="text-brand-700 dark:text-brand-300"> · {r.airline}</span>}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div
            className={`text-xl font-semibold tabular-nums leading-none ${
              atLow ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink dark:text-white'
            }`}
          >
            €{r.current_price.toFixed(0)}
          </div>
          <div className="text-[10px] text-ink/40 dark:text-slate-500 mt-1">
            {r.samples} amostra{r.samples > 1 ? 's' : ''}
          </div>
        </div>
      </div>
      <PriceBar min={r.min_price} max={r.max_price} avg={r.avg_price} current={r.current_price} />
    </div>
  );
}

/* ── Página ──────────────────────────────────────────────────── */

export default function Flights() {
  const [tab, setTab] = usePersistentState('flights.tab', 'search');

  // Catálogos
  const [airports, setAirports] = useState([]);
  const [countries, setCountries] = useState([]);

  // Deals / preços / definições
  const [alerts, setAlerts] = useState([]);
  const [watched, setWatched] = useState([]);
  // easyJet/Vueling/TAP vêm do Google Flights. A opção só some se o servidor
  // o tiver desligado (GOOGLE_FLIGHTS_ENABLED=false).
  const [moreAirlinesOk, setMoreAirlinesOk] = useState(true);
  const [dealsView, setDealsView] = usePersistentState('flights.dealsView', 'watched');
  const [following, setFollowing] = useState(false);
  const [prices, setPrices] = useState([]);
  const [settings, setSettings] = useState(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [feedLoading, setFeedLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState('');

  // Filtros de pesquisa
  const [tripType, setTripType] = usePersistentState('flights.tripType', 'roundtrip');
  const [origins, setOrigins] = usePersistentState('flights.origins', []);
  const [destMode, setDestMode] = usePersistentState('flights.destMode', 'country');
  const [destCountries, setDestCountries] = usePersistentState('flights.destCountries', []);
  const [destinations, setDestinations] = usePersistentState('flights.destinations', []);
  const [dateMode, setDateMode] = usePersistentState('flights.dateMode', 'months');
  const [selectedMonths, setSelectedMonths] = usePersistentState('flights.months', defaultMonths);
  const [dateFrom, setDateFrom] = usePersistentState('flights.dateFrom', defaultDateFrom);
  const [dateTo, setDateTo] = usePersistentState('flights.dateTo', defaultDateTo);
  const [departureDays, setDepartureDays] = usePersistentState('flights.departureDays', []);
  // null = ainda não escolhido → herda as noites definidas no perfil
  const [minNights, setMinNights] = usePersistentState('flights.minNights', null);
  const [maxNights, setMaxNights] = usePersistentState('flights.maxNights', null);
  const [visitedFilter, setVisitedFilter] = usePersistentState('flights.visitedFilter', 'country');
  const [includeMoreAirlines, setIncludeMoreAirlines] = usePersistentState('flights.includeMoreAirlines', false);
  const minN = minNights ?? 2;
  const maxN = maxNights ?? 5;

  // Resultados da pesquisa
  const [results, setResults] = usePersistentState('flights.results', []);
  const [searched, setSearched] = usePersistentState('flights.searched', false);
  // Pedido da última pesquisa feita: o calendário mostra esta, não o que está
  // a meio de ser editado no formulário.
  const [lastBody, setLastBody] = usePersistentState('flights.lastBody', null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [viewMode, setViewMode] = useState(() => localStorage.getItem('flightsView') || 'map');
  const reqId = useRef(0);
  const bootstrapped = useRef(false);

  // Filtros da aba Preços: por país (texto) + visitados (3 estados, como na Procurar)
  const [priceCountry, setPriceCountry] = usePersistentState('flights.priceCountry', '');
  const [priceVisited, setPriceVisited] = usePersistentState('flights.priceVisited', 'off');

  // Ordenação (por aba). Se a chave atual não existir na aba, cai para "Preço".
  const [sortBy, setSortBy] = usePersistentState('flights.sortBy', 'price');
  const sortOptions = SORT_OPTIONS[tab];
  const activeSort = sortOptions.some((o) => o.value === sortBy) ? sortBy : 'price';

  const calendarOk =
    !!lastBody && (lastBody.destinations?.length > 0 || lastBody.destination_countries?.length > 0);
  const shownView = viewMode === 'calendar' && !calendarOk ? 'list' : viewMode;

  const changeView = (v) => {
    setViewMode(v);
    localStorage.setItem('flightsView', v);
  };

  const dateRange = useMemo(
    () => (dateMode === 'exact' ? { from: dateFrom, to: dateTo } : monthsRange(selectedMonths)),
    [dateMode, selectedMonths, dateFrom, dateTo]
  );
  const canSearch = origins.length > 0 && dateRange.from && dateRange.to;

  // O Google Flights só procura com destino escolhido (país ou aeroportos):
  // "qualquer lado" eram centenas de pesquisas de browser.
  const hasDestination =
    destMode === 'country' ? destCountries.length > 0 : destinations.length > 0;

  const searchBody = () => ({
    origins,
    destinations: destMode === 'airport' ? destinations : [],
    destination_countries: destMode === 'country' ? destCountries : [],
    departure_days: departureDays,
    min_nights: minN,
    max_nights: maxN,
    date_from: dateRange.from,
    date_to: dateRange.to,
    return_by: tripType === 'roundtrip' && dateMode === 'exact' ? dateRange.to : null,
    visited_filter: visitedFilter,
    trip_type: tripType,
    include_more_airlines:
      moreAirlinesOk && includeMoreAirlines && hasDestination,
  });

  // Estado do formulário que define a pesquisa: é o que se guarda ao seguir e o
  // que serve para saber se a pesquisa atual já está a ser seguida.
  const searchForm = useMemo(
    () => ({
      tripType,
      origins: [...origins].sort(),
      destMode,
      destCountries: destMode === 'country' ? [...destCountries].sort() : [],
      destinations: destMode === 'airport' ? [...destinations].sort() : [],
      dateMode,
      selectedMonths: dateMode === 'months' ? [...selectedMonths].sort() : [],
      dateFrom: dateMode === 'exact' ? dateFrom : '',
      dateTo: dateMode === 'exact' ? dateTo : '',
      departureDays: [...departureDays].sort(),
      minNights: minN,
      maxNights: maxN,
      visitedFilter,
      includeMoreAirlines: moreAirlinesOk && includeMoreAirlines && hasDestination,
    }),
    [tripType, origins, destMode, destCountries, destinations, dateMode, selectedMonths,
      dateFrom, dateTo, departureDays, minN, maxN, visitedFilter, includeMoreAirlines, moreAirlinesOk, hasDestination]
  );
  const formKey = (f) => JSON.stringify(f, Object.keys(f).sort());
  const followedNow = watched.find((w) => formKey(w.form) === formKey(searchForm));

  const runSearch = async () => {
    if (!canSearch) return;
    const id = ++reqId.current;
    setLoading(true);
    setSearched(true);
    setError('');
    try {
      const body = searchBody();
      setLastBody(body);
      const data = await api.post('/flights/search', body);
      if (id === reqId.current) setResults(data);
    } catch (err) {
      if (id === reqId.current) {
        setResults([]);
        setError(err?.message || 'Erro ao procurar. Tenta novamente.');
      }
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };

  const followSearch = async () => {
    setFollowing(true);
    try {
      const { title, subtitle } = describeSearch(searchForm, airports);
      const ws = await api.post('/watched', {
        label: `${title} · ${subtitle}`,
        params: searchBody(),
        form: searchForm,
      });
      setWatched((cur) => [ws, ...cur.filter((w) => w.id !== ws.id)]);
    } catch (e) {
      setError(e?.message || 'Não deu para seguir esta pesquisa.');
    } finally {
      setFollowing(false);
    }
  };

  const unfollow = async (ws) => {
    if (!window.confirm('Deixar de seguir esta pesquisa? O histórico de preços dela é apagado.')) return;
    await api.delete(`/watched/${ws.id}`);
    setWatched((cur) => cur.filter((w) => w.id !== ws.id));
  };

  const rerunWatched = async (ws) => {
    const fresh = await api.post(`/watched/${ws.id}/run`, {});
    setWatched((cur) => cur.map((w) => (w.id === fresh.id ? fresh : w)));
  };

  // Repõe o formulário da pesquisa seguida e mostra os voos que ela tem guardados.
  const openWatched = (ws) => {
    const f = ws.form;
    setTripType(f.tripType);
    setOrigins(f.origins);
    setDestMode(f.destMode);
    setDestCountries(f.destCountries || []);
    setDestinations(f.destinations || []);
    setDateMode(f.dateMode);
    if (f.dateMode === 'exact') {
      setDateFrom(f.dateFrom);
      setDateTo(f.dateTo);
    } else {
      setSelectedMonths(f.selectedMonths);
    }
    setDepartureDays(f.departureDays || []);
    setMinNights(f.minNights);
    setMaxNights(f.maxNights);
    setVisitedFilter(f.visitedFilter);
    setIncludeMoreAirlines(!!f.includeMoreAirlines);
    setResults(ws.results);
    setSearched(true);
    setTab('search');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const loadFeed = async () => {
    const [feed, pr, st, ws] = await Promise.all([
      api.get('/deals').catch(() => ({ alerts: [] })),
      api.get('/deals/prices').catch(() => []),
      api.get('/deals/settings').catch(() => null),
      api.get('/watched').catch(() => []),
    ]);
    setAlerts(feed.alerts || []);
    setWatched(ws || []);
    setPrices(pr || []);
    setSettings(st);
    return st;
  };

  // Arranque: catálogos + feed + definições. As definições semeiam origens/noites.
  useEffect(() => {
    api.get('/flights/airports').then(setAirports).catch(() => {});
    api.get('/flights/countries').then(setCountries).catch(() => {});
    api.get('/flights/sources').then((s) => setMoreAirlinesOk(!!s.google_flights)).catch(() => {});
    (async () => {
      setFeedLoading(true);
      const st = await loadFeed();
      if (st) {
        const home = st.home_airports || [];
        setOrigins((cur) => (cur.length === 0 && home.length > 0 ? home : cur));
        setMinNights((cur) => (cur == null ? st.alert_min_nights ?? 2 : cur));
        setMaxNights((cur) => (cur == null ? st.alert_max_nights ?? 5 : cur));
      }
      setFeedLoading(false);
      setSettingsLoaded(true);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Marca o feed como visto ao abrir a aba Deals: limpa o badge da navbar, mas os
  // cartões guardam o "Novo" até à próxima visita (é o que diz o que chegou agora).
  const seenSent = useRef(false);
  useEffect(() => {
    if (tab !== 'deals' || seenSent.current) return;
    if (!alerts.some((a) => !a.seen) && !watched.some((w) => !w.seen)) return;
    seenSent.current = true;
    api.post('/deals/seen', {})
      .then(() => window.dispatchEvent(new Event('deals-seen')))
      .catch(() => {
        seenSent.current = false;
      });
  }, [tab, alerts, watched]);

  // Auto-pesquisa (debounce) nos filtros leves. Origem e noites esperam pelo botão
  // — são edições de vários passos e a pesquisa é cara.
  useEffect(() => {
    if (!settingsLoaded) return;
    if (!bootstrapped.current) {
      bootstrapped.current = true;
      // Ao voltar à secção mantém a pesquisa anterior em vez de repetir.
      if (searched) return;
    }
    if (!canSearch) return;
    const t = setTimeout(runSearch, 400);
    return () => clearTimeout(t);
  }, [
    settingsLoaded, tripType, dateMode, selectedMonths, dateFrom, dateTo,
    destMode, destCountries, destinations, departureDays, visitedFilter,
    includeMoreAirlines,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleScan = async () => {
    setScanning(true);
    setToast('');
    try {
      const res = await api.post('/deals/scan', {});
      await loadFeed();
      if (res.detail) setToast(res.detail);
      else
        setToast(
          res.found > 0
            ? `${res.found} deal${res.found > 1 ? 's' : ''} novo${res.found > 1 ? 's' : ''}!`
            : 'Preços atualizados. Nenhum deal novo.'
        );
    } catch (e) {
      setToast(e?.message || 'Erro no scan.');
    } finally {
      setScanning(false);
      setTimeout(() => setToast(''), 5000);
    }
  };

  const toggleDay = (d) =>
    setDepartureDays((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]));

  // Filtro por país (ou cidade) na aba Preços: aceita PT, EN e gralhas.
  const priceCountryOptions = useMemo(
    () =>
      groupCountries([...new Set(prices.map((p) => p.dest_country).filter(Boolean))]).map((g) => ({
        label: g.label,
        terms: g.names.flatMap(countryNames).join('|'),
        subSearch: false,
      })),
    [prices]
  );
  const filteredPrices = useMemo(() => {
    const q = priceCountry.trim();
    return prices.filter((p) => {
      if (
        q &&
        rank(q, [
          ...countryNames(p.dest_country),
          countryNamePt(p.dest_country),
          p.dest_city,
          ...cityAliases(p.dest_city, p.dest_country),
          p.destination,
        ]) === Infinity
      )
        return false;
      if (priceVisited === 'country' && p.visited_country) return false;
      if (priceVisited === 'city' && p.visited_city) return false;
      return true;
    });
  }, [prices, priceCountry, priceVisited]);

  const lastScan = useMemo(() => {
    const ts = prices.map((p) => p.last_captured).filter(Boolean).sort();
    return ts.length ? ts[ts.length - 1] : null;
  }, [prices]);

  const sortedResults = useMemo(() => sortRows(results, activeSort, SEARCH_GET), [results, activeSort]);
  const sortedAlerts = useMemo(() => sortRows(alerts, activeSort, DEALS_GET), [alerts, activeSort]);
  const sortedPrices = useMemo(() => sortRows(filteredPrices, activeSort, PRICES_GET), [filteredPrices, activeSort]);

  const counts = { search: results.length, deals: alerts.length + watched.length, prices: prices.length };
  const noHomeAirports = settings && (settings.home_airports || []).length === 0;

  return (
    <div className="max-w-5xl mx-auto">
      {/* Cabeçalho */}
      <div className="mb-6 mt-2">
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink dark:text-white">
          Voos
        </h1>
      </div>

      {/* Abas */}
      <div className="seg mb-6">
        {TABS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            onClick={() => setTab(value)}
            className={`seg-btn ${tab === value ? 'seg-btn-active' : ''}`}
          >
            <Icon className="w-4 h-4" />
            {label}
            {counts[value] > 0 && (
              <span className="text-xs text-ink/35 dark:text-slate-500">{counts[value]}</span>
            )}
          </button>
        ))}
      </div>

      {/* ── Aba Procurar ───────────────────────────────────────── */}
      {tab === 'search' && (
        <div>
          <div className="bg-paper-card dark:bg-paper-dark-card rounded-3xl border border-ink/[0.07] dark:border-white/[0.07] shadow-soft-lg p-5 sm:p-8 mb-10 space-y-6">
            {/* Tipo de viagem */}
            <div className="seg">
              <button
                onClick={() => setTripType('roundtrip')}
                className={`seg-btn ${tripType === 'roundtrip' ? 'seg-btn-active' : ''}`}
              >
                Ida e volta
              </button>
              <button
                onClick={() => setTripType('oneway')}
                className={`seg-btn ${tripType === 'oneway' ? 'seg-btn-active' : ''}`}
              >
                Só ida
              </button>
            </div>

            {/* Origem + Destino */}
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4">
              <div>
                <label className="label">Origem</label>
                <AirportPicker
                  airports={airports}
                  selected={origins}
                  onChange={setOrigins}
                  placeholder="De onde partes?"
                  color="brand"
                />
                {noHomeAirports && origins.length === 0 && (
                  <p className="text-[11px] text-ink/40 dark:text-slate-500 mt-1.5">
                    Define os teus aeroportos-base no{' '}
                    <Link to="/profile" className="text-brand-700 dark:text-brand-300 font-medium">
                      Perfil
                    </Link>{' '}
                    para virem já preenchidos.
                  </p>
                )}
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="label mb-0">
                    Destino{' '}
                    <span className="font-normal text-ink/40 dark:text-slate-500 text-xs">
                      (vazio = qualquer lado)
                    </span>
                  </label>
                  <div className="seg !p-0.5">
                    <button
                      onClick={() => setDestMode('country')}
                      className={`seg-btn !px-2.5 !py-1 !text-xs ${destMode === 'country' ? 'seg-btn-active' : ''}`}
                    >
                      <Globe className="w-3 h-3" /> País
                    </button>
                    <button
                      onClick={() => setDestMode('airport')}
                      className={`seg-btn !px-2.5 !py-1 !text-xs ${destMode === 'airport' ? 'seg-btn-active' : ''}`}
                    >
                      <Building2 className="w-3 h-3" /> Aeroporto
                    </button>
                  </div>
                </div>
                {destMode === 'country' ? (
                  <CountryPicker
                    countries={countries}
                    selected={destCountries}
                    onChange={setDestCountries}
                    placeholder="Qualquer país (ou escolhe um)"
                    airports={airports}
                    onPickAirports={(codes) => {
                      setDestinations((prev) => [...new Set([...prev, ...codes])]);
                      setDestMode('airport');
                    }}
                  />
                ) : (
                  <AirportPicker
                    airports={airports}
                    selected={destinations}
                    onChange={setDestinations}
                    placeholder="Para onde queres ir?"
                    color="emerald"
                  />
                )}
              </div>
            </div>

            {/* Datas */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="label mb-0">
                  {tripType === 'oneway' ? 'Quando queres partir?' : 'Quando queres viajar?'}{' '}
                  <span className="font-normal text-ink/40 dark:text-slate-500 text-xs">
                    {dateMode === 'months' ? '(um ou mais meses)' : '(intervalo de dias)'}
                  </span>
                </label>
                <div className="seg !p-0.5">
                  <button
                    onClick={() => setDateMode('months')}
                    className={`seg-btn !px-3 !py-1 !text-xs ${dateMode === 'months' ? 'seg-btn-active' : ''}`}
                  >
                    Meses
                  </button>
                  <button
                    onClick={() => setDateMode('exact')}
                    className={`seg-btn !px-3 !py-1 !text-xs ${dateMode === 'exact' ? 'seg-btn-active' : ''}`}
                  >
                    Datas exatas
                  </button>
                </div>
              </div>

              {dateMode === 'months' ? (
                <MonthPicker selectedMonths={selectedMonths} onChange={setSelectedMonths} />
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-ink/50 dark:text-slate-400 mb-1 block">De</label>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      min={isoLocal(new Date())}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-ink/50 dark:text-slate-400 mb-1 block">Até</label>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      min={dateFrom || isoLocal(new Date())}
                      className="input"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Noites (só ida e volta) */}
            {tripType === 'roundtrip' && (
              <div className="flex items-center gap-3 flex-wrap">
                <label className="label mb-0">Noites</label>
                <div className="flex items-center gap-2.5">
                  <Stepper
                    value={minN}
                    min={1}
                    max={30}
                    onChange={(v) => {
                      setMinNights(v);
                      if (v > maxN) setMaxNights(v);
                    }}
                  />
                  <span className="text-ink/40 dark:text-slate-500 text-sm">a</span>
                  <Stepper value={maxN} min={minN} max={30} onChange={setMaxNights} />
                </div>
              </div>
            )}

            {/* Mais filtros */}
            <div>
              <button
                onClick={() => setShowFilters(!showFilters)}
                className="flex items-center gap-1.5 text-sm font-medium text-ink/55 dark:text-slate-400 hover:text-ink dark:hover:text-slate-200 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Mais filtros
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showFilters ? 'rotate-180' : ''}`} />
              </button>

              {showFilters && (
                <div className="mt-4 space-y-5 animate-in">
                  <div>
                    <label className="label">
                      Dias de partida{' '}
                      <span className="font-normal text-ink/40 dark:text-slate-500 text-xs">
                        (vazio = todos)
                      </span>
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {DAYS_PT.map((day) => (
                        <button
                          key={day.value}
                          onClick={() => toggleDay(day.value)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-all ${
                            departureDays.includes(day.value)
                              ? 'bg-brand-700 text-white'
                              : 'bg-ink/[0.05] text-ink/55 hover:bg-ink/10 hover:text-ink dark:bg-white/[0.07] dark:text-slate-400 dark:hover:bg-white/[0.12] dark:hover:text-slate-200'
                          }`}
                        >
                          {day.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="label flex items-center gap-1.5">
                      <EyeOff className="w-3.5 h-3.5" />
                      Já visitados{' '}
                      <span className="font-normal text-ink/40 dark:text-slate-500 text-xs">
                        (o que esconder)
                      </span>
                    </label>
                    <div className="seg flex-wrap">
                      {VISITED_FILTERS.map((vf) => (
                        <button
                          key={vf.value}
                          onClick={() => setVisitedFilter(vf.value)}
                          className={`seg-btn ${visitedFilter === vf.value ? 'seg-btn-active' : ''}`}
                        >
                          {vf.label}
                        </button>
                      ))}
                    </div>
                    {visitedFilter === 'country' && (
                      <p className="text-[11px] text-ink/40 dark:text-slate-500 mt-1.5">
                        Esconde tudo de países onde já estiveste (cidades incluídas).
                      </p>
                    )}
                    {visitedFilter === 'city' && (
                      <p className="text-[11px] text-ink/40 dark:text-slate-500 mt-1.5">
                        Só esconde as cidades onde já foste. Outras cidades do mesmo país aparecem.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {moreAirlinesOk && (
              <Toggle checked={includeMoreAirlines} onChange={setIncludeMoreAirlines}>
                Incluir mais companhias{' '}
                <span className="text-ink/40 dark:text-slate-500">
                  {hasDestination ? '(easyJet, Vueling, TAP...)' : '(escolhe um destino primeiro)'}
                </span>
              </Toggle>
            )}

            {/* CTA */}
            <button
              onClick={runSearch}
              disabled={loading || !canSearch}
              className="w-full flex items-center justify-center gap-2.5 rounded-full bg-brand-700 py-3.5 sm:py-4 text-base font-semibold text-white shadow-soft-lg transition-all hover:bg-brand-800 hover:shadow-soft active:scale-[0.99] disabled:opacity-45 disabled:hover:bg-brand-700"
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
              {loading ? 'A procurar...' : 'Procurar voos'}
            </button>
          </div>

          {searched && (
            <div>
              <div className="flex items-center justify-between mb-5 flex-wrap gap-2">
                <h2 className="flex items-baseline gap-2">
                  {loading ? (
                    <span className="text-sm font-medium text-ink/55 dark:text-slate-400">
                      A procurar...
                    </span>
                  ) : (
                    <>
                      <span className="text-3xl font-semibold tabular-nums text-ink dark:text-white">
                        {sortedResults.length}
                      </span>
                      <span className="text-sm text-ink/50 dark:text-slate-400">
                        resultado{sortedResults.length !== 1 ? 's' : ''}
                      </span>
                    </>
                  )}
                </h2>
                {!loading && canSearch && (
                  followedNow ? (
                    <button
                      onClick={() => { setDealsView('watched'); setTab('deals'); }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100/80 dark:bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
                      title="Ver nos Deals"
                    >
                      <Check className="w-3.5 h-3.5" />
                      A seguir todos os dias
                    </button>
                  ) : (
                    <button
                      onClick={followSearch}
                      disabled={following}
                      className="inline-flex items-center gap-1.5 rounded-full border border-brand-700/30 dark:border-brand-400/30 px-3.5 py-1.5 text-xs font-semibold text-brand-800 dark:text-brand-300 hover:bg-brand-50 dark:hover:bg-brand-500/10 disabled:opacity-50"
                      title="A app repete esta pesquisa 1x por dia e mostra-a nos Deals"
                    >
                      {following ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
                      {following ? 'A guardar...' : 'Seguir esta pesquisa'}
                    </button>
                  )
                )}
                {results.length > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="seg !p-0.5">
                      <button
                        onClick={() => changeView('map')}
                        className={`seg-btn !px-2.5 !py-1 !text-xs ${shownView === 'map' ? 'seg-btn-active' : ''}`}
                      >
                        <MapIcon className="w-3 h-3" /> Mapa
                      </button>
                      <button
                        onClick={() => changeView('list')}
                        className={`seg-btn !px-2.5 !py-1 !text-xs ${shownView === 'list' ? 'seg-btn-active' : ''}`}
                      >
                        <List className="w-3 h-3" /> Lista
                      </button>
                      {calendarOk && (
                        <button
                          onClick={() => changeView('calendar')}
                          className={`seg-btn !px-2.5 !py-1 !text-xs ${shownView === 'calendar' ? 'seg-btn-active' : ''}`}
                        >
                          <CalendarDays className="w-3 h-3" /> Calendário
                        </button>
                      )}
                    </div>
                    {shownView === 'list' && (
                      <SortSelect value={activeSort} onChange={setSortBy} options={sortOptions} />
                    )}
                  </div>
                )}
              </div>

              {loading ? (
                <div className="space-y-3">
                  <p className="text-sm text-ink/50 dark:text-slate-400 flex items-center gap-2 mb-4">
                    <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
                    A procurar nas companhias...
                  </p>
                  {[...Array(4)].map((_, i) => (
                    <div key={i} className="card !p-5" style={{ opacity: 1 - i * 0.18 }}>
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-center gap-3 flex-1">
                          <div className="skeleton h-8 w-11" />
                          <div className="flex-1 max-w-[220px] space-y-2">
                            <div className="skeleton h-4 w-2/3" />
                            <div className="skeleton h-3 w-1/2" />
                          </div>
                        </div>
                        <div className="skeleton h-9 w-24" />
                      </div>
                      <div className="skeleton h-12 mt-4" />
                    </div>
                  ))}
                </div>
              ) : error ? (
                <div className="card text-center py-14 animate-fade-up">
                  <AlertCircle className="w-8 h-8 text-red-400 mx-auto mb-3" />
                  <p className="text-red-500 dark:text-red-400 text-sm">{error}</p>
                </div>
              ) : sortedResults.length === 0 ? (
                <div className="card text-center py-16 animate-fade-up">
                  <Plane className="w-8 h-8 text-ink/25 dark:text-slate-600 mx-auto mb-4" />
                  <p className="font-display text-xl text-ink dark:text-white">Sem voos encontrados</p>
                  {hasDestination && !includeMoreAirlines && moreAirlinesOk ? (
                    <p className="text-sm text-ink/45 dark:text-slate-500 mt-2 max-w-md mx-auto">
                      A Ryanair e a Wizz podem não voar para aí a partir dos teus aeroportos. Liga
                      "Incluir mais companhias" acima para procurar também na easyJet, Vueling e TAP.
                    </p>
                  ) : (
                    <p className="text-sm text-ink/45 dark:text-slate-500 mt-2">
                      Experimenta outros meses, mais noites, ou outra origem/país.
                    </p>
                  )}
                </div>
              ) : shownView === 'calendar' ? (
                <PriceCalendar body={lastBody} airports={airports} />
              ) : shownView === 'map' ? (
                <div className="animate-fade-up">
                  <FlightMap results={results} airports={airports} tripType={tripType} />
                </div>
              ) : (
                <div className="space-y-3.5">
                  {sortedResults.map((flight, idx) => (
                    <ResultCard
                      key={`${flight.origin_code}-${flight.destination_code}-${flight.outbound_date}-${idx}`}
                      flight={flight}
                      tripType={tripType}
                      top={activeSort === 'price' && idx === 0}
                      index={idx}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Aba Deals ──────────────────────────────────────────── */}
      {tab === 'deals' && (
        <div>
          <div className="seg mb-5">
            <button
              onClick={() => setDealsView('watched')}
              className={`seg-btn ${dealsView === 'watched' ? 'seg-btn-active' : ''}`}
            >
              <Bell className="w-4 h-4" />
              Pesquisas seguidas
              {watched.length > 0 && (
                <span className="text-xs text-ink/35 dark:text-slate-500">{watched.length}</span>
              )}
            </button>
            <button
              onClick={() => setDealsView('auto')}
              className={`seg-btn ${dealsView === 'auto' ? 'seg-btn-active' : ''}`}
            >
              <BellRing className="w-4 h-4" />
              Deals automáticos
              {alerts.length > 0 && (
                <span className="text-xs text-ink/35 dark:text-slate-500">{alerts.length}</span>
              )}
            </button>
          </div>

          {feedLoading ? (
            <div className="flex justify-center py-20">
              <Loader2 className="w-10 h-10 text-brand-600 animate-spin" />
            </div>
          ) : dealsView === 'watched' ? (
            watched.length === 0 ? (
              <div className="card text-center py-16 animate-fade-up">
                <BellOff className="w-8 h-8 text-ink/25 dark:text-slate-600 mx-auto mb-4" />
                <p className="font-display text-xl text-ink dark:text-white">Ainda não segues nenhuma pesquisa</p>
                <p className="text-sm text-ink/45 dark:text-slate-500 mt-2 max-w-md mx-auto">
                  Faz uma pesquisa e carrega em "Seguir esta pesquisa". A app repete-a todos os dias
                  e avisa-te quando o preço baixar.
                </p>
                <button
                  onClick={() => setTab('search')}
                  className="text-sm text-brand-700 dark:text-brand-300 font-medium mt-3"
                >
                  Ir para Procurar
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                {watched.map((ws) => {
                  const { title, subtitle } = describeSearch(ws.form, airports);
                  return (
                    <WatchedSearchCard
                      key={ws.id}
                      ws={ws}
                      title={title}
                      subtitle={subtitle}
                      onRun={rerunWatched}
                      onOpen={openWatched}
                      onDelete={unfollow}
                    />
                  );
                })}
              </div>
            )
          ) : alerts.length === 0 ? (
            <div className="card text-center py-16 animate-fade-up">
              <BellRing className="w-8 h-8 text-ink/25 dark:text-slate-600 mx-auto mb-4" />
              <p className="font-display text-xl text-ink dark:text-white">Sem deals por agora</p>
              <p className="text-sm text-ink/45 dark:text-slate-500 mt-2 max-w-md mx-auto">
                A app vê os preços dos teus aeroportos uma vez por dia. Depois de uns dias já sabe
                o preço normal de cada rota e avisa-te aqui quando algum baixar bem.
              </p>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-4">
                <span className="text-sm text-ink/50 dark:text-slate-400">
                  {alerts.length} deal{alerts.length !== 1 ? 's' : ''}
                </span>
                <SortSelect value={activeSort} onChange={setSortBy} options={sortOptions} />
              </div>
              <div className="space-y-3.5">
                {sortedAlerts.map((d) => (
                  <DealCard key={d.id} d={d} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Aba Preços ─────────────────────────────────────────── */}
      {tab === 'prices' &&
        (feedLoading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-10 h-10 text-brand-600 animate-spin" />
          </div>
        ) : (
          <div>
            {/* Scan manual: o automático é 1x/dia, isto força uma leitura já */}
            <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
              <span className="text-xs text-ink/45 dark:text-slate-500">
                {lastScan ? `Último scan: ${fmtScan(lastScan)}` : 'Scan automático 1x por dia'}
              </span>
              <button
                onClick={handleScan}
                disabled={scanning}
                className="inline-flex items-center gap-2 rounded-full border border-ink/15 dark:border-white/15 px-4 py-2 text-xs font-semibold text-ink/75 dark:text-slate-300 transition-colors hover:bg-ink/5 dark:hover:bg-white/5 disabled:opacity-50"
              >
                {scanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {scanning ? 'A fazer scan...' : 'Fazer scan agora'}
              </button>
            </div>

            {toast && (
              <div className="mb-4 text-sm rounded-2xl px-4 py-2.5 bg-brand-100/60 dark:bg-brand-500/15 text-brand-800 dark:text-brand-300">
                {toast}
              </div>
            )}

            {prices.length > 0 && (
              <div className="relative mb-4">
                <Globe className="w-4 h-4 text-ink/35 absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                <div className="[&_input]:pl-10 [&_input]:pr-9">
                  <Autocomplete
                    value={priceCountry}
                    onChange={setPriceCountry}
                    onPick={(s) => setPriceCountry(s.label)}
                    suggestions={priceCountryOptions}
                    placeholder="Filtrar por país ou cidade..."
                  />
                </div>
                {priceCountry && (
                  <button
                    onClick={() => setPriceCountry('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-10 text-ink/35 hover:text-ink dark:hover:text-slate-200"
                    title="Limpar filtro"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
            {prices.length > 0 && (
              <div className="mb-4">
                <label className="label flex items-center gap-1.5">
                  <EyeOff className="w-3.5 h-3.5" />
                  Já visitados{' '}
                  <span className="font-normal text-ink/40 dark:text-slate-500 text-xs">
                    (o que esconder)
                  </span>
                </label>
                <div className="seg flex-wrap">
                  {VISITED_FILTERS.map((vf) => (
                    <button
                      key={vf.value}
                      onClick={() => setPriceVisited(vf.value)}
                      className={`seg-btn ${priceVisited === vf.value ? 'seg-btn-active' : ''}`}
                    >
                      {vf.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {filteredPrices.length > 0 && (
              <div className="flex items-center justify-between mb-4">
                <span className="text-sm text-ink/50 dark:text-slate-400">
                  {filteredPrices.length} rota{filteredPrices.length !== 1 ? 's' : ''}
                </span>
                <SortSelect value={activeSort} onChange={setSortBy} options={sortOptions} />
              </div>
            )}
            {prices.length === 0 ? (
              <div className="card text-center py-16 animate-fade-up">
                <BarChart3 className="w-8 h-8 text-ink/25 dark:text-slate-600 mx-auto mb-4" />
                <p className="font-display text-xl text-ink dark:text-white">
                  Ainda sem preços guardados
                </p>
                <p className="text-sm text-ink/45 dark:text-slate-500 mt-2 max-w-md mx-auto">
                  Os preços são vistos uma vez por dia. Carrega em "Fazer scan agora" para
                  começar já.
                </p>
              </div>
            ) : filteredPrices.length === 0 ? (
              <div className="card text-center py-14 animate-fade-up">
                <Globe className="w-8 h-8 text-ink/25 dark:text-slate-600 mx-auto mb-4" />
                <p className="font-display text-xl text-ink dark:text-white">
                  {priceCountry ? `Sem destinos em "${priceCountry}"` : 'Sem destinos por mostrar'}
                </p>
                {priceVisited !== 'off' && !priceCountry && (
                  <p className="text-sm text-ink/45 dark:text-slate-500 mt-2">
                    Estás a esconder {priceVisited === 'country' ? 'países' : 'cidades'} já visitados.
                  </p>
                )}
                <button
                  onClick={() => {
                    setPriceCountry('');
                    setPriceVisited('off');
                  }}
                  className="text-sm text-brand-700 dark:text-brand-300 font-medium mt-2"
                >
                  Limpar filtros
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {sortedPrices.map((r) => (
                  <PriceRow key={`${r.origin}-${r.destination}`} r={r} />
                ))}
              </div>
            )}
          </div>
        ))}

      {/* Dica dos aeroportos-base (afeta scan, deals e preços) */}
      {noHomeAirports && (tab === 'prices' || (tab === 'deals' && dealsView === 'auto')) && (
        <div className="card text-center py-10 mt-4">
          <Calendar className="w-8 h-8 text-ink/25 dark:text-slate-600 mx-auto mb-3" />
          <p className="text-sm text-ink/50 dark:text-slate-400 max-w-md mx-auto">
            Os deals e o histórico de preços usam os teus aeroportos-base. Define-os no{' '}
            <Link to="/profile" className="text-brand-700 dark:text-brand-300 font-medium">
              Perfil → Alertas de voos
            </Link>
            .
          </p>
        </div>
      )}
    </div>
  );
}
