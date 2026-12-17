import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import PlacePhoto from '../components/PlacePhoto';
import Flag from '../components/Flag';
import PlacesPicker from '../components/PlacesPicker';
import TripWhenPicker from '../components/TripWhenPicker';
import {
  citiesLabel,
  countriesLabel,
  isFlexible,
  tripCities,
  tripNights,
  tripStatus,
  whenLabel,
} from '../lib/trips';
import {
  Calendar,
  Plus,
  X,
  Trash2,
  ArrowRight,
  Loader2,
  MapPin,
  Users,
  Sparkles,
} from 'lucide-react';

const EMPTY_FORM = {
  cities: [],
  date_mode: 'exact',
  start_date: '',
  end_date: '',
  start_time: '',
  end_time: '',
  approx_days: 7,
  months: [],
  travelers: 1,
  notes: '',
  generate_plan: true,
};

export default function TripPlanner() {
  const navigate = useNavigate();
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);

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

    if (form.cities.length === 0) {
      setError('Adiciona pelo menos um sítio.');
      return;
    }

    const flexible = form.date_mode === 'flexible';
    if (flexible) {
      if (!form.approx_days) {
        setError('Diz mais ou menos quantos dias vai durar.');
        return;
      }
      if (form.months.length === 0) {
        setError('Escolhe pelo menos um mês.');
        return;
      }
    } else if (!form.start_date || !form.end_date) {
      setError('Preenche as datas de início e fim.');
      return;
    } else if (form.end_date < form.start_date) {
      setError('A data de fim é anterior à de início.');
      return;
    }

    const payload = {
      cities: form.cities,
      date_mode: form.date_mode,
      travelers: form.travelers || 1,
      notes: form.notes || null,
      ...(flexible
        ? { approx_days: form.approx_days, months: form.months }
        : {
            start_date: form.start_date,
            end_date: form.end_date,
            start_time: form.start_time || null,
            end_time: form.end_time || null,
          }),
    };

    setSaving(true);
    try {
      const created = await api.post('/trips', payload);
      setForm(EMPTY_FORM);
      setShowForm(false);
      // O plano é o ponto da viagem — vai-se direito a ele em vez de voltar à lista.
      if (form.generate_plan) {
        navigate(`/trips/${created.id}`, { state: { autoPlan: true } });
        return;
      }
      await loadTrips();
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
  const ideias = trips.filter(isFlexible).length;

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
            {trips.length} viage{trips.length !== 1 ? 'ns' : 'm'}
            {ideias > 0 && ` • ${ideias} por marcar`}
            {' • €'}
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
        <form onSubmit={handleSubmit} className="card mb-6 space-y-5">
          <h3 className="font-semibold text-slate-900 dark:text-white">Nova viagem</h3>
          {error && <p className="text-sm text-red-500">{error}</p>}

          <div>
            <label className="label">Sítios</label>
            <PlacesPicker
              value={form.cities}
              onChange={(cities) => { setForm((f) => ({ ...f, cities })); setError(''); }}
              onError={setError}
            />
          </div>

          <TripWhenPicker value={form} onChange={(next) => setForm((f) => ({ ...f, ...next }))} />

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Viajantes</label>
              <div className="relative">
                <Users className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={form.travelers}
                  onChange={(e) => setForm({ ...form, travelers: parseInt(e.target.value, 10) || 1 })}
                  className="input pl-9"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="label">
              O que queres fazer{' '}
              <span className="font-normal text-slate-400 text-xs">(vai como pedido à IA)</span>
            </label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="input min-h-[80px] resize-y"
              placeholder="Ex: quero ir ao Neuschwanstein, aos Alpes bávaros e à Frauenkirche. Pouca nightlife."
            />
          </div>

          <label className="flex items-start gap-3 p-3 rounded-xl bg-purple-50 dark:bg-purple-900/20 border border-purple-200/60 dark:border-purple-800/40 cursor-pointer">
            <input
              type="checkbox"
              checked={form.generate_plan}
              onChange={(e) => setForm({ ...form, generate_plan: e.target.checked })}
              className="mt-0.5 w-4 h-4 accent-purple-600"
            />
            <span>
              <span className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-white">
                <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                Gerar já o plano com IA
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Abre a viagem e começa a montar o dia-a-dia a partir do que escreveste. Pode demorar alguns minutos.
              </span>
            </span>
          </label>

          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'A criar...' : form.generate_plan ? 'Criar e gerar plano' : 'Criar viagem'}
            </button>
          </div>
        </form>
      )}

      {/* Trips List */}
      {trips.length === 0 ? (
        <div className="card text-center py-12">
          <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500 dark:text-slate-400">Ainda não tens nenhuma viagem planeada.</p>
          <p className="text-sm text-slate-400 mt-1">
            Ainda sem datas? Escolhe os sítios, quantos dias e em que meses.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {trips.map((trip) => {
            const status = tripStatus(trip);
            const cities = tripCities(trip);
            const flexible = isFlexible(trip);
            const nights = tripNights(trip);

            return (
              <div key={trip.id} className="card hover:shadow-md transition-shadow">
                <div className="flex items-start gap-4">
                  <Link
                    to={`/trips/${trip.id}`}
                    className="relative w-24 h-24 sm:w-32 sm:h-24 rounded-xl overflow-hidden shrink-0"
                  >
                    <PlacePhoto
                      query={trip.destination}
                      context={trip.country}
                      alt={trip.destination}
                      className="w-full h-full"
                      creditOnHover
                      insideLink
                    />
                    <Flag
                      country={trip.country}
                      className="absolute bottom-1.5 left-1.5 w-6 h-4"
                    />
                  </Link>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <Link
                        to={`/trips/${trip.id}`}
                        className="font-semibold text-slate-900 dark:text-white hover:text-brand-600 dark:hover:text-brand-400 transition-colors"
                      >
                        {citiesLabel(trip)}
                      </Link>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${status.color}`}>
                        {status.label}
                      </span>
                      {cities.length > 1 && (
                        <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400 inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {cities.length} sítios
                        </span>
                      )}
                    </div>
                    {countriesLabel(trip) && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">{countriesLabel(trip)}</p>
                    )}
                    <div className="flex items-center gap-3 mt-2 text-sm text-slate-500 flex-wrap dark:text-slate-400">
                      <span>{whenLabel(trip)}</span>
                      {!flexible && (
                        <>
                          <span className="text-slate-300">•</span>
                          <span>
                            {nights} noite{nights !== 1 ? 's' : ''}
                          </span>
                        </>
                      )}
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
