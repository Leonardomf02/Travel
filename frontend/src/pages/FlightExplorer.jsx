import { useState, useEffect, useMemo, useRef } from 'react';
import { api } from '../api';
import CountryPicker from '../components/CountryPicker';
import AirportPicker, { useClickOutside } from '../components/AirportPicker';
import MonthPicker from '../components/MonthPicker';
import FlightLeg from '../components/FlightLeg';
import {
  Plane,
  Search,
  X,
  Loader2,
  ExternalLink,
  AlertCircle,
  ChevronDown,
  Calendar,
  SlidersHorizontal,
  Globe,
  Building2,
  MapPin,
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

export default function FlightExplorer() {
  const [airports, setAirports] = useState([]);
  const [countries, setCountries] = useState([]);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const [sortBy, setSortBy] = useState('price');
  const [showFilters, setShowFilters] = useState(false);

  const [tripType, setTripType] = useState('roundtrip');
  const [origins, setOrigins] = useState([]);
  const [destMode, setDestMode] = useState('country');
  const [destCountries, setDestCountries] = useState([]);
  const [destinations, setDestinations] = useState([]);
  const [dateMode, setDateMode] = useState('months');
  const [selectedMonths, setSelectedMonths] = useState([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [departureDays, setDepartureDays] = useState([]);
  const [minNights, setMinNights] = useState(2);
  const [maxNights, setMaxNights] = useState(5);
  const [excludeVisited, setExcludeVisited] = useState(true);

  useEffect(() => {
    api.get('/flights/airports').then(setAirports).catch(() => {});
    api.get('/flights/countries').then(setCountries).catch(() => {});

    const now = new Date();
    const m1 = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const m2 = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    setSelectedMonths([m1, m2]);

    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const twoMonths = new Date(now);
    twoMonths.setMonth(now.getMonth() + 2);
    setDateFrom(tomorrow.toISOString().split('T')[0]);
    setDateTo(twoMonths.toISOString().split('T')[0]);
  }, []);

  const dateRange = useMemo(() => {
    if (dateMode === 'exact') return { from: dateFrom, to: dateTo };
    if (selectedMonths.length === 0) return { from: '', to: '' };
    const sorted = [...selectedMonths].sort();
    const first = sorted[0].split('-');
    const last = sorted[sorted.length - 1].split('-');
    const fromDate = new Date(parseInt(first[0]), parseInt(first[1]) - 1, 1);
    const toDate = new Date(parseInt(last[0]), parseInt(last[1]), 0);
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

    try {
      const data = await api.post('/flights/search', {
        origins,
        destinations: destMode === 'airport' ? destinations : [],
        destination_countries: destMode === 'country' ? destCountries : [],
        departure_days: departureDays,
        min_nights: minNights,
        max_nights: maxNights,
        date_from: dateRange.from,
        date_to: dateRange.to,
        exclude_visited: excludeVisited,
        trip_type: tripType,
      });
      setResults(data);
    } catch (err) {
      setResults([]);
      setError(err?.message || 'Erro ao procurar. Tenta novamente.');
    } finally {
      setLoading(false);
    }
  };

  const sortedResults = useMemo(() => {
    return [...results].sort((a, b) => {
      if (sortBy === 'price') return a.price - b.price;
      if (sortBy === 'date') return a.outbound_date.localeCompare(b.outbound_date);
      if (sortBy === 'destination') return a.destination_city.localeCompare(b.destination_city);
      if (sortBy === 'duration') return (a.duration || '').localeCompare(b.duration || '');
      return 0;
    });
  }, [results, sortBy]);

  const toggleDay = (d) =>
    setDepartureDays((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]));

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
          <Plane className="w-7 h-7 text-brand-600 dark:text-brand-400" />
          Procurar Voos
        </h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          Voos reais Ryanair + Wizz Air, ida e volta ao melhor preço (mesmo de companhias diferentes).
        </p>
      </div>

      <div className="card mb-6 space-y-5">
        {/* Trip type */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex bg-slate-100 dark:bg-slate-700 rounded-xl p-1">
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
          </div>
        </div>

        {/* Origem + Destino */}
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
            <div className="flex items-center justify-between mb-1.5">
              <label className="label mb-0">
                Destino <span className="font-normal text-slate-400 text-xs">(vazio = qualquer lado)</span>
              </label>
              <div className="inline-flex bg-slate-100 dark:bg-slate-700 rounded-lg p-0.5">
                <button
                  onClick={() => setDestMode('country')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-all ${
                    destMode === 'country'
                      ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                  }`}
                >
                  <Globe className="w-3 h-3" /> País
                </button>
                <button
                  onClick={() => setDestMode('airport')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-all ${
                    destMode === 'airport'
                      ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                  }`}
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

        {/* Dates */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="label mb-0 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              {tripType === 'oneway' ? 'Quando queres partir?' : 'Quando queres viajar?'}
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

              <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeVisited}
                  onChange={(e) => setExcludeVisited(e.target.checked)}
                  className="rounded border-slate-300 text-brand-600 focus:ring-brand-500 w-4 h-4"
                />
                Esconder países já visitados
              </label>
            </div>
          )}
        </div>

        <button
          onClick={handleSearch}
          disabled={loading || !canSearch}
          className="btn-primary w-full flex items-center justify-center gap-2 py-3 text-base"
        >
          {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
          {loading ? 'A procurar...' : 'Procurar voos'}
        </button>
      </div>

      {searched && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              {loading
                ? 'A procurar...'
                : `${sortedResults.length} resultado${sortedResults.length !== 1 ? 's' : ''}`}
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

          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 gap-4">
              <Loader2 className="w-10 h-10 text-brand-600 animate-spin" />
              <p className="text-sm text-slate-500 dark:text-slate-400">A procurar nas companhias...</p>
            </div>
          ) : error ? (
            <div className="card text-center py-12">
              <AlertCircle className="w-10 h-10 text-red-400 mx-auto mb-3" />
              <p className="text-red-500 dark:text-red-400 text-sm">{error}</p>
            </div>
          ) : sortedResults.length === 0 ? (
            <div className="card text-center py-16">
              <Plane className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <p className="text-slate-500 dark:text-slate-400 font-medium">Sem voos encontrados</p>
              <p className="text-sm text-slate-400 dark:text-slate-500 mt-1">
                Experimenta outros meses, mais noites, ou outra origem/país.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {sortedResults.map((flight, idx) => (
                <div
                  key={idx}
                  className="card !p-4 sm:!p-5 hover:shadow-md hover:border-slate-200 dark:hover:border-slate-600 transition-all group"
                >
                  {/* Destino em destaque + preço */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white truncate">
                        {flight.destination_city}
                      </h3>
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-1 flex-wrap">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>{flight.destination_country}</span>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">{flight.destination_code}</span>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span>de {flight.origin_code}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-none">
                        €{flight.price.toFixed(0)}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">
                        {tripType === 'roundtrip'
                          ? flight.nights > 0
                            ? `ida e volta · ${flight.nights} noite${flight.nights > 1 ? 's' : ''}`
                            : 'ida e volta'
                          : 'só ida'}
                      </div>
                    </div>
                  </div>

                  {/* Pernas com dia + horas */}
                  <div className="space-y-2.5 border-t border-slate-100 dark:border-slate-700/60 mt-3 pt-3">
                    <FlightLeg
                      label="Ida"
                      labelColor="bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300"
                      originCode={flight.origin_code}
                      destCode={flight.destination_code}
                      date={flight.outbound_date}
                      depTime={flight.outbound_departure_time}
                      arrTime={flight.outbound_arrival_time}
                      airline={flight.outbound_airline}
                    />
                    {tripType === 'roundtrip' && flight.return_date && (
                      <FlightLeg
                        label="Volta"
                        labelColor="bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                        originCode={flight.destination_code}
                        destCode={flight.origin_code}
                        date={flight.return_date}
                        depTime={flight.return_departure_time}
                        arrTime={flight.return_arrival_time}
                        airline={flight.return_airline}
                      />
                    )}
                  </div>

                  {/* Rodapé: tags + reservar */}
                  <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-700/60">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">Direto</span>
                      {flight.mixed_airlines && (
                        <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-1.5 py-0.5 rounded">
                          Companhias diferentes
                        </span>
                      )}
                    </div>
                    {flight.mixed_airlines ? (
                      <div className="flex gap-1.5 shrink-0">
                        <a
                          href={flight.outbound_booking_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-white text-xs font-medium px-3 py-1.5 rounded-lg transition-colors bg-brand-600 hover:bg-brand-700 whitespace-nowrap"
                        >
                          Reservar ida
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={flight.return_booking_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-white text-xs font-medium px-3 py-1.5 rounded-lg transition-colors bg-emerald-600 hover:bg-emerald-700 whitespace-nowrap"
                        >
                          Reservar volta
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    ) : (
                      flight.booking_url && (
                        <a
                          href={flight.booking_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-white text-xs font-medium px-4 py-2 rounded-lg transition-colors bg-brand-600 hover:bg-brand-700 shrink-0"
                        >
                          Reservar
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
