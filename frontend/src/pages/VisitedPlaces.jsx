import { useState, useEffect, useMemo } from 'react';
import { api } from '../api';
import Autocomplete from '../components/Autocomplete';
import StarRating from '../components/StarRating';
import Flag from '../components/Flag';
import {
  MapPin,
  Globe2,
  Plus,
  X,
  Trash2,
  Star,
  Euro,
  ChevronDown,
  ChevronUp,
  Edit3,
  Loader2,
} from 'lucide-react';

const EXPENSE_CATEGORIES = ['Voos', 'Alojamento', 'Comida', 'Transporte', 'Atividades', 'Outros'];

function ratingClasses(r) {
  if (r >= 8.5) return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400';
  if (r >= 7) return 'bg-brand-100 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400';
  if (r >= 5) return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
  return 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300';
}

const STAT_TINTS = {
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400',
  brand: 'bg-brand-50 text-brand-600 dark:bg-brand-900/30 dark:text-brand-400',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400',
};

function StatCard({ icon: Icon, value, label, tint }) {
  return (
    <div className="card flex items-center gap-3 py-4">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${STAT_TINTS[tint]}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="min-w-0">
        <p className="text-xl font-bold text-slate-900 dark:text-white leading-none truncate">{value}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{label}</p>
      </div>
    </div>
  );
}

