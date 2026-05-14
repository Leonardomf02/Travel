import { useState, useEffect } from 'react';
import { api } from '../api';
import {
  MapPin,
  Plus,
  X,
  Trash2,
  Star,
  DollarSign,
  ChevronDown,
  ChevronUp,
  Edit3,
  Loader2,
} from 'lucide-react';

const EXPENSE_CATEGORIES = ['Voos', 'Alojamento', 'Comida', 'Transporte', 'Atividades', 'Outros'];

export default function VisitedPlaces() {
  const [places, setPlaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [expandedId, setExpandedId] = useState(null);

  // Form state
  const [form, setForm] = useState({
    city: '',
    country: '',
    visit_date: '',
    notes: '',
    rating: 0,
  });
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);

  // Expense form
  const [expenseForm, setExpenseForm] = useState({
    category: 'Comida',
    amount: '',
    description: '',
  });
  const [addingExpenseTo, setAddingExpenseTo] = useState(null);

  useEffect(() => {
    loadPlaces();
  }, []);

  const loadPlaces = async () => {
    try {
      const data = await api.get('/visited');
      setPlaces(data);
    } catch {
      // silently fail
    } finally {
      setLoading(false);
    }
  };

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

      await loadPlaces();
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
      setPlaces((prev) => prev.filter((p) => p.id !== id));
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
  };

  const resetForm = () => {
    setForm({ city: '', country: '', visit_date: '', notes: '', rating: 0 });
    setEditingId(null);
    setShowForm(false);
  };

  const handleAddExpense = async (placeId) => {
    if (!expenseForm.amount) return;

    try {
      await api.post(`/visited/${placeId}/expenses`, {
        category: expenseForm.category,
        amount: parseFloat(expenseForm.amount),
        description: expenseForm.description || null,
      });
      await loadPlaces();
      setExpenseForm({ category: 'Comida', amount: '', description: '' });
      setAddingExpenseTo(null);
    } catch {
      // silently fail
    }
  };

  const handleDeleteExpense = async (placeId, expenseId) => {
    try {
      await api.delete(`/visited/${placeId}/expenses/${expenseId}`);
      await loadPlaces();
    } catch {
      // silently fail
    }
  };

  const totalSpentAll = places.reduce((sum, p) => sum + (p.total_spent || 0), 0);
  const totalCountries = new Set(places.map((p) => p.country)).size;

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
            <MapPin className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
            Sítios Visitados
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1">
            {places.length} destino{places.length !== 1 ? 's' : ''} •{' '}
            {totalCountries} país{totalCountries !== 1 ? 'es' : ''} •{' '}
            €{totalSpentAll.toFixed(0)} gastos
          </p>
        </div>
        <button
          onClick={() => {
            if (showForm) {
              resetForm();
            } else {
              setShowForm(true);
            }
          }}
          className={showForm ? 'btn-secondary' : 'btn-primary'}
        >
          {showForm ? (
            <>
              <X className="w-4 h-4 inline mr-1" /> Cancelar
            </>
          ) : (
            <>
              <Plus className="w-4 h-4 inline mr-1" /> Adicionar
            </>
          )}
        </button>
      </div>

      {/* Add/Edit Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="card mb-6">
          <h3 className="font-semibold text-slate-900 dark:text-white mb-4">
            {editingId ? 'Editar destino' : 'Novo destino visitado'}
          </h3>
          <div className="grid sm:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="label">Cidade</label>
              <input
                type="text"
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="input"
                placeholder="Ex: Lisboa"
                required
              />
            </div>
            <div>
              <label className="label">País</label>
              <input
                type="text"
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })}
                className="input"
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
              <label className="label">Classificação</label>
              <div className="flex items-center gap-1 mt-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() =>
                      setForm({ ...form, rating: form.rating === star ? 0 : star })
                    }
                    className="p-0.5"
                  >
                    <Star
                      className={`w-6 h-6 transition-colors ${
                        star <= form.rating
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-slate-300'
                      }`}
                    />
                  </button>
                ))}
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
            <button type="button" onClick={resetForm} className="btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'A guardar...' : editingId ? 'Atualizar' : 'Adicionar'}
            </button>
          </div>
        </form>
      )}

      {/* Places List */}
      {places.length === 0 ? (
        <div className="card text-center py-12">
          <MapPin className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500">Ainda não adicionaste nenhum destino.</p>
          <p className="text-sm text-slate-400 mt-1">
            Adiciona os sítios onde já estiveste para não repetir sugestões de voos.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {places.map((place) => (
            <div key={place.id} className="card">
              <div
                className="flex items-start gap-4 cursor-pointer"
                onClick={() =>
                  setExpandedId(expandedId === place.id ? null : place.id)
                }
              >
                <div className="w-10 h-10 bg-emerald-50 rounded-xl flex items-center justify-center flex-shrink-0">
                  <MapPin className="w-5 h-5 text-emerald-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-slate-900 dark:text-white">{place.city}</h3>
                    {place.rating > 0 && (
                      <div className="flex items-center gap-0.5">
                        {[...Array(place.rating)].map((_, i) => (
                          <Star
                            key={i}
                            className="w-3.5 h-3.5 fill-amber-400 text-amber-400"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  <p className="text-sm text-slate-500">{place.country}</p>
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
                <div className="flex items-center gap-3">
                  {place.total_spent > 0 && (
                    <span className="text-sm font-medium text-slate-900 dark:text-white">
                      €{place.total_spent.toFixed(0)}
                    </span>
                  )}
                  {expandedId === place.id ? (
                    <ChevronUp className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  )}
                </div>
              </div>

              {/* Expanded Content */}
              {expandedId === place.id && (
                <div className="mt-4 pt-4 border-t border-slate-100">
                  {/* Notes */}
                  {place.notes && (
                    <p className="text-sm text-slate-600 dark:text-slate-300 mb-4">{place.notes}</p>
                  )}

                  {/* Expenses */}
                  <div className="mb-4">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-sm font-medium text-slate-700 dark:text-slate-300">Gastos</h4>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setAddingExpenseTo(
                            addingExpenseTo === place.id ? null : place.id
                          );
                        }}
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
                            className="flex items-center justify-between py-1.5 px-3 bg-slate-50 rounded-lg text-sm"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-slate-700">
                                {exp.category}
                              </span>
                              {exp.description && (
                                <span className="text-slate-400">
                                  — {exp.description}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-slate-900">
                                €{exp.amount.toFixed(2)}
                              </span>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteExpense(place.id, exp.id);
                                }}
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

                  {/* Add Expense Form */}
                  {addingExpenseTo === place.id && (
                    <div className="mb-4 p-4 bg-slate-50 rounded-xl">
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
                          onClick={(e) => {
                            e.stopPropagation();
                            setAddingExpenseTo(null);
                          }}
                          className="btn-secondary text-sm py-1.5 px-3"
                        >
                          Cancelar
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddExpense(place.id);
                          }}
                          className="btn-primary text-sm py-1.5 px-3"
                        >
                          Adicionar
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleEdit(place);
                      }}
                      className="btn-secondary text-sm py-1.5 px-3 flex items-center gap-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editar
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(place.id);
                      }}
                      className="btn-danger text-sm py-1.5 px-3 flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Apagar
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
