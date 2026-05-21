import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import {
  Calendar,
  Plus,
  X,
  Trash2,
  ArrowRight,
  DollarSign,
  Loader2,
  MapPin,
  Users,
} from 'lucide-react';

// City database with Portuguese aliases for autocomplete
const CITIES = [
  { city: 'Warsaw', country: 'Poland', aliases: ['Varsóvia'] },
  { city: 'Krakow', country: 'Poland', aliases: ['Cracóvia'] },
  { city: 'Gdansk', country: 'Poland', aliases: ['Gdańsk'] },
  { city: 'Wroclaw', country: 'Poland', aliases: ['Breslávia', 'Wrocław'] },
  { city: 'Katowice', country: 'Poland', aliases: [] },
  { city: 'Poznan', country: 'Poland', aliases: ['Poznań'] },
  { city: 'Lisbon', country: 'Portugal', aliases: ['Lisboa'] },
  { city: 'Porto', country: 'Portugal', aliases: [] },
  { city: 'Faro', country: 'Portugal', aliases: [] },
  { city: 'Barcelona', country: 'Spain', aliases: ['Espanha'] },
  { city: 'Madrid', country: 'Spain', aliases: ['Espanha'] },
  { city: 'Malaga', country: 'Spain', aliases: ['Málaga', 'Espanha'] },
  { city: 'Valencia', country: 'Spain', aliases: ['Valência', 'Espanha'] },
  { city: 'Palma de Mallorca', country: 'Spain', aliases: ['Maiorca', 'Espanha'] },
  { city: 'Rome', country: 'Italy', aliases: ['Roma', 'Itália'] },
  { city: 'Milan', country: 'Italy', aliases: ['Milão', 'Itália'] },
  { city: 'Naples', country: 'Italy', aliases: ['Nápoles', 'Itália'] },
  { city: 'Venice', country: 'Italy', aliases: ['Veneza', 'Itália'] },
  { city: 'Bergamo', country: 'Italy', aliases: ['Itália'] },
  { city: 'Paris', country: 'France', aliases: ['França'] },
  { city: 'Marseille', country: 'France', aliases: ['Marselha', 'França'] },
  { city: 'Nice', country: 'France', aliases: ['Niça', 'França'] },
  { city: 'Berlin', country: 'Germany', aliases: ['Berlim', 'Alemanha'] },
  { city: 'Munich', country: 'Germany', aliases: ['Munique', 'Alemanha'] },
  { city: 'Frankfurt', country: 'Germany', aliases: ['Alemanha'] },
  { city: 'London', country: 'United Kingdom', aliases: ['Londres', 'Reino Unido'] },
  { city: 'Edinburgh', country: 'United Kingdom', aliases: ['Edimburgo', 'Reino Unido'] },
  { city: 'Amsterdam', country: 'Netherlands', aliases: ['Amesterdão', 'Holanda', 'Países Baixos'] },
  { city: 'Eindhoven', country: 'Netherlands', aliases: ['Holanda', 'Países Baixos'] },
  { city: 'Athens', country: 'Greece', aliases: ['Atenas', 'Grécia'] },
  { city: 'Thessaloniki', country: 'Greece', aliases: ['Salónica', 'Tessalónica', 'Grécia'] },
  { city: 'Vienna', country: 'Austria', aliases: ['Viena', 'Áustria'] },
  { city: 'Prague', country: 'Czech Republic', aliases: ['Praga', 'República Checa'] },
  { city: 'Budapest', country: 'Hungary', aliases: ['Budapeste', 'Hungria'] },
  { city: 'Zagreb', country: 'Croatia', aliases: ['Zagrebe', 'Croácia'] },
  { city: 'Split', country: 'Croatia', aliases: ['Croácia'] },
  { city: 'Dubrovnik', country: 'Croatia', aliases: ['Croácia'] },
  { city: 'Sofia', country: 'Bulgaria', aliases: ['Sófia', 'Bulgária'] },
  { city: 'Bucharest', country: 'Romania', aliases: ['Bucareste', 'Roménia'] },
  { city: 'Copenhagen', country: 'Denmark', aliases: ['Copenhaga', 'Dinamarca'] },
  { city: 'Oslo', country: 'Norway', aliases: ['Noruega'] },
  { city: 'Stockholm', country: 'Sweden', aliases: ['Estocolmo', 'Suécia'] },
  { city: 'Helsinki', country: 'Finland', aliases: ['Helsínquia', 'Finlândia'] },
  { city: 'Riga', country: 'Latvia', aliases: ['Letónia'] },
  { city: 'Vilnius', country: 'Lithuania', aliases: ['Lituânia'] },
  { city: 'Tallinn', country: 'Estonia', aliases: ['Tallinn', 'Estónia'] },
  { city: 'Dublin', country: 'Ireland', aliases: ['Irlanda'] },
  { city: 'Brussels', country: 'Belgium', aliases: ['Bruxelas', 'Bélgica'] },
  { city: 'Istanbul', country: 'Turkey', aliases: ['Istambul', 'Turquia'] },
  { city: 'Tel Aviv', country: 'Israel', aliases: [] },
  { city: 'Marrakech', country: 'Morocco', aliases: ['Marraquexe', 'Marrocos'] },
];

