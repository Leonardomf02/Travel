import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate, useLocation } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import AIItinerary from '../components/AIItinerary';
import PlacesPicker from '../components/PlacesPicker';
import TripWhenPicker from '../components/TripWhenPicker';
import Flag from '../components/Flag';
import {
  citiesLabel,
  countriesLabel,
  isFlexible,
  tripCities,
  tripDays,
  tripNights,
  whenLabel,
} from '../lib/trips';
import {
  ArrowLeft,
  Calendar,
  MapPin,
  Eye,
  Utensils,
  Home,
  DollarSign,
  Plus,
  X,
  Trash2,
  Edit3,
  ExternalLink,
  Loader2,
  Star,
  Clock,
  Ticket,
  Navigation,
  Coffee,
  ChefHat,
  Landmark,
  TreePine,
  Church,
  Mountain,
  ShoppingBag,
  Map as MapIcon,
  Sparkles,
  Wand2,
  Users,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Globe,
  Camera,
} from 'lucide-react';

const EXPENSE_CATEGORIES = ['Voos', 'Alojamento', 'Comida', 'Transporte', 'Atividades', 'Outros'];

const CATEGORY_ICONS = {
  Voos: '✈️',
  Alojamento: '🏠',
  Comida: '🍽️',
  Transporte: '🚌',
  Atividades: '🎯',
  Outros: '📦',
};

const wikiImageCache = new Map();     // query -> first image url
const wikiGalleryCache = new Map();   // query -> [url, url, ...]
const INITIAL_SHOW = 6;

async function _fetchWikiImages(searchQuery, signal, limit = 8) {
  // Fetch multiple images from Wikipedia pages
  const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchQuery)}&gsrlimit=${limit}&prop=pageimages&pithumbsize=800&format=json&origin=*`;
  const r = await fetch(url, { signal });
  const data = await r.json();
  const pages = data?.query?.pages;
  const imgs = [];
  if (pages) {
    const sorted = Object.values(pages).sort((a, b) => (a.index || 999) - (b.index || 999));
    for (const page of sorted) {
      if (page?.thumbnail?.source) imgs.push(page.thumbnail.source);
    }
  }
  return imgs;
}

async function _fetchCommonsImages(searchQuery, signal, limit = 6) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchQuery)}&gsrnamespace=6&gsrlimit=${limit}&prop=imageinfo&iiprop=url&iiurlwidth=800&format=json&origin=*`;
  const r = await fetch(url, { signal });
  const data = await r.json();
  const pages = data?.query?.pages;
  const imgs = [];
  if (pages) {
    for (const page of Object.values(pages)) {
      const info = page?.imageinfo?.[0];
      if (info?.thumburl) imgs.push(info.thumburl);
    }
  }
  return imgs;
}

async function _fetchAllImages(query, signal) {
  const cached = wikiGalleryCache.get(query);
  if (cached) return cached;

  const seen = new Set();
  const all = [];

  // Strategy 1: Wikipedia (multiple pages)
  try {
    const imgs = await _fetchWikiImages(query, signal, 8);
    for (const u of imgs) { if (!seen.has(u)) { seen.add(u); all.push(u); } }
  } catch { /* ignore */ }

  // Strategy 2: simplified query
  const simpler = query.split(/\s+/).slice(0, 2).join(' ');
  if (simpler !== query && all.length < 6) {
    try {
      const imgs = await _fetchWikiImages(simpler, signal, 5);
      for (const u of imgs) { if (!seen.has(u)) { seen.add(u); all.push(u); } }
    } catch { /* ignore */ }
  }

  // Strategy 3: Wikimedia Commons
  if (all.length < 6) {
    try {
      const imgs = await _fetchCommonsImages(query, signal, 6);
      for (const u of imgs) { if (!seen.has(u)) { seen.add(u); all.push(u); } }
    } catch { /* ignore */ }
  }

  if (all.length > 0) {
    wikiGalleryCache.set(query, all);
    if (!wikiImageCache.has(query)) wikiImageCache.set(query, all[0]);
  }
  return all;
}

