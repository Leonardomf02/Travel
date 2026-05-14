import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { api } from '../api';
import {
  Plane,
  Search,
  ArrowRight,
  ArrowLeftRight,
  X,
  Loader2,
  ExternalLink,
  AlertCircle,
  Zap,
  Globe,
  ChevronDown,
  Calendar,
  Clock,
  SlidersHorizontal,
  TrainFront,
  Bus,
} from 'lucide-react';

const Train = TrainFront;

const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const DAYS_PT = [
  { value: 0, label: 'Seg' },
  { value: 1, label: 'Ter' },
  { value: 2, label: 'Qua' },
  { value: 3, label: 'Qui' },
  { value: 4, label: 'Sex' },
  { value: 5, label: 'Sáb' },
  { value: 6, label: 'Dom' },
];

/* ───── Dropdown hook: close on click outside ───── */
function useClickOutside(ref, handler) {
  useEffect(() => {
    const listener = (e) => {
      if (!ref.current || ref.current.contains(e.target)) return;
      handler();
    };
    document.addEventListener('mousedown', listener);
    return () => document.removeEventListener('mousedown', listener);
  }, [ref, handler]);
}

/* ───── Airport Picker Component ───── */
function AirportPicker({ airports, selected, onChange, placeholder, color = 'brand' }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const countries = useMemo(() => {
    const map = {};
    airports.forEach((a) => {
      if (!map[a.country]) map[a.country] = [];
      map[a.country].push(a);
    });
    return map;
  }, [airports]);

  const filtered = useMemo(() => {
    if (!search) return countries;
    const q = search.toLowerCase();
    const result = {};
    Object.entries(countries).forEach(([country, aps]) => {
      const matches = aps.filter(
        (a) =>
          a.city.toLowerCase().includes(q) ||
          a.code.toLowerCase().includes(q) ||
          country.toLowerCase().includes(q)
      );
      if (matches.length) result[country] = matches;
    });
    return result;
  }, [countries, search]);

  const toggle = (code) => {
    onChange(
      selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code]
    );
  };

  const toggleCountry = (country) => {
    const codes = countries[country]?.map((a) => a.code) || [];
    const allIn = codes.every((c) => selected.includes(c));
    onChange(
      allIn
        ? selected.filter((c) => !codes.includes(c))
        : [...new Set([...selected, ...codes])]
    );
  };

  const getLabel = (code) => {
    const a = airports.find((ap) => ap.code === code);
    return a ? a.city : code;
  };

  const colorMap = {
    brand: {
      tag: 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400',
      active: 'bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-400',
      check: 'text-brand-600',
    },
    emerald: {
      tag: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
      active: 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400',
      check: 'text-emerald-600',
    },
  };
  const c = colorMap[color] || colorMap.brand;

  return (
    <div className="relative" ref={ref}>
      <div
        className="input cursor-pointer min-h-[44px] flex flex-wrap gap-1.5 items-center pr-8"
        onClick={() => setOpen(!open)}
      >
        {selected.length === 0 && (
          <span className="text-slate-400 text-sm">{placeholder}</span>
        )}
        {selected.map((code) => (
          <span
            key={code}
            className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg ${c.tag}`}
          >
            {getLabel(code)}
            <span className="text-[10px] opacity-60">{code}</span>
            <X
              className="w-3 h-3 opacity-50 hover:opacity-100 cursor-pointer"
              onClick={(e) => { e.stopPropagation(); toggle(code); }}
            />
          </span>
        ))}
        <ChevronDown className={`w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>

      {open && (
        <div className="absolute z-40 top-full mt-1.5 w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl max-h-72 overflow-hidden flex flex-col">
          <div className="p-2.5 border-b border-slate-100 dark:border-slate-700">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Procurar cidade ou país..."
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-700 border-0 rounded-lg text-sm focus:ring-2 focus:ring-brand-200 dark:focus:ring-brand-800 placeholder:text-slate-400 dark:text-slate-200"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className="overflow-y-auto flex-1">
            {Object.entries(filtered).map(([country, aps]) => (
              <div key={country}>
                <button
                  className="w-full text-left px-3 py-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider hover:bg-slate-50 dark:hover:bg-slate-700/50 flex items-center justify-between"
                  onClick={() => toggleCountry(country)}
                >
                  {country}
                  <span className="text-[10px] font-normal normal-case tracking-normal">todos</span>
                </button>
                {aps.map((a) => (
                  <button
                    key={a.code}
                    className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between transition-colors ${
                      selected.includes(a.code) ? c.active : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50'
                    }`}
                    onClick={() => toggle(a.code)}
                  >
                    <span>
                      {a.city} <span className="text-slate-400 text-xs">{a.code}</span>
                    </span>
                    {selected.includes(a.code) && <span className={`text-xs ${c.check}`}>✓</span>}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ───── Month Picker Component ───── */
function MonthPicker({ selectedMonths, onChange }) {
  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  // Show 12 months starting from current
  const months = useMemo(() => {
    const arr = [];
    for (let i = 0; i < 12; i++) {
      const m = (currentMonth + i) % 12;
      const y = currentYear + Math.floor((currentMonth + i) / 12);
      arr.push({ month: m, year: y, key: `${y}-${String(m + 1).padStart(2, '0')}` });
    }
    return arr;
  }, [currentMonth, currentYear]);

  const toggle = (key) => {
    onChange(
      selectedMonths.includes(key)
        ? selectedMonths.filter((k) => k !== key)
        : [...selectedMonths, key]
    );
  };

  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
      {months.map(({ month, year, key }) => {
        const active = selectedMonths.includes(key);
        const isCurrentMonth = month === currentMonth && year === currentYear;
        return (
          <button
            key={key}
            onClick={() => toggle(key)}
            className={`relative px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
              active
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-slate-50 dark:bg-slate-700/50 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <div>{MONTHS_PT[month].slice(0, 3)}</div>
            <div className={`text-[10px] ${active ? 'text-brand-200' : 'text-slate-400 dark:text-slate-500'}`}>
              {year}
            </div>
            {isCurrentMonth && (
              <span className={`absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : 'bg-brand-500'}`} />
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ═══════ MAIN COMPONENT ═══════ */
export default function FlightExplorer() {
  const [airports, setAirports] = useState([]);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const [sortBy, setSortBy] = useState('price');
  const [searchMode, setSearchMode] = useState('explore');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [directionTab, setDirectionTab] = useState('outbound'); // 'outbound' or 'return'

  // Search params
  const [tripType, setTripType] = useState('oneway'); // 'oneway' or 'roundtrip'
  const [origins, setOrigins] = useState([]);
  const [destinations, setDestinations] = useState([]);
  const [dateMode, setDateMode] = useState('months'); // 'months' or 'exact'
  const [selectedMonths, setSelectedMonths] = useState([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [departureDays, setDepartureDays] = useState([]);
  const [minNights, setMinNights] = useState(2);
  const [maxNights, setMaxNights] = useState(5);
  const [excludeVisited, setExcludeVisited] = useState(true);
  const [maxStops, setMaxStops] = useState(null); // null = any, 0 = direct, 1 = max 1
  const [transportModes, setTransportModes] = useState([]); // [] = all

  useEffect(() => {
    api.get('/flights/airports').then(setAirports).catch(() => {});
    api.get('/flights/has-api-key').then((d) => setHasApiKey(d.has_key)).catch(() => {});

    // Default: select next 2 months
    const now = new Date();
    const m1 = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const m2 = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    setSelectedMonths([m1, m2]);

    // Default exact dates: tomorrow to 2 months from now
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const twoMonths = new Date(now);
    twoMonths.setMonth(now.getMonth() + 2);
    setDateFrom(tomorrow.toISOString().split('T')[0]);
    setDateTo(twoMonths.toISOString().split('T')[0]);
  }, []);

  // Convert selected months to date_from / date_to
  const dateRange = useMemo(() => {
    if (dateMode === 'exact') {
      return { from: dateFrom, to: dateTo };
    }
    if (selectedMonths.length === 0) return { from: '', to: '' };
    const sorted = [...selectedMonths].sort();
    const first = sorted[0].split('-');
    const last = sorted[sorted.length - 1].split('-');
    const fromDate = new Date(parseInt(first[0]), parseInt(first[1]) - 1, 1);
    const toDate = new Date(parseInt(last[0]), parseInt(last[1]), 0); // last day
    // Don't include past dates
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const from = fromDate < today ? today : fromDate;
    return {
      from: from.toISOString().split('T')[0],
      to: toDate.toISOString().split('T')[0],
    };
  }, [dateMode, selectedMonths, dateFrom, dateTo]);

  const canSearch = origins.length > 0 && dateRange.from && dateRange.to;

  const handleSearch = async () => {
    if (!canSearch) return;

    setLoading(true);
    setSearched(true);
    setError('');
    setDirectionTab('outbound');

    try {
      const data = await api.post('/flights/search', {
        origins,
        destinations,
        departure_days: departureDays,
        min_nights: minNights,
        max_nights: maxNights,
        date_from: dateRange.from,
        date_to: dateRange.to,
        exclude_visited: excludeVisited,
        mode: searchMode,
        trip_type: tripType,
        max_stops: maxStops,
        transport_modes: transportModes,
      });
      setResults(data);
    } catch (err) {
      setResults([]);
      const msg = err?.message || '';
      setError(msg || 'Erro ao procurar. Tenta novamente.');
    } finally {
      setLoading(false);
    }
  };

  const sortedResults = useMemo(() => {
    let filtered = [...results];
    // For roundtrip, separate outbound vs return for ground transport
    if (tripType === 'roundtrip') {
      filtered = filtered.filter((r) => {
        // Flights already contain both outbound+return info, always show them in outbound tab
        if (r.transport_type === 'flight') return directionTab === 'outbound';
        // Bus/train: filter by direction
        return (r.direction || 'outbound') === directionTab;
      });
    }
    return filtered.sort((a, b) => {
      if (sortBy === 'price') return a.price - b.price;
      if (sortBy === 'date') return a.outbound_date.localeCompare(b.outbound_date);
      if (sortBy === 'destination') return a.destination_city.localeCompare(b.destination_city);
      if (sortBy === 'duration') return (a.duration || '').localeCompare(b.duration || '');
      return 0;
    });
  }, [results, sortBy, tripType, directionTab]);

  const directionCounts = useMemo(() => {
    const outbound = results.filter((r) => r.transport_type === 'flight' || (r.direction || 'outbound') === 'outbound').length;
    const ret = results.filter((r) => r.transport_type !== 'flight' && (r.direction || 'outbound') === 'return').length;
    return { outbound, return: ret };
  }, [results]);

  const toggleDay = (d) =>
    setDepartureDays((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]));

  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
          <Plane className="w-7 h-7 text-brand-600 dark:text-brand-400" />
          Explorador de Viagens
        </h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          Encontra voos, comboios e autocarros aos melhores preços.
        </p>
      </div>

      {/* ─── Search Card ─── */}
      <div className="card mb-6 space-y-5">
        {/* Row 1: Trip type + Mode */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Trip Type Toggle */}
          <div className="inline-flex bg-slate-100 dark:bg-slate-700 rounded-xl p-1">
            <button
              onClick={() => setTripType('oneway')}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                tripType === 'oneway'
                  ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
              }`}
            >
              Só ida
            </button>
            <button
              onClick={() => setTripType('roundtrip')}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                tripType === 'roundtrip'
                  ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
              }`}
            >
              Ida e volta
            </button>
          </div>

          {/* Mode Toggle */}
          <div className="inline-flex bg-slate-100 dark:bg-slate-700 rounded-xl p-1 ml-auto">
            <button
              onClick={() => setSearchMode('explore')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                searchMode === 'explore'
                  ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              Explorar
            </button>
            <button
              onClick={() => setSearchMode('scraper')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                searchMode === 'scraper'
                  ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Scraper
            </button>
            <button
              onClick={() => setSearchMode('api')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                searchMode === 'api'
                  ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              API
            </button>
          </div>
        </div>

        {searchMode === 'api' && !hasApiKey && (
          <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 rounded-lg">
            Chave API não configurada. Adiciona a SERPAPI_KEY no ficheiro .env do backend.
          </div>
        )}

        {/* Row 2: Airports */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Origem</label>
            <AirportPicker
              airports={airports}
              selected={origins}
              onChange={setOrigins}
              placeholder="De onde partes?"
              color="brand"
            />
          </div>
          <div>
            <label className="label">
              Destino <span className="font-normal text-slate-400 text-xs">(vazio = qualquer)</span>
            </label>
            <AirportPicker
              airports={airports}
              selected={destinations}
              onChange={setDestinations}
              placeholder="Para onde queres ir?"
              color="emerald"
            />
          </div>
        </div>

        {/* Row 3: Date Selector */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="label mb-0 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              Quando queres viajar?
            </label>
            <div className="inline-flex bg-slate-100 dark:bg-slate-700 rounded-lg p-0.5">
              <button
                onClick={() => setDateMode('months')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                  dateMode === 'months'
                    ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                }`}
              >
                Meses
              </button>
              <button
                onClick={() => setDateMode('exact')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                  dateMode === 'exact'
                    ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                }`}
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
                <label className="text-xs text-slate-500 dark:text-slate-400 mb-1 block">De</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  min={new Date().toISOString().split('T')[0]}
                  className="input"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500 dark:text-slate-400 mb-1 block">Até</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  min={dateFrom || new Date().toISOString().split('T')[0]}
                  className="input"
                />
              </div>
            </div>
          )}
        </div>

        {/* Row 4: Nights (round-trip) */}
        {tripType === 'roundtrip' && (
          <div className="flex items-center gap-4">
            <label className="label mb-0 whitespace-nowrap">Noites:</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={minNights}
                onChange={(e) => setMinNights(Math.max(1, parseInt(e.target.value) || 1))}
                min="1"
                max="30"
                className="input w-20 text-center"
              />
              <span className="text-slate-400 text-sm">a</span>
              <input
                type="number"
                value={maxNights}
                onChange={(e) => setMaxNights(Math.max(minNights, parseInt(e.target.value) || minNights))}
                min={minNights}
                max="30"
                className="input w-20 text-center"
              />
            </div>
          </div>
        )}

        {/* Row 5: Stops filter (always visible) */}
        <div>
          <label className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5 block">
            Escalas
          </label>
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: 'Todas', value: null },
              { label: 'Direto', value: 0 },
              { label: 'Máx. 1 escala', value: 1 },
              { label: 'Máx. 2 escalas', value: 2 },
            ].map((opt) => (
              <button
                key={String(opt.value)}
                onClick={() => setMaxStops(opt.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  maxStops === opt.value
                    ? 'bg-brand-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 5b: Transport mode filter */}
        <div>
          <label className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5 block">
            Tipo de transporte
          </label>
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: 'Todos', value: [], icon: null },
              { label: 'Voos', value: ['flight'], icon: Plane },
              { label: 'Comboios', value: ['train'], icon: Train },
              { label: 'Autocarros', value: ['bus'], icon: Bus },
            ].map((opt) => {
              const isActive = JSON.stringify(transportModes) === JSON.stringify(opt.value);
              const Icon = opt.icon;
              return (
                <button
                  key={opt.label}
                  onClick={() => setTransportModes(opt.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-600'
                  }`}
                >
                  {Icon && <Icon className="w-3 h-3" />}
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Row 6: Expandable filters */}
        <div>
          <button
            onClick={() => setShowFilters(!showFilters)}
            className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Mais filtros
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showFilters ? 'rotate-180' : ''}`} />
          </button>

          {showFilters && (
            <div className="mt-3 space-y-4 pl-0.5">
              {/* Days of week */}
              <div>
                <label className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5 block">
                  Dias de partida <span className="font-normal">(vazio = todos)</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {DAYS_PT.map((day) => (
                    <button
                      key={day.value}
                      onClick={() => toggleDay(day.value)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        departureDays.includes(day.value)
                          ? 'bg-brand-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-600'
                      }`}
                    >
                      {day.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Exclude visited */}
              <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeVisited}
                  onChange={(e) => setExcludeVisited(e.target.checked)}
                  className="rounded border-slate-300 text-brand-600 focus:ring-brand-500 w-4 h-4"
                />
                Excluir destinos já visitados
              </label>
            </div>
          )}
        </div>

        {/* Search button */}
        <button
          id="search-flights-btn"
          onClick={handleSearch}
          disabled={loading || !canSearch}
          className="btn-primary w-full flex items-center justify-center gap-2 py-3 text-base"
        >
          {loading ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Search className="w-5 h-5" />
          )}
          {loading ? 'A procurar...' : 'Procurar viagens'}
        </button>
      </div>

      {/* ─── Results ─── */}
      {searched && (
        <div>
          {/* Results header */}
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              {loading
                ? 'A procurar...'
                : `${sortedResults.length} resultado${sortedResults.length !== 1 ? 's' : ''} encontrado${sortedResults.length !== 1 ? 's' : ''}`}
            </h2>
            {results.length > 0 && (
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="text-sm border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 focus:outline-none focus:border-brand-400"
              >
                <option value="price">Preço</option>
                <option value="date">Data</option>
                <option value="destination">Destino</option>
                <option value="duration">Duração</option>
              </select>
            )}
          </div>

          {/* Direction tabs (roundtrip only) */}
          {tripType === 'roundtrip' && results.length > 0 && !loading && (
            <div className="flex gap-1 mb-4 bg-slate-100 dark:bg-slate-800 rounded-lg p-1">
              <button
                onClick={() => setDirectionTab('outbound')}
                className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-all ${
                  directionTab === 'outbound'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
              >
                <ArrowRight className="w-4 h-4" />
                <span>Ida</span>
                <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                  directionTab === 'outbound'
                    ? 'bg-brand-100 dark:bg-brand-900/40 text-brand-600 dark:text-brand-400'
                    : 'bg-slate-200 dark:bg-slate-600 text-slate-500 dark:text-slate-400'
                }`}>
                  {directionCounts.outbound}
                </span>
              </button>
              <button
                onClick={() => setDirectionTab('return')}
                className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-all ${
                  directionTab === 'return'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
              >
                <ArrowRight className="w-4 h-4 rotate-180" />
                <span>Volta</span>
                <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                  directionTab === 'return'
                    ? 'bg-brand-100 dark:bg-brand-900/40 text-brand-600 dark:text-brand-400'
                    : 'bg-slate-200 dark:bg-slate-600 text-slate-500 dark:text-slate-400'
                }`}>
                  {directionCounts.return}
                </span>
              </button>
            </div>
          )}

          {/* Loading */}
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 gap-4">
              <div className="relative">
                <Loader2 className="w-10 h-10 text-brand-600 animate-spin" />
              </div>
              <div className="text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {searchMode === 'api'
                    ? 'A procurar via API...'
                    : 'A pesquisar no Google Flights...'}
                </p>
                <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                  {searchMode === 'scraper' && 'Pode demorar até 30 segundos por rota'}
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="card text-center py-12">
              <AlertCircle className="w-10 h-10 text-red-400 mx-auto mb-3" />
              <p className="text-red-500 dark:text-red-400 text-sm">{error}</p>
            </div>
          ) : sortedResults.length === 0 ? (
            <div className="card text-center py-16">
              <Plane className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <p className="text-slate-500 dark:text-slate-400 font-medium">Nenhum resultado encontrado</p>
              <p className="text-sm text-slate-400 dark:text-slate-500 mt-1">
                {maxStops !== null
                  ? `Não existem resultados ${maxStops === 0 ? 'diretos' : `com máx. ${maxStops} escala${maxStops > 1 ? 's' : ''}`} para esta rota.`
                  : transportModes.length > 0
                    ? `Sem resultados de ${transportModes.map(m => m === 'flight' ? 'voos' : m === 'train' ? 'comboios' : 'autocarros').join('/')} para esta rota.`
                    : 'Experimenta outros meses ou aeroportos.'}
              </p>
              {(maxStops !== null || transportModes.length > 0) && (
                <button
                  onClick={() => {
                    setMaxStops(null);
                    setTransportModes([]);
                    // Re-trigger search without stops filter
                    setTimeout(() => {
                      document.getElementById('search-flights-btn')?.click();
                    }, 100);
                  }}
                  className="mt-3 text-sm text-brand-500 hover:text-brand-400 font-medium underline"
                >
                  Remover filtros e procurar novamente
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {sortedResults.map((flight, idx) => {
                const isTrain = flight.transport_type === 'train';
                const isBus = flight.transport_type === 'bus';
                const isAlt = isTrain || isBus;
                return (
                <div
                  key={idx}
                  className={`card !p-4 sm:!p-5 hover:shadow-md transition-all group ${
                    isAlt
                      ? 'border-l-4 border-l-amber-400 dark:border-l-amber-500'
                      : 'hover:border-slate-200 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    {/* Left: Route & details */}
                    <div className="flex-1 min-w-0">
                      {/* Route header */}
                      <div className="flex items-center gap-2 mb-2">
                        {isAlt && (
                          <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded ${
                            isTrain
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                              : 'bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
                          }`}>
                            {isTrain ? <Train className="w-3 h-3" /> : <Bus className="w-3 h-3" />}
                            {isTrain ? 'Comboio' : 'Autocarro'}
                          </span>
                        )}
                        <span className="text-xs font-semibold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/30 px-2 py-0.5 rounded">
                          {flight.origin_code}
                        </span>
                        {tripType === 'roundtrip' ? (
                          <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                        ) : (
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 rounded">
                          {flight.destination_code}
                        </span>
                        <span className="text-sm text-slate-600 dark:text-slate-400 truncate">
                          {flight.destination_city}
                        </span>
                      </div>

                      {/* Outbound */}
                      <div className="flex items-center gap-3 text-sm">
                        <span className="text-slate-700 dark:text-slate-300 font-medium min-w-[90px]">
                          {new Date(flight.outbound_date).toLocaleDateString('pt-PT', {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                          })}
                        </span>
                        {flight.outbound_departure_time && (
                          <span className="text-slate-500 dark:text-slate-400 text-xs">
                            {flight.outbound_departure_time} → {flight.outbound_arrival_time}
                          </span>
                        )}
                        <span className="text-slate-400 dark:text-slate-500 text-xs">
                          {flight.outbound_airline}
                        </span>
                      </div>

                      {/* Return (round-trip) */}
                      {tripType === 'roundtrip' && flight.return_date && (
                        <div className="flex items-center gap-3 text-sm mt-1">
                          <span className="text-slate-700 dark:text-slate-300 font-medium min-w-[90px]">
                            {new Date(flight.return_date).toLocaleDateString('pt-PT', {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'short',
                            })}
                          </span>
                          {flight.return_departure_time && (
                            <span className="text-slate-500 dark:text-slate-400 text-xs">
                              {flight.return_departure_time} → {flight.return_arrival_time}
                            </span>
                          )}
                          <span className="text-slate-400 dark:text-slate-500 text-xs">
                            {flight.return_airline}
                          </span>
                        </div>
                      )}

                      {/* Meta line */}
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        {flight.duration && (
                          <span className="flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500">
                            <Clock className="w-3 h-3" />
                            {flight.duration}
                          </span>
                        )}
                        {flight.outbound_stops === 0 ? (
                          <span className="text-xs text-emerald-500 font-medium">Direto</span>
                        ) : flight.outbound_stops > 0 ? (
                          <span className="text-xs text-amber-500">
                            {flight.outbound_stops} escala{flight.outbound_stops > 1 ? 's' : ''}
                          </span>
                        ) : null}
                        {tripType === 'roundtrip' && flight.nights > 0 && (
                          <span className="text-xs text-slate-400">
                            {flight.nights} noite{flight.nights > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right: Price & Book */}
                    <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-1.5 flex-shrink-0">
                      <span className="text-2xl font-bold text-slate-900 dark:text-white">
                        €{flight.price.toFixed(0)}
                      </span>
                      {flight.booking_url && (
                        <a
                          href={flight.booking_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1.5 text-white text-xs font-medium px-4 py-2 rounded-lg transition-colors ${
                            isAlt
                              ? 'bg-amber-500 hover:bg-amber-600'
                              : 'bg-brand-600 hover:bg-brand-700'
                          }`}
                        >
                          {isTrain ? 'Ver comboio' : isBus ? 'Ver autocarro' : 'Reservar'}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