export default function TripPlanner() {
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    destination: '',
    country: '',
    start_date: '',
    end_date: '',
    start_time: '',
    end_time: '',
    travelers: 1,
    notes: '',
  });

  // Autocomplete state
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const destRef = useRef(null);
  const suggestionsRef = useRef(null);

  // Close suggestions on outside click
  useEffect(() => {
    const handleClick = (e) => {
      if (
        destRef.current && !destRef.current.contains(e.target) &&
        suggestionsRef.current && !suggestionsRef.current.contains(e.target)
      ) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const normalize = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const findCityByDestination = (value) => {
    const normalizedValue = normalize(value.trim());
    return CITIES.find((city) => {
      if (normalize(city.city) === normalizedValue) return true;
      if (normalize(city.country) === normalizedValue) return true;
      return city.aliases.some((alias) => normalize(alias) === normalizedValue);
    });
  };

  const handleDestinationChange = (val) => {
    setError('');
    setForm({ ...form, destination: val, country: '' });
    if (val.length < 1) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    const q = normalize(val);
    const matches = CITIES.filter((c) => {
      if (normalize(c.city).includes(q)) return true;
      if (normalize(c.country).includes(q)) return true;
      return c.aliases.some((a) => normalize(a).includes(q));
    }).slice(0, 8);
    setSuggestions(matches);
    setShowSuggestions(matches.length > 0);
    setHighlightIdx(-1);
  };

  const selectCity = (city) => {
    setForm({ ...form, destination: city.city, country: city.country });
    setShowSuggestions(false);
    setSuggestions([]);
  };

  const handleDestKeyDown = (e) => {
    if (!showSuggestions) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && highlightIdx >= 0) {
      e.preventDefault();
      selectCity(suggestions[highlightIdx]);
    } else if (e.key === 'Escape') {
      setShowSuggestions(false);
    }
  };

  useEffect(() => {
    loadTrips();
  }, []);

  const loadTrips = async () => {
    try {
      const data = await api.get('/trips');
      setTrips(data);
    } catch (err) {
      setError(err.message || 'Não foi possível carregar as viagens.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const matchedCity = findCityByDestination(form.destination);
    const payload = {
      ...form,
      country: form.country || matchedCity?.country || '',
      travelers: form.travelers || 1,
    };

    if (!payload.country) {
      setError('Preenche o país ou escolhe um destino da lista.');
      setSaving(false);
      return;
    }

    setSaving(true);

    try {
      await api.post('/trips', payload);
      await loadTrips();
      setForm({ destination: '', country: '', start_date: '', end_date: '', start_time: '', end_time: '', travelers: 1, notes: '' });
      setShowForm(false);
    } catch (err) {
      setError(err.message || 'Não foi possível criar a viagem.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await api.delete(`/trips/${id}`);
      setTrips((prev) => prev.filter((t) => t.id !== id));
    } catch {
      // silently fail
    }
  };

  const totalSpent = trips.reduce((sum, t) => sum + (t.total_expense || 0), 0);

  const getNights = (start, end) => {
    const startDate = new Date(start);
    const endDate = new Date(end);
    return Math.round((endDate - startDate) / (1000 * 60 * 60 * 24));
  };

  const getStatus = (start, end) => {
    const now = new Date();
    const startDate = new Date(start);
    const endDate = new Date(end);
    if (now > endDate) return { label: 'Concluída', color: 'bg-slate-100 text-slate-600' };
    if (now >= startDate && now <= endDate)
      return { label: 'Agora', color: 'bg-emerald-100 text-emerald-700' };
    return { label: 'Planeada', color: 'bg-blue-100 text-blue-700' };
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex items-start justify-between mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
            <Calendar className="w-7 h-7 text-blue-600 dark:text-blue-400" />
            Planeador de Viagens
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1">
            {trips.length} viage{trips.length !== 1 ? 'ns' : 'm'} • €
            {totalSpent.toFixed(0)} total gasto
          </p>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className={showForm ? 'btn-secondary' : 'btn-primary'}
        >
          {showForm ? (
            <>
              <X className="w-4 h-4 inline mr-1" /> Cancelar
            </>
          ) : (
            <>
              <Plus className="w-4 h-4 inline mr-1" /> Nova viagem
            </>
          )}
        </button>
      </div>

      {/* Add Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="card mb-6">
          <h3 className="font-semibold text-slate-900 dark:text-white mb-4">Nova viagem</h3>
          {error && <p className="mb-4 text-sm text-red-500">{error}</p>}
          <div className="grid sm:grid-cols-2 gap-4 mb-4">
            <div className="relative">
              <label className="label">Destino</label>
              <div className="relative">
                <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  ref={destRef}
                  type="text"
                  value={form.destination}
                  onChange={(e) => handleDestinationChange(e.target.value)}
                  onFocus={() => { if (suggestions.length > 0) setShowSuggestions(true); }}
                  onKeyDown={handleDestKeyDown}
                  className="input pl-9"
                  placeholder="Ex: Sófia, Barcelona..."
                  required
                  autoComplete="off"
                />
              </div>
              {showSuggestions && (
                <ul
                  ref={suggestionsRef}
                  className="absolute z-50 left-0 right-0 mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-60 overflow-y-auto"
                >
                  {suggestions.map((s, i) => (
                    <li
                      key={`${s.city}-${s.country}`}
                      onClick={() => selectCity(s)}
                      className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                        i === highlightIdx
                          ? 'bg-blue-50 dark:bg-blue-900/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
                      }`}
                    >
                      <MapPin className="w-4 h-4 text-blue-500 flex-shrink-0" />
                      <div>
                        <span className="font-medium text-slate-900 dark:text-white">{s.city}</span>
                        <span className="text-slate-400 ml-2 text-sm">{s.country}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <label className="label">País</label>
              <input
                type="text"
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })}
                className="input"
                placeholder="Preenchido automaticamente"
                required
              />
            </div>
            <div>
              <label className="label">Data início</label>
              <input
                type="date"
                value={form.start_date}
                onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Data fim</label>
              <input
                type="date"
                value={form.end_date}
                onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label">Hora chegada <span className="font-normal text-slate-400 text-xs">(opcional)</span></label>
              <input
                type="time"
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="label">Hora partida <span className="font-normal text-slate-400 text-xs">(opcional)</span></label>
              <input
                type="time"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="label">Viajantes</label>
              <div className="relative">
                <Users className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={form.travelers}
                  onChange={(e) => setForm({ ...form, travelers: parseInt(e.target.value) || 1 })}
                  className="input pl-9"
                />
              </div>
            </div>
          </div>
          <div className="mb-4">
            <label className="label">Notas</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="input min-h-[80px] resize-y"
              placeholder="Notas sobre a viagem..."
            />
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="btn-secondary"
            >
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'A criar...' : 'Criar viagem'}
            </button>
          </div>
        </form>
      )}

      {/* Trips List */}
      {trips.length === 0 ? (
        <div className="card text-center py-12">
          <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500">Ainda não tens nenhuma viagem planeada.</p>
          <p className="text-sm text-slate-400 mt-1">
            Cria a tua primeira viagem para receber sugestões de sítios, comida e alojamento.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {trips.map((trip) => {
            const nights = getNights(trip.start_date, trip.end_date);
            const status = getStatus(trip.start_date, trip.end_date);

            return (
              <div key={trip.id} className="card hover:shadow-md transition-shadow">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 bg-blue-50 rounded-xl flex items-center justify-center flex-shrink-0">
                    <Calendar className="w-5 h-5 text-blue-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <Link
                        to={`/trips/${trip.id}`}
                        className="font-semibold text-slate-900 dark:text-white hover:text-brand-600 dark:hover:text-brand-400 transition-colors"
                      >
                        {trip.destination}
                      </Link>
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full font-medium ${status.color}`}
                      >
                        {status.label}
                      </span>
                    </div>
                    <p className="text-sm text-slate-500">{trip.country}</p>
                    <div className="flex items-center gap-3 mt-2 text-sm text-slate-500">
                      <span>
                        {new Date(trip.start_date).toLocaleDateString('pt-PT', {
                          day: 'numeric',
                          month: 'short',
                        })}
                        {' → '}
                        {new Date(trip.end_date).toLocaleDateString('pt-PT', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                      <span className="text-slate-300">•</span>
                      <span>
                        {nights} noite{nights !== 1 ? 's' : ''}
                      </span>
                      {trip.travelers > 1 && (
                        <>
                          <span className="text-slate-300">•</span>
                          <span className="flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            {trip.travelers}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {trip.total_expense > 0 && (
                      <span className="text-lg font-semibold text-slate-900 dark:text-white">
                        €{trip.total_expense.toFixed(0)}
                      </span>
                    )}
                    <div className="flex items-center gap-1">
                      <Link
                        to={`/trips/${trip.id}`}
                        className="btn-secondary text-sm py-1.5 px-3"
                      >
                        Ver
                        <ArrowRight className="w-3.5 h-3.5 inline ml-1" />
                      </Link>
                      <button
                        onClick={() => handleDelete(trip.id)}
                        className="p-2 text-slate-400 hover:text-red-500 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