/* Single-image component for cards (shows first image, with photo count badge) */
function WikiImage({ query, className, fallbackIcon: FallbackIcon = MapPin, showCount = false }) {
  const [src, setSrc] = useState(() => wikiImageCache.get(query) || null);
  const [count, setCount] = useState(() => wikiGalleryCache.get(query)?.length || 0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // If already cached, just use it
    if (wikiImageCache.has(query)) {
      setSrc(wikiImageCache.get(query));
      setCount(wikiGalleryCache.get(query)?.length || 0);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    _fetchAllImages(query, controller.signal)
      .then((imgs) => {
        if (cancelled) return;
        if (imgs.length > 0) {
          setSrc(imgs[0]);
          setCount(imgs.length);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => { cancelled = true; controller.abort(); };
  }, [query]); // Only depend on query - NOT on src/failed

  if (src) {
    return (
      <div className={`${className} relative`}>
        <img src={src} alt="" className="w-full h-full object-cover" loading="lazy" />
        {showCount && count > 1 && (
          <span className="absolute bottom-2 right-2 text-[10px] font-medium text-white bg-black/50 backdrop-blur-sm px-1.5 py-0.5 rounded-md flex items-center gap-0.5">
            <Camera className="w-2.5 h-2.5" />{count}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className={`${className} bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-700 dark:to-slate-800 flex items-center justify-center`}>
      <FallbackIcon className="w-10 h-10 text-slate-400 dark:text-slate-600" />
    </div>
  );
}

/* Multi-image gallery with navigation for the detail modal */
function WikiGallery({ query, className, fallbackIcon: FallbackIcon = MapPin }) {
  const [images, setImages] = useState(wikiGalleryCache.get(query) || []);
  const [idx, setIdx] = useState(0);
  const [loading, setLoading] = useState(images.length === 0);

  useEffect(() => {
    if (images.length > 0) return;
    let cancelled = false;
    const controller = new AbortController();

    _fetchAllImages(query, controller.signal)
      .then((imgs) => { if (!cancelled) { setImages(imgs); setLoading(false); } })
      .catch(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; controller.abort(); };
  }, [query]);

  const prev = () => setIdx((i) => (i - 1 + images.length) % images.length);
  const next = () => setIdx((i) => (i + 1) % images.length);

  if (loading) {
    return (
      <div className={`${className} bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-700 dark:to-slate-800 flex items-center justify-center`}>
        <Loader2 className="w-8 h-8 text-slate-400 animate-spin" />
      </div>
    );
  }

  if (images.length === 0) {
    return (
      <div className={`${className} bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-700 dark:to-slate-800 flex items-center justify-center`}>
        <FallbackIcon className="w-12 h-12 text-slate-400 dark:text-slate-600" />
      </div>
    );
  }

  return (
    <div className={`${className} relative group/gallery`}>
      <img src={images[idx]} alt="" className="w-full h-full object-cover transition-opacity duration-300" />

      {/* Navigation arrows */}
      {images.length > 1 && (
        <>
          <button
            onClick={(e) => { e.stopPropagation(); prev(); }}
            className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white opacity-0 group-hover/gallery:opacity-100 hover:bg-black/60 transition-all"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); next(); }}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white opacity-0 group-hover/gallery:opacity-100 hover:bg-black/60 transition-all"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </>
      )}

      {/* Dots indicator */}
      {images.length > 1 && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1">
          {images.map((_, i) => (
            <button
              key={i}
              onClick={(e) => { e.stopPropagation(); setIdx(i); }}
              className={`w-1.5 h-1.5 rounded-full transition-all ${i === idx ? 'bg-white w-3' : 'bg-white/50 hover:bg-white/70'}`}
            />
          ))}
        </div>
      )}

      {/* Photo count */}
      <span className="absolute top-2 right-2 text-[10px] font-medium text-white bg-black/40 backdrop-blur-sm px-2 py-0.5 rounded-full flex items-center gap-1">
        <Camera className="w-3 h-3" />
        {idx + 1}/{images.length}
      </span>

      {/* Thumbnail strip */}
      {images.length > 1 && (
        <div className="absolute bottom-8 left-2 right-2 flex gap-1 justify-center opacity-0 group-hover/gallery:opacity-100 transition-opacity">
          {images.slice(0, 8).map((img, i) => (
            <button
              key={i}
              onClick={(e) => { e.stopPropagation(); setIdx(i); }}
              className={`w-10 h-7 rounded overflow-hidden border-2 transition-all flex-shrink-0 ${i === idx ? 'border-white shadow-lg scale-110' : 'border-transparent opacity-70 hover:opacity-100'}`}
            >
              <img src={img} alt="" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function TripDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [trip, setTrip] = useState(null);
  const [suggestions, setSuggestions] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Vindo do "Criar viagem" com o plano pedido: abre logo no separador do plano.
  const autoPlan = Boolean(location.state?.autoPlan);
  const [activeTab, setActiveTab] = useState(autoPlan ? 'plan' : 'overview');
  const [selectedItem, setSelectedItem] = useState(null);
  const [showAllFree, setShowAllFree] = useState(false);
  const [showAllPaid, setShowAllPaid] = useState(false);
  const [showAllFood, setShowAllFood] = useState(false);

  // Expense form
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [expenseForm, setExpenseForm] = useState({
    category: 'Comida',
    amount: '',
    description: '',
  });
  const [savingExpense, setSavingExpense] = useState(false);

  // Edit trip
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [editError, setEditError] = useState('');
  const [savingTrip, setSavingTrip] = useState(false);

  // Cidade em foco nos separadores de sugestões (uma viagem pode ter várias).
  const [focusIdx, setFocusIdx] = useState(0);
  const cities = trip ? tripCities(trip) : [];
  const focus = cities[focusIdx] || cities[0] || null;
  const focusCity = focus?.city || trip?.destination || '';
  const focusCountry = focus?.country || trip?.country || '';

  useEffect(() => {
    loadData();
  }, [id]);

  const loadData = async () => {
    try {
      const tripData = await api.get(`/trips/${id}`);
      setTrip(tripData);
    } catch {
      navigate('/trips');
    } finally {
      setLoading(false);
    }
  };

  // Sugestões (sítios/comida/alojamento) da cidade em foco.
  useEffect(() => {
    if (!trip || !focusCity) return;
    let cancelled = false;

    setLoadingSuggestions(true);
    setSuggestions(null);
    setShowAllFree(false);
    setShowAllPaid(false);
    setShowAllFood(false);

    api
      .post('/ai/suggestions', {
        destination: focusCity,
        country: focusCountry,
        nights: tripNights(trip) || 3,
        travelers: trip.travelers || 1,
        check_in: trip.start_date,
        check_out: trip.end_date,
      })
      .then((data) => { if (!cancelled) setSuggestions(data); })
      .catch(() => { if (!cancelled) setSuggestions(null); })
      .finally(() => { if (!cancelled) setLoadingSuggestions(false); });

    return () => { cancelled = true; };
  }, [trip?.id, focusCity, focusCountry, trip?.start_date, trip?.end_date, trip?.travelers]);

  const handleAddExpense = async (e) => {
    e.preventDefault();
    if (!expenseForm.amount) return;
    setSavingExpense(true);

    try {
      await api.post(`/trips/${id}/expenses`, {
        category: expenseForm.category,
        amount: parseFloat(expenseForm.amount),
        description: expenseForm.description || null,
      });
      await loadData();
      setExpenseForm({ category: 'Comida', amount: '', description: '' });
      setShowExpenseForm(false);
    } catch {
      // silently fail
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (expenseId) => {
    try {
      await api.delete(`/trips/${id}/expenses/${expenseId}`);
      await loadData();
    } catch {
      // silently fail
    }
  };

  const handleEditTrip = async (e) => {
    e.preventDefault();
    setEditError('');

    const flexible = editForm.date_mode === 'flexible';
    if (!editForm.cities?.length) {
      setEditError('Adiciona pelo menos um sítio.');
      return;
    }
    if (flexible && (!editForm.approx_days || !editForm.months?.length)) {
      setEditError('Indica quantos dias e em que mês(es).');
      return;
    }
    if (!flexible && (!editForm.start_date || !editForm.end_date)) {
      setEditError('Preenche as datas de início e fim.');
      return;
    }

    const payload = {
      cities: editForm.cities,
      date_mode: editForm.date_mode || 'exact',
      travelers: editForm.travelers || 1,
      notes: editForm.notes || null,
      ...(flexible
        ? { approx_days: editForm.approx_days, months: editForm.months }
        : {
            start_date: editForm.start_date,
            end_date: editForm.end_date,
            start_time: editForm.start_time || null,
            end_time: editForm.end_time || null,
          }),
    };

    setSavingTrip(true);
    try {
      await api.put(`/trips/${id}`, payload);
      await loadData();
      setEditing(false);
    } catch (err) {
      setEditError(err.message || 'Não foi possível guardar.');
    } finally {
      setSavingTrip(false);
    }
  };

  const getNights = () => {
    if (!trip) return 0;
    const startDate = new Date(trip.start_date);
    const endDate = new Date(trip.end_date);
    return Math.round((endDate - startDate) / (1000 * 60 * 60 * 24));
  };

  const getExpensesByCategory = () => {
    if (!trip?.expenses) return {};
    return trip.expenses.reduce((acc, exp) => {
      acc[exp.category] = (acc[exp.category] || 0) + exp.amount;
      return acc;
    }, {});
  };

  const handleLoadMore = async () => {
    if (!trip || !suggestions || loadingMore) return;
    setLoadingMore(true);
    try {
      const n = tripNights(trip);
      // Collect existing names to exclude
      const existingAttractions = [
        ...(suggestions.attractions?.free || []).map((i) => i.name),
        ...(suggestions.attractions?.paid || []).map((i) => i.name),
      ];
      const existingFood = (suggestions.food || []).map((i) => i.name);

      const more = await api.post('/ai/suggestions/more', {
        destination: focusCity,
        country: focusCountry,
        nights: n || 3,
        travelers: trip.travelers || 1,
        check_in: trip.start_date,
        check_out: trip.end_date,
        existing_attractions: existingAttractions,
        existing_food: existingFood,
      });

      if (more) {
        setSuggestions((prev) => {
          const merged = { ...prev };
          if (more.attractions?.free?.length) {
            merged.attractions = {
              ...merged.attractions,
              free: [...(merged.attractions?.free || []), ...more.attractions.free],
            };
          }
          if (more.attractions?.paid?.length) {
            merged.attractions = {
              ...merged.attractions,
              paid: [...(merged.attractions?.paid || []), ...more.attractions.paid],
            };
          }
          if (more.food?.length) {
            merged.food = [...(merged.food || []), ...more.food];
          }
          return merged;
        });
        // Expand "show all" so new items are visible
        setShowAllFree(true);
        setShowAllPaid(true);
        setShowAllFood(true);
      }
    } catch {
      // silently fail
    } finally {
      setLoadingMore(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
      </div>
    );
  }

  if (!trip) return null;

  const nights = getNights();
  const flexible = isFlexible(trip);
  const expensesByCategory = getExpensesByCategory();

  const tabs = [
    { key: 'overview', label: 'Resumo', icon: Eye },
    { key: 'plan', label: 'Plano IA', icon: Wand2 },
    { key: 'attractions', label: 'Sítios', icon: MapPin },
    { key: 'food', label: 'Comida', icon: Utensils },
    { key: 'accommodation', label: 'Alojamento', icon: Home },
    { key: 'expenses', label: 'Gastos', icon: DollarSign },
  ];

  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="mb-6">
        <Link
          to="/trips"
          className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700 mb-4 dark:text-slate-400"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar às viagens
        </Link>

        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              {citiesLabel(trip)}
            </h1>
            {tripCities(trip).length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {tripCities(trip).map((c, i) => (
                  <span
                    key={`${c.city}-${i}`}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs text-slate-600 dark:text-slate-300"
                  >
                    <Flag country={c.country} className="w-3.5 h-2.5 rounded-sm" />
                    {c.city}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-3 mt-1 text-slate-500 dark:text-slate-400 flex-wrap">
              {countriesLabel(trip) && (
                <>
                  <span>{countriesLabel(trip)}</span>
                  <span className="text-slate-300">•</span>
                </>
              )}
              {flexible ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 text-sm font-medium">
                  <Calendar className="w-3.5 h-3.5" />
                  Por marcar · {whenLabel(trip)}
                </span>
              ) : (
                <>
                  <span>{whenLabel(trip, { long: true })}</span>
                  <span className="text-slate-300">•</span>
                  <span>
                    {nights} noite{nights !== 1 ? 's' : ''}
                  </span>
                </>
              )}
              {!flexible && (trip.start_time || trip.end_time) && (
                <>
                  <span className="text-slate-300">•</span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {trip.start_time || '?'} → {trip.end_time || '?'}
                  </span>
                </>
              )}
              {trip.travelers > 1 && (
                <>
                  <span className="text-slate-300">•</span>
                  <span className="flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    {trip.travelers} viajantes
                  </span>
                </>
              )}
            </div>
          </div>
          <button
            onClick={() => {
              if (editing) {
                setEditing(false);
              } else {
                setEditForm({
                  cities: tripCities(trip),
                  date_mode: trip.date_mode || 'exact',
                  start_date: trip.start_date,
                  end_date: trip.end_date,
                  start_time: trip.start_time || '',
                  end_time: trip.end_time || '',
                  approx_days: trip.approx_days || tripDays(trip),
                  months: trip.months || [],
                  travelers: trip.travelers || 1,
                  notes: trip.notes || '',
                });
                setEditing(true);
              }
            }}
            className="btn-secondary text-sm flex items-center gap-1.5"
          >
            <Edit3 className="w-3.5 h-3.5" />
            {editing ? 'Cancelar' : 'Editar'}
          </button>
        </div>
      </div>

      {/* Edit Form */}
      {editing && (
        <form onSubmit={handleEditTrip} className="card mb-6 space-y-5">
          {editError && <p className="text-sm text-red-500">{editError}</p>}

          <div>
            <label className="label">Sítios</label>
            <PlacesPicker
              value={editForm.cities || []}
              onChange={(cities) => { setEditForm({ ...editForm, cities }); setEditError(''); }}
              onError={setEditError}
            />
          </div>

          <TripWhenPicker
            value={editForm}
            onChange={(next) => setEditForm({ ...editForm, ...next })}
          />

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Viajantes</label>
              <div className="relative">
                <Users className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={editForm.travelers || 1}
                  onChange={(e) =>
                    setEditForm({ ...editForm, travelers: parseInt(e.target.value, 10) || 1 })
                  }
                  className="input pl-9"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="label">Notas</label>
            <textarea
              value={editForm.notes}
              onChange={(e) =>
                setEditForm({ ...editForm, notes: e.target.value })
              }
              className="input min-h-[80px] resize-y"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="btn-secondary"
            >
              Cancelar
            </button>
            <button type="submit" disabled={savingTrip} className="btn-primary">
              {savingTrip ? 'A guardar...' : 'Guardar'}
            </button>
          </div>
        </form>
      )}

      {/* Tabs */}
      <div className="flex gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl mb-6 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === tab.key
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Cidade em foco — as sugestões são de uma cidade de cada vez */}
      {cities.length > 1 && ['attractions', 'food', 'accommodation'].includes(activeTab) && (
        <div className="flex items-center gap-2 mb-5 flex-wrap">
          <span className="text-xs text-slate-400 dark:text-slate-500">Sugestões para:</span>
          {cities.map((c, i) => (
            <button
              key={`${c.city}-${i}`}
              onClick={() => setFocusIdx(i)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                i === focusIdx
                  ? 'bg-brand-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
              }`}
            >
              <Flag country={c.country} className="w-4 h-3 rounded-sm" />
              {c.city}
            </button>
          ))}
        </div>
      )}

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="grid sm:grid-cols-3 gap-4">
          <div className="card">
            <div className="flex items-center gap-2 mb-2">
              <Calendar className="w-5 h-5 text-blue-500" />
              <h3 className="font-medium text-slate-700 dark:text-slate-300">Duração</h3>
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white">
              {flexible
                ? `~${tripDays(trip)} dia${tripDays(trip) !== 1 ? 's' : ''}`
                : `${nights} noite${nights !== 1 ? 's' : ''}`}
            </p>
            {flexible && (
              <p className="text-xs text-slate-400 mt-1">{whenLabel(trip)} · ainda sem datas</p>
            )}
          </div>
          <div className="card">
            <div className="flex items-center gap-2 mb-2">
              <DollarSign className="w-5 h-5 text-emerald-500" />
              <h3 className="font-medium text-slate-700 dark:text-slate-300">Total gasto</h3>
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white">
              €{(trip.total_expense || 0).toFixed(2)}
            </p>
          </div>
          <div className="card">
            <div className="flex items-center gap-2 mb-2">
              <DollarSign className="w-5 h-5 text-amber-500" />
              <h3 className="font-medium text-slate-700 dark:text-slate-300">Média por noite</h3>
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white">
              €{nights > 0 ? ((trip.total_expense || 0) / nights).toFixed(2) : '0.00'}
            </p>
          </div>

          {trip.notes && (
            <div className="card sm:col-span-3">
              <h3 className="font-medium text-slate-700 mb-2 dark:text-slate-300">Notas</h3>
              <p className="text-slate-600 text-sm whitespace-pre-wrap dark:text-slate-300">
                {trip.notes}
              </p>
            </div>
          )}

          {/* Expense breakdown */}
          {Object.keys(expensesByCategory).length > 0 && (
            <div className="card sm:col-span-3">
              <h3 className="font-medium text-slate-700 dark:text-slate-300 mb-4">Gastos por categoria</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {Object.entries(expensesByCategory).map(([cat, amount]) => (
                  <div
                    key={cat}
                    className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-700 rounded-xl"
                  >
                    <span className="text-xl">{CATEGORY_ICONS[cat] || '📦'}</span>
                    <div>
                      <p className="text-sm text-slate-500 dark:text-slate-400">{cat}</p>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        €{amount.toFixed(2)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'plan' && <AIItinerary trip={trip} profile={user} autoStart={autoPlan} />}

      {activeTab === 'attractions' && (
        loadingSuggestions ? (
          <div className="flex items-center justify-center py-16">
            <div className="text-center">
              <Loader2 className="w-8 h-8 text-brand-600 animate-spin mx-auto mb-3" />
              <p className="text-sm text-slate-500 dark:text-slate-400">A gerar sugestões com IA...</p>
            </div>
          </div>
        ) : suggestions ? (
        <div className="space-y-8">
          {/* Free Attractions */}
          {suggestions.attractions?.free?.length > 0 && (
            <div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
                <Ticket className="w-5 h-5 text-emerald-500" />
                Gratuitos
                <span className="text-xs font-normal text-slate-400 ml-1">({suggestions.attractions.free.length})</span>
              </h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {(showAllFree ? suggestions.attractions.free : suggestions.attractions.free.slice(0, INITIAL_SHOW)).map((item, idx) => (
                  <div
                    key={idx}
                    className="group cursor-pointer bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300"
                    onClick={() => setSelectedItem({ ...item, _type: 'attraction', _isFree: true })}
                  >
                    <div className="relative h-40 overflow-hidden">
                      <WikiImage query={`${item.name} ${focusCity}`} className="w-full h-full" fallbackIcon={Landmark} showCount />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
                      <span className="absolute top-2 left-2 text-[10px] font-medium text-white/90 px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-sm capitalize">{item.category || 'Atração'}</span>
                      <span className="absolute top-2 right-2 text-[10px] font-bold text-white bg-emerald-500/90 px-2 py-0.5 rounded-full">Grátis</span>
                      <h4 className="absolute bottom-2 left-3 right-3 font-bold text-white text-sm leading-tight drop-shadow-lg line-clamp-2">{item.name}</h4>
                    </div>
                    <div className="p-3">
                      {item.neighborhood && (
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1 mb-1">
                          <MapPin className="w-3 h-3" />{item.neighborhood}
                        </p>
                      )}
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">{item.description}</p>
                    </div>
                  </div>
                ))}
              </div>
              {suggestions.attractions.free.length > INITIAL_SHOW && !showAllFree && (
                <button
                  onClick={() => setShowAllFree(true)}
                  className="mt-4 w-full py-2.5 text-sm font-medium text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/20 hover:bg-brand-100 dark:hover:bg-brand-900/30 rounded-xl transition-colors"
                >
                  Mostrar todos ({suggestions.attractions.free.length})
                </button>
              )}
            </div>
          )}

          {/* Paid Attractions */}
          {suggestions.attractions?.paid?.length > 0 && (
            <div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
                <Star className="w-5 h-5 text-amber-500" />
                Pagos
                <span className="text-xs font-normal text-slate-400 ml-1">({suggestions.attractions.paid.length})</span>
              </h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {(showAllPaid ? suggestions.attractions.paid : suggestions.attractions.paid.slice(0, INITIAL_SHOW)).map((item, idx) => (
                  <div
                    key={idx}
                    className="group cursor-pointer bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300"
                    onClick={() => setSelectedItem({ ...item, _type: 'attraction', _isFree: false })}
                  >
                    <div className="relative h-40 overflow-hidden">
                      <WikiImage query={`${item.name} ${focusCity}`} className="w-full h-full" fallbackIcon={Landmark} showCount />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
                      <span className="absolute top-2 left-2 text-[10px] font-medium text-white/90 px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-sm capitalize">{item.category || 'Atração'}</span>
                      {item.price > 0 && (
                        <span className="absolute top-2 right-2 text-xs font-bold text-white bg-amber-500/90 px-2 py-0.5 rounded-full">€{item.price}</span>
                      )}
                      <h4 className="absolute bottom-2 left-3 right-3 font-bold text-white text-sm leading-tight drop-shadow-lg line-clamp-2">{item.name}</h4>
                    </div>
                    <div className="p-3">
                      {item.neighborhood && (
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1 mb-1">
                          <MapPin className="w-3 h-3" />{item.neighborhood}
                        </p>
                      )}
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">{item.description}</p>
                    </div>
                  </div>
                ))}
              </div>
              {suggestions.attractions.paid.length > INITIAL_SHOW && !showAllPaid && (
                <button
                  onClick={() => setShowAllPaid(true)}
                  className="mt-4 w-full py-2.5 text-sm font-medium text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/20 hover:bg-brand-100 dark:hover:bg-brand-900/30 rounded-xl transition-colors"
                >
                  Mostrar todos ({suggestions.attractions.paid.length})
                </button>
              )}
            </div>
          )}

          {/* Load More Button */}
          <button
            onClick={handleLoadMore}
            disabled={loadingMore}
            className="mt-6 w-full py-3 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all flex items-center justify-center gap-2 shadow-md hover:shadow-lg"
          >
            {loadingMore ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                A pedir mais à IA...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Pedir mais sugestões à IA
              </>
            )}
          </button>
        </div>
        ) : (
          <div className="card text-center py-12">
            <MapPin className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-slate-500 dark:text-slate-400 text-sm">Sem sugestões disponíveis.</p>
          </div>
        )
      )}

      {activeTab === 'food' && (
        loadingSuggestions ? (
          <div className="flex items-center justify-center py-16">
            <div className="text-center">
              <Loader2 className="w-8 h-8 text-brand-600 animate-spin mx-auto mb-3" />
              <p className="text-sm text-slate-500 dark:text-slate-400">A gerar sugestões com IA...</p>
            </div>
          </div>
        ) : suggestions?.food?.length > 0 ? (
        <div>
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
            <Utensils className="w-5 h-5 text-orange-500" />
            Onde comer em {focusCity}
            <span className="text-xs font-normal text-slate-400 ml-1">({suggestions.food.length})</span>
          </h3>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {(showAllFood ? suggestions.food : suggestions.food.slice(0, INITIAL_SHOW)).map((item, idx) => (
              <div
                key={idx}
                className="group cursor-pointer bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300"
                onClick={() => setSelectedItem({ ...item, _type: 'food' })}
              >
                <div className="relative h-40 overflow-hidden">
                  <WikiImage query={`${item.name} restaurant ${focusCity}`} className="w-full h-full" fallbackIcon={Utensils} showCount />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
                  <span className="absolute top-2 left-2 text-[10px] font-medium text-white/90 px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-sm">{item.type}</span>
                  <span className="absolute top-2 right-2 text-xs font-bold text-white bg-orange-500/90 px-2 py-0.5 rounded-full">{item.price_range}</span>
                  <h4 className="absolute bottom-2 left-3 right-3 font-bold text-white text-sm leading-tight drop-shadow-lg line-clamp-2">{item.name}</h4>
                </div>
                <div className="p-3">
                  {item.neighborhood && (
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1 mb-1">
                      <MapPin className="w-3 h-3" />{item.neighborhood}
                    </p>
                  )}
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">{item.description}</p>
                  {item.must_try && (
                    <div className="mt-1.5 flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-amber-500 flex-shrink-0" />
                      <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400 truncate">Provar: {item.must_try}</p>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
          {suggestions.food.length > INITIAL_SHOW && !showAllFood && (
            <button
              onClick={() => setShowAllFood(true)}
              className="mt-4 w-full py-2.5 text-sm font-medium text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/20 hover:bg-brand-100 dark:hover:bg-brand-900/30 rounded-xl transition-colors"
            >
              Mostrar todos ({suggestions.food.length})
            </button>
          )}

          {/* Load More Button */}
          <button
            onClick={handleLoadMore}
            disabled={loadingMore}
            className="mt-6 w-full py-3 text-sm font-medium text-white bg-gradient-to-r from-orange-500 to-pink-500 hover:from-orange-600 hover:to-pink-600 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all flex items-center justify-center gap-2 shadow-md hover:shadow-lg"
          >
            {loadingMore ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                A pedir mais à IA...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Pedir mais sugestões à IA
              </>
            )}
          </button>
        </div>
        ) : (
          <div className="card text-center py-12">
            <Utensils className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-slate-500 dark:text-slate-400 text-sm">Sem sugestões de comida.</p>
          </div>
        )
      )}

      {activeTab === 'accommodation' && (
        loadingSuggestions ? (
          <div className="flex items-center justify-center py-16">
            <div className="text-center">
              <Loader2 className="w-8 h-8 text-brand-600 animate-spin mx-auto mb-3" />
              <p className="text-sm text-slate-500 dark:text-slate-400">A gerar sugestões com IA...</p>
            </div>
          </div>
        ) : suggestions?.accommodation ? (
        <div>
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
            <Home className="w-5 h-5 text-purple-500" />
            Alojamento em {focusCity}
          </h3>
          <p className="text-sm text-slate-400 dark:text-slate-500 mb-4 flex items-center gap-3 flex-wrap">
            <span>{whenLabel(trip)}{flexible && ' (preços de referência, datas por marcar)'}</span>
            <span>•</span>
            <span>{nights} noite{nights !== 1 ? 's' : ''}</span>
            <span>•</span>
            <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />{trip.travelers || 1} viajante{(trip.travelers || 1) !== 1 ? 's' : ''}</span>
          </p>
          <div className="grid sm:grid-cols-2 gap-4">
            {Object.entries(suggestions.accommodation).map(([type, info]) => {
              const travelers = trip.travelers || 1;
              const pricePerNight = type === 'hostel' ? info.avg_price * travelers : info.avg_price;
              const totalPrice = pricePerNight * nights;
              const config = {
                hostel: { label: 'Hostel', emoji: '🏨', gradient: 'from-teal-500 to-teal-600', desc: 'Dormitório partilhado, preço por pessoa.', perPerson: true },
                airbnb: { label: 'Airbnb', emoji: '🏠', gradient: 'from-rose-500 to-pink-500', desc: 'Apartamento privado com cozinha, preço por noite total.', perPerson: false },
                hotel_3star: { label: 'Hotel ⭐⭐⭐', emoji: '🏩', gradient: 'from-blue-500 to-blue-600', desc: 'Quarto privado com pequeno-almoço incluído.', perPerson: false },
                hotel_4star: { label: 'Hotel ⭐⭐⭐⭐', emoji: '✨', gradient: 'from-amber-500 to-amber-600', desc: 'Quarto premium com amenidades e serviço superior.', perPerson: false },
              };
              const c = config[type] || { label: type, emoji: '🏠', gradient: 'from-slate-500 to-slate-600', desc: '', perPerson: false };
              return (
                <div key={type} className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden hover:shadow-lg transition-all duration-300">
                  <div className={`bg-gradient-to-br ${c.gradient} px-5 py-4`}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-2xl">{c.emoji}</span>
                        <h4 className="font-bold text-white text-lg">{c.label}</h4>
                      </div>
                      <div className="text-right">
                        <span className="text-2xl font-bold text-white">€{info.avg_price}</span>
                        <span className="text-xs text-white/70 block">{c.perPerson ? '/pessoa/noite' : '/noite'}</span>
                      </div>
                    </div>
                  </div>
                  <div className="p-4 space-y-3">
                    <p className="text-sm text-slate-500 dark:text-slate-400">{c.desc}</p>
                    {c.perPerson && travelers > 1 && (
                      <div className="flex items-center justify-between py-1.5 px-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
                        <span className="text-xs text-blue-600 dark:text-blue-400">{travelers} pessoas × €{info.avg_price}/noite</span>
                        <span className="text-sm font-semibold text-blue-700 dark:text-blue-300">€{pricePerNight}/noite</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between py-2 px-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl">
                      <span className="text-sm text-slate-500 dark:text-slate-400">Total estimado ({nights} noites)</span>
                      <span className="text-lg font-bold text-slate-900 dark:text-white">€{totalPrice.toFixed(0)}</span>
                    </div>
                    <a
                      href={info.booking_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-2 w-full py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium rounded-xl transition-colors"
                    >
                      <ExternalLink className="w-4 h-4" />
                      {type === 'airbnb' ? 'Pesquisar no Airbnb' : 'Pesquisar no Booking.com'}
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        ) : (
          <div className="card text-center py-12">
            <Home className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-slate-500 dark:text-slate-400 text-sm">Sem sugestões de alojamento.</p>
          </div>
        )
      )}

      {activeTab === 'expenses' && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-slate-900 flex items-center gap-2 dark:text-white">
              <DollarSign className="w-5 h-5 text-emerald-500" />
              Gastos da viagem
            </h3>
            <button
              onClick={() => setShowExpenseForm(!showExpenseForm)}
              className={showExpenseForm ? 'btn-secondary text-sm' : 'btn-primary text-sm'}
            >
              {showExpenseForm ? (
                <>
                  <X className="w-4 h-4 inline mr-1" /> Cancelar
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 inline mr-1" /> Adicionar gasto
                </>
              )}
            </button>
          </div>

          {/* Add Expense Form */}
          {showExpenseForm && (
            <form onSubmit={handleAddExpense} className="card mb-4">
              <div className="grid sm:grid-cols-3 gap-4 mb-4">
                <div>
                  <label className="label">Categoria</label>
                  <select
                    value={expenseForm.category}
                    onChange={(e) =>
                      setExpenseForm({ ...expenseForm, category: e.target.value })
                    }
                    className="input"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">Valor (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={expenseForm.amount}
                    onChange={(e) =>
                      setExpenseForm({ ...expenseForm, amount: e.target.value })
                    }
                    className="input"
                    placeholder="0.00"
                    required
                  />
                </div>
                <div>
                  <label className="label">Descrição</label>
                  <input
                    type="text"
                    value={expenseForm.description}
                    onChange={(e) =>
                      setExpenseForm({
                        ...expenseForm,
                        description: e.target.value,
                      })
                    }
                    className="input"
                    placeholder="Opcional"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowExpenseForm(false)}
                  className="btn-secondary"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingExpense}
                  className="btn-primary"
                >
                  {savingExpense ? 'A guardar...' : 'Adicionar'}
                </button>
              </div>
            </form>
          )}

          {/* Summary */}
          <div className="card mb-4">
            <div className="flex items-center justify-between mb-4">
              <h4 className="font-medium text-slate-700 dark:text-slate-300">Total</h4>
              <span className="text-2xl font-bold text-slate-900 dark:text-white">
                €{(trip.total_expense || 0).toFixed(2)}
              </span>
            </div>
            {Object.keys(expensesByCategory).length > 0 && (
              <div className="space-y-2">
                {Object.entries(expensesByCategory)
                  .sort(([, a], [, b]) => b - a)
                  .map(([cat, amount]) => {
                    const percent =
                      trip.total_expense > 0
                        ? (amount / trip.total_expense) * 100
                        : 0;
                    return (
                      <div key={cat}>
                        <div className="flex items-center justify-between text-sm mb-1">
                          <span className="text-slate-600 dark:text-slate-300">
                            {CATEGORY_ICONS[cat] || '📦'} {cat}
                          </span>
                          <span className="font-medium text-slate-900 dark:text-white">
                            €{amount.toFixed(2)}{' '}
                            <span className="text-slate-400">
                              ({percent.toFixed(0)}%)
                            </span>
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-brand-500 rounded-full transition-all"
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Expense List */}
          {trip.expenses && trip.expenses.length > 0 ? (
            <div className="space-y-2">
              {trip.expenses.map((exp) => (
                  <div key={exp.id}
                  className="flex items-center justify-between py-3 px-4 bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 rounded-xl"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">
                      {CATEGORY_ICONS[exp.category] || '📦'}
                    </span>
                    <div>
                      <p className="text-sm font-medium text-slate-900 dark:text-white">
                        {exp.category}
                      </p>
                      {exp.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">{exp.description}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      €{exp.amount.toFixed(2)}
                    </span>
                    <button
                      onClick={() => handleDeleteExpense(exp.id)}
                      className="p-1.5 text-slate-400 hover:text-red-500 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-8">
              <DollarSign className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-slate-500 text-sm dark:text-slate-400">
                Nenhum gasto registado para esta viagem.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Detail Modal - Full Rich View */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4" onClick={() => setSelectedItem(null)}>
          <div className="absolute inset-0 bg-black/70 backdrop-blur-md" />
          <div
            className="relative bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full max-h-[92vh] overflow-hidden shadow-2xl animate-in"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Close button */}
            <button
              onClick={() => setSelectedItem(null)}
              className="absolute top-3 right-3 z-20 p-2 rounded-full bg-black/40 text-white hover:bg-black/60 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Image Gallery with navigation */}
            <div className="relative h-64 sm:h-72 overflow-hidden">
              <WikiGallery
                query={selectedItem._type === 'food' ? `${selectedItem.name} restaurant ${focusCity}` : `${selectedItem.name} ${focusCity}`}
                className="w-full h-full"
                fallbackIcon={selectedItem._type === 'food' ? Utensils : Landmark}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent pointer-events-none" />
              <div className="absolute bottom-4 left-5 right-5">
                <h3 className="text-2xl font-bold text-white drop-shadow-lg leading-tight">{selectedItem.name}</h3>
                {selectedItem.neighborhood && (
                  <p className="text-sm text-white/80 mt-1 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" />{selectedItem.neighborhood}, {focusCity}
                  </p>
                )}
              </div>
            </div>

            {/* Content */}
            <div className="p-5 overflow-y-auto max-h-[calc(92vh-18rem)]">
              {/* Badges Row */}
              <div className="flex flex-wrap items-center gap-2 mb-4">
                {selectedItem.category && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700 px-3 py-1.5 rounded-full capitalize">
                    {selectedItem.category}
                  </span>
                )}
                {selectedItem._type === 'attraction' && selectedItem._isFree && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-900/30 px-3 py-1.5 rounded-full">
                    <Ticket className="w-3 h-3" /> Grátis
                  </span>
                )}
                {selectedItem._type === 'attraction' && !selectedItem._isFree && selectedItem.price > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 bg-amber-100 dark:text-amber-400 dark:bg-amber-900/30 px-3 py-1.5 rounded-full">
                    <Ticket className="w-3 h-3" /> €{selectedItem.price}
                  </span>
                )}
                {selectedItem.type && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700 px-3 py-1.5 rounded-full">
                    {selectedItem.type}
                  </span>
                )}
                {selectedItem.price_range && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-orange-700 bg-orange-100 dark:text-orange-400 dark:bg-orange-900/30 px-3 py-1.5 rounded-full">
                    <DollarSign className="w-3 h-3" /> {selectedItem.price_range}
                  </span>
                )}
              </div>

              {/* Description */}
              <div className="mb-4">
                <h4 className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2">Sobre</h4>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{selectedItem.description}</p>
              </div>

              {/* Must Try - highlighted section for food */}
              {selectedItem.must_try && (
                <div className="mb-4 p-4 bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 rounded-xl border border-amber-200/50 dark:border-amber-700/30">
                  <div className="flex items-center gap-2 mb-1.5">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    <h4 className="text-sm font-bold text-amber-800 dark:text-amber-300">Tens de provar</h4>
                  </div>
                  <p className="text-sm text-amber-700 dark:text-amber-400 font-medium">{selectedItem.must_try}</p>
                </div>
              )}

              {/* Info Grid */}
              <div className="grid grid-cols-2 gap-3 mb-5">
                {selectedItem.neighborhood && (
                  <div className="flex items-start gap-2.5 p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl">
                    <MapPin className="w-4 h-4 text-blue-500 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Zona</p>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-300">{selectedItem.neighborhood}</p>
                    </div>
                  </div>
                )}
                {selectedItem._type === 'attraction' && (
                  <div className="flex items-start gap-2.5 p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl">
                    <Ticket className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Preço</p>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-300">{selectedItem._isFree ? 'Entrada gratuita' : `€${selectedItem.price || '?'} por pessoa`}</p>
                    </div>
                  </div>
                )}
                {selectedItem._type === 'food' && selectedItem.price_range && (
                  <div className="flex items-start gap-2.5 p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl">
                    <DollarSign className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Preço médio</p>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-300">{selectedItem.price_range} por pessoa</p>
                    </div>
                  </div>
                )}
                {selectedItem._type === 'food' && selectedItem.type && (
                  <div className="flex items-start gap-2.5 p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl">
                    <Utensils className="w-4 h-4 text-orange-500 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Tipo</p>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-300">{selectedItem.type}</p>
                    </div>
                  </div>
                )}
                {selectedItem.category && selectedItem._type === 'attraction' && (
                  <div className="flex items-start gap-2.5 p-3 bg-slate-50 dark:bg-slate-700/50 rounded-xl">
                    <Landmark className="w-4 h-4 text-purple-500 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Categoria</p>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-300 capitalize">{selectedItem.category}</p>
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="space-y-2">
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedItem.name + ', ' + focusCity + ', ' + focusCountry)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 w-full py-3 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors shadow-sm"
                >
                  <Navigation className="w-4 h-4" />
                  Abrir no Google Maps
                </a>
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(selectedItem.name + ' ' + focusCity + ' ' + focusCountry)}&tbm=isch`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 w-full py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-300 text-sm font-medium rounded-xl transition-colors"
                >
                  <ImageIcon className="w-4 h-4" />
                  Ver mais fotos no Google
                </a>
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(selectedItem.name + ' ' + focusCity)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 w-full py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-300 text-sm font-medium rounded-xl transition-colors"
                >
                  <Globe className="w-4 h-4" />
                  Pesquisar no Google
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