// Badge compacto: uma estrela + número, com cor consoante a nota.
function RatingBadge({ value, className = '' }) {
  if (value == null) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-lg shrink-0 ${ratingClasses(value)} ${className}`}
    >
      <Star className="w-3 h-3 fill-current" />
      {Number(value).toFixed(1)}
      <span className="font-normal opacity-70">/10</span>
    </span>
  );
}

export default function VisitedPlaces() {
  const [places, setPlaces] = useState([]);
  const [countryMeta, setCountryMeta] = useState({}); // country -> { id, rating, notes }
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [expandedCountry, setExpandedCountry] = useState(null);
  const [expandedCity, setExpandedCity] = useState(null);
  const [airports, setAirports] = useState([]);
  const [countries, setCountries] = useState([]);

  // Form de cidade
  const [form, setForm] = useState({
    city: '',
    country: '',
    visit_date: '',
    notes: '',
    rating: 0,
  });
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);

  // Rascunho das notas do país enquanto se edita
  const [notesDraft, setNotesDraft] = useState({}); // country -> string

  // Form de gastos
  const [expenseForm, setExpenseForm] = useState({
    category: 'Comida',
    amount: '',
    description: '',
  });
  const [addingExpenseTo, setAddingExpenseTo] = useState(null);

  useEffect(() => {
    loadAll();
    api.get('/flights/airports').then(setAirports).catch(() => {});
    api.get('/flights/countries').then(setCountries).catch(() => {});
  }, []);

  const cityOptions = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const a of airports) {
      const key = `${a.city}|${a.country}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ label: a.city, sub: a.country, country: a.country });
    }
    return out;
  }, [airports]);

  const countryOptions = useMemo(() => countries.map((c) => ({ label: c })), [countries]);

  // Cidades agrupadas por país, com nota do país (manual) e média das cidades.
  const grouped = useMemo(() => {
    const map = new Map();
    for (const p of places) {
      if (!map.has(p.country)) map.set(p.country, []);
      map.get(p.country).push(p);
    }
    return Array.from(map.entries())
      .map(([country, cities]) => {
        const rated = cities.filter((c) => c.rating != null);
        const avg = rated.length
          ? rated.reduce((s, c) => s + c.rating, 0) / rated.length
          : null;
        const meta = countryMeta[country] || {};
        return {
          country,
          cities: [...cities].sort((a, b) => (b.rating || 0) - (a.rating || 0)),
          avg,
          rating: meta.rating ?? null,
          notes: meta.notes ?? '',
          total: cities.reduce((s, c) => s + (c.total_spent || 0), 0),
        };
      })
      .sort((a, b) => (b.rating ?? b.avg ?? 0) - (a.rating ?? a.avg ?? 0));
  }, [places, countryMeta]);

  const loadAll = async () => {
    try {
      const [cities, countryRatings] = await Promise.all([
        api.get('/visited'),
        api.get('/visited/countries').catch(() => []),
      ]);
      setPlaces(cities);
      setCountryMeta(
        Object.fromEntries(
          countryRatings.map((c) => [c.country, { id: c.id, rating: c.rating, notes: c.notes || '' }])
        )
      );
    } catch {
      // silently fail
    } finally {
      setLoading(false);
    }
  };

  // ─── País ──────────────────────────────────────────────
  const upsertCountry = async (country, patch) => {
    const cur = countryMeta[country] || { rating: null, notes: '' };
    const next = { rating: cur.rating ?? null, notes: cur.notes ?? '', ...patch };
    setCountryMeta((m) => ({ ...m, [country]: { ...cur, ...next } }));
    try {
      const saved = await api.put(`/visited/countries/${encodeURIComponent(country)}`, {
        rating: next.rating,
        notes: next.notes || null,
      });
      setCountryMeta((m) => ({
        ...m,
        [country]: { id: saved.id, rating: saved.rating, notes: saved.notes || '' },
      }));
    } catch {
      // silently fail
    }
  };

  // ─── Cidade ────────────────────────────────────────────
  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        visit_date: form.visit_date || null,
        rating: form.rating || null,
      };
      if (editingId) {
        await api.put(`/visited/${editingId}`, payload);
      } else {
        await api.post('/visited', payload);
      }
      await loadAll();
      resetForm();
    } catch {
      // silently fail
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await api.delete(`/visited/${id}`);
      await loadAll();
    } catch {
      // silently fail
    }
  };

  const handleEdit = (place) => {
    setForm({
      city: place.city,
      country: place.country,
      visit_date: place.visit_date || '',
      notes: place.notes || '',
      rating: place.rating || 0,
    });
    setEditingId(place.id);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const addCityToCountry = (country) => {
    resetForm();
    setForm((f) => ({ ...f, country }));
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const resetForm = () => {
    setForm({ city: '', country: '', visit_date: '', notes: '', rating: 0 });
    setEditingId(null);
    setShowForm(false);
  };

  // ─── Gastos ────────────────────────────────────────────
  const handleAddExpense = async (placeId) => {
    if (!expenseForm.amount) return;
    try {
      await api.post(`/visited/${placeId}/expenses`, {
        category: expenseForm.category,
        amount: parseFloat(expenseForm.amount),
        description: expenseForm.description || null,
      });
      await loadAll();
      setExpenseForm({ category: 'Comida', amount: '', description: '' });
      setAddingExpenseTo(null);
    } catch {
      // silently fail
    }
  };

  const handleDeleteExpense = async (placeId, expenseId) => {
    try {
      await api.delete(`/visited/${placeId}/expenses/${expenseId}`);
      await loadAll();
    } catch {
      // silently fail
    }
  };

  const totalSpentAll = places.reduce((sum, p) => sum + (p.total_spent || 0), 0);
  const totalCountries = grouped.length;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
            <MapPin className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
            Sítios Visitados
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1">
            Os teus países e cidades, com nota de 0 a 10.
          </p>
        </div>
        <button
          onClick={() => (showForm ? resetForm() : setShowForm(true))}
          className={showForm ? 'btn-secondary' : 'btn-primary'}
        >
          {showForm ? (
            <>
              <X className="w-4 h-4 inline mr-1" /> Cancelar
            </>
          ) : (
            <>
              <Plus className="w-4 h-4 inline mr-1" /> Adicionar cidade
            </>
          )}
        </button>
      </div>

      {/* Stats */}
      {grouped.length > 0 && (
        <div className="grid grid-cols-3 gap-3 mb-6">
          <StatCard icon={Globe2} value={totalCountries} label={totalCountries === 1 ? 'País' : 'Países'} tint="emerald" />
          <StatCard icon={MapPin} value={places.length} label={places.length === 1 ? 'Cidade' : 'Cidades'} tint="brand" />
          <StatCard icon={Euro} value={`€${totalSpentAll.toFixed(0)}`} label="Gastos" tint="amber" />
        </div>
      )}

      {/* Form de cidade */}
      {showForm && (
        <form onSubmit={handleSubmit} className="card mb-6">
          <h3 className="font-semibold text-slate-900 dark:text-white mb-4">
            {editingId ? 'Editar cidade' : 'Nova cidade visitada'}
          </h3>
          <div className="grid sm:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="label">Cidade</label>
              <Autocomplete
                value={form.city}
                onChange={(v) => setForm((f) => ({ ...f, city: v }))}
                onPick={(s) => setForm((f) => ({ ...f, city: s.label, country: s.country }))}
                suggestions={cityOptions}
                placeholder="Ex: Lisboa"
                required
              />
            </div>
            <div>
              <label className="label">País</label>
              <Autocomplete
                value={form.country}
                onChange={(v) => setForm((f) => ({ ...f, country: v }))}
                suggestions={countryOptions}
                placeholder="Ex: Portugal"
                required
              />
            </div>
            <div>
              <label className="label">Data da visita</label>
              <input
                type="date"
                value={form.visit_date}
                onChange={(e) => setForm({ ...form, visit_date: e.target.value })}
                className="input"
              />
            </div>
            <div>
              <label className="label">Classificação (0–10)</label>
              <div className="mt-2">
                <StarRating
                  value={form.rating}
                  onChange={(v) => setForm((f) => ({ ...f, rating: v }))}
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
              placeholder="Notas sobre a cidade..."
            />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={resetForm} className="btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'A guardar...' : editingId ? 'Atualizar' : 'Adicionar'}
            </button>
          </div>
        </form>
      )}

      {/* Lista por país */}
      {grouped.length === 0 ? (
        <div className="card text-center py-12">
          <Globe2 className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500">Ainda não adicionaste nenhum país.</p>
          <p className="text-sm text-slate-400 mt-1">
            Adiciona as cidades onde já estiveste — ficam agrupadas por país.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {grouped.map((group) => {
            const open = expandedCountry === group.country;
            const draft = notesDraft[group.country];
            const notesChanged = draft !== undefined && draft !== group.notes;
            return (
              <div
                key={group.country}
                className="card transition-shadow hover:shadow-md"
              >
                {/* Cabeçalho do país */}
                <div
                  className="flex items-center gap-4 cursor-pointer"
                  onClick={() =>
                    setExpandedCountry(open ? null : group.country)
                  }
                >
                  <Flag country={group.country} className="w-12 h-9" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                        {group.country}
                      </h3>
                      <RatingBadge value={group.rating} />
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                      {group.cities.length} cidade{group.cities.length !== 1 ? 's' : ''}
                      {group.avg != null && (
                        <span className="text-slate-400 dark:text-slate-500">
                          {' '}• média {group.avg.toFixed(1)}/10
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {group.total > 0 && (
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        €{group.total.toFixed(0)}
                      </span>
                    )}
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    />
                  </div>
                </div>

                {/* País expandido */}
                {open && (
                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-700 space-y-4">
                    {/* Nota e notas do país */}
                    <div className="p-4 bg-slate-50 dark:bg-slate-700/40 rounded-xl">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                        A tua nota a {group.country}
                      </p>
                      <StarRating
                        value={group.rating || 0}
                        onChange={(v) => upsertCountry(group.country, { rating: v || null })}
                        size="lg"
                      />
                      <textarea
                        value={draft ?? group.notes}
                        onChange={(e) =>
                          setNotesDraft((d) => ({ ...d, [group.country]: e.target.value }))
                        }
                        className="input mt-3 min-h-[64px] resize-y"
                        placeholder={`O que achaste de ${group.country}?`}
                      />
                      {notesChanged && (
                        <div className="flex justify-end gap-2 mt-2">
                          <button
                            onClick={() =>
                              setNotesDraft((d) => {
                                const n = { ...d };
                                delete n[group.country];
                                return n;
                              })
                            }
                            className="btn-secondary text-sm py-1.5 px-3"
                          >
                            Cancelar
                          </button>
                          <button
                            onClick={() =>
                              upsertCountry(group.country, { notes: draft }).then(() =>
                                setNotesDraft((d) => {
                                  const n = { ...d };
                                  delete n[group.country];
                                  return n;
                                })
                              )
                            }
                            className="btn-primary text-sm py-1.5 px-3"
                          >
                            Guardar nota
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Cidades */}
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        Cidades
                      </h4>
                      <button
                        onClick={() => addCityToCountry(group.country)}
                        className="text-xs text-brand-600 hover:text-brand-700 font-medium"
                      >
                        + Adicionar cidade
                      </button>
                    </div>

                    <div className="space-y-2">
                      {group.cities.map((place) => {
                        const cityOpen = expandedCity === place.id;
                        return (
                          <div
                            key={place.id}
                            className="rounded-xl border border-slate-100 dark:border-slate-700 overflow-hidden"
                          >
                            <div
                              className="flex items-center gap-3 p-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/40"
                              onClick={() =>
                                setExpandedCity(cityOpen ? null : place.id)
                              }
                            >
                              <MapPin className="w-4 h-4 text-emerald-500 shrink-0" />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-medium text-slate-900 dark:text-white">
                                    {place.city}
                                  </span>
                                  <RatingBadge value={place.rating} />
                                </div>
                                {place.visit_date && (
                                  <p className="text-xs text-slate-400 mt-0.5">
                                    {new Date(place.visit_date).toLocaleDateString('pt-PT', {
                                      day: 'numeric',
                                      month: 'long',
                                      year: 'numeric',
                                    })}
                                  </p>
                                )}
                              </div>
                              {place.total_spent > 0 && (
                                <span className="text-sm font-medium text-slate-900 dark:text-white">
                                  €{place.total_spent.toFixed(0)}
                                </span>
                              )}
                              {cityOpen ? (
                                <ChevronUp className="w-4 h-4 text-slate-400" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-400" />
                              )}
                            </div>

                            {/* Cidade expandida */}
                            {cityOpen && (
                              <div className="px-3 pb-3 border-t border-slate-100 dark:border-slate-700">
                                {place.notes && (
                                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-3">
                                    {place.notes}
                                  </p>
                                )}

                                {/* Gastos */}
                                <div className="mt-3">
                                  <div className="flex items-center justify-between mb-2">
                                    <h5 className="text-sm font-medium text-slate-700 dark:text-slate-300">
                                      Gastos
                                    </h5>
                                    <button
                                      onClick={() =>
                                        setAddingExpenseTo(
                                          addingExpenseTo === place.id ? null : place.id
                                        )
                                      }
                                      className="text-xs text-brand-600 hover:text-brand-700 font-medium"
                                    >
                                      + Adicionar gasto
                                    </button>
                                  </div>

                                  {place.expenses && place.expenses.length > 0 ? (
                                    <div className="space-y-1.5">
                                      {place.expenses.map((exp) => (
                                        <div
                                          key={exp.id}
                                          className="flex items-center justify-between py-1.5 px-3 bg-slate-50 dark:bg-slate-700/40 rounded-lg text-sm"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span className="font-medium text-slate-700 dark:text-slate-300">
                                              {exp.category}
                                            </span>
                                            {exp.description && (
                                              <span className="text-slate-400 truncate">
                                                — {exp.description}
                                              </span>
                                            )}
                                          </div>
                                          <div className="flex items-center gap-2 shrink-0">
                                            <span className="font-medium text-slate-900 dark:text-white">
                                              €{exp.amount.toFixed(2)}
                                            </span>
                                            <button
                                              onClick={() =>
                                                handleDeleteExpense(place.id, exp.id)
                                              }
                                              className="text-slate-400 hover:text-red-500"
                                            >
                                              <X className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-sm text-slate-400">Sem gastos registados.</p>
                                  )}
                                </div>

                                {/* Form de gasto */}
                                {addingExpenseTo === place.id && (
                                  <div className="mt-3 p-4 bg-slate-50 dark:bg-slate-700/40 rounded-xl">
                                    <div className="grid sm:grid-cols-3 gap-3 mb-3">
                                      <div>
                                        <label className="text-xs font-medium text-slate-500">
                                          Categoria
                                        </label>
                                        <select
                                          value={expenseForm.category}
                                          onChange={(e) =>
                                            setExpenseForm({
                                              ...expenseForm,
                                              category: e.target.value,
                                            })
                                          }
                                          className="input mt-1"
                                        >
                                          {EXPENSE_CATEGORIES.map((c) => (
                                            <option key={c} value={c}>
                                              {c}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div>
                                        <label className="text-xs font-medium text-slate-500">
                                          Valor (€)
                                        </label>
                                        <input
                                          type="number"
                                          step="0.01"
                                          value={expenseForm.amount}
                                          onChange={(e) =>
                                            setExpenseForm({
                                              ...expenseForm,
                                              amount: e.target.value,
                                            })
                                          }
                                          className="input mt-1"
                                          placeholder="0.00"
                                        />
                                      </div>
                                      <div>
                                        <label className="text-xs font-medium text-slate-500">
                                          Descrição
                                        </label>
                                        <input
                                          type="text"
                                          value={expenseForm.description}
                                          onChange={(e) =>
                                            setExpenseForm({
                                              ...expenseForm,
                                              description: e.target.value,
                                            })
                                          }
                                          className="input mt-1"
                                          placeholder="Opcional"
                                        />
                                      </div>
                                    </div>
                                    <div className="flex justify-end gap-2">
                                      <button
                                        onClick={() => setAddingExpenseTo(null)}
                                        className="btn-secondary text-sm py-1.5 px-3"
                                      >
                                        Cancelar
                                      </button>
                                      <button
                                        onClick={() => handleAddExpense(place.id)}
                                        className="btn-primary text-sm py-1.5 px-3"
                                      >
                                        Adicionar
                                      </button>
                                    </div>
                                  </div>
                                )}

                                {/* Ações da cidade */}
                                <div className="flex items-center justify-end gap-2 mt-3">
                                  <button
                                    onClick={() => handleEdit(place)}
                                    className="btn-secondary text-sm py-1.5 px-3 flex items-center gap-1.5"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    Editar
                                  </button>
                                  <button
                                    onClick={() => handleDelete(place.id)}
                                    className="btn-danger text-sm py-1.5 px-3 flex items-center gap-1.5"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Apagar
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
