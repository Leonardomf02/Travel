import { useState } from 'react';
import { Edit3, Plus, Trash2, X } from 'lucide-react';
import StarRating from './StarRating';
import { useAuth } from '../context/AuthContext';

const EXPENSE_CATEGORIES = ['Voos', 'Alojamento', 'Comida', 'Transporte', 'Atividades', 'Outros'];

// Os resumos juntam Transporte e Atividades em "Outros".
const EXPENSE_TILES = [
  { key: 'Voos', emoji: '✈️' },
  { key: 'Alojamento', emoji: '🏠' },
  { key: 'Comida', emoji: '🍔' },
  { key: 'Outros', emoji: '📦' },
];

const RATINGS = [
  { field: 'rating_food', label: 'Comida', emoji: '🍔' },
  { field: 'rating_sights', label: 'Sítios', emoji: '📍' },
  { field: 'rating_night', label: 'Noite', emoji: '🍻' },
  { field: 'rating_girls', label: 'Gajas', emoji: '💋' },
  { field: 'rating', label: 'Geral', emoji: '✨' },
];

const tileClass = 'rounded-xl bg-slate-50 dark:bg-slate-700/40 px-3 py-2.5';

function fmtRating(v) {
  if (v == null) return '—';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export default function VisitDetails({ place, onPatch, onAddExpense, onDeleteExpense, onEdit, onDelete }) {
  const { user } = useAuth();
  // A nota às gajas só aparece a quem não é mulher.
  const ratings = RATINGS.filter((r) => !(r.field === 'rating_girls' && user?.gender === 'f'));
  const [ratingOpen, setRatingOpen] = useState(null);
  const [addingExpense, setAddingExpense] = useState(false);
  const [expense, setExpense] = useState({ category: 'Comida', amount: '', description: '' });
  const [addingSpot, setAddingSpot] = useState(false);
  const [spot, setSpot] = useState({ name: '', note: '' });

  const byCategory = { Voos: 0, Alojamento: 0, Comida: 0, Outros: 0 };
  for (const e of place.expenses || []) {
    const key = byCategory[e.category] !== undefined ? e.category : 'Outros';
    byCategory[key] += e.amount;
  }
  const spots = place.spots || [];

  const saveExpense = async () => {
    if (!expense.amount) return;
    await onAddExpense({
      category: expense.category,
      amount: parseFloat(expense.amount),
      description: expense.description || null,
    });
    setExpense({ category: 'Comida', amount: '', description: '' });
    setAddingExpense(false);
  };

  const saveSpot = async () => {
    const name = spot.name.trim();
    if (!name) return;
    await onPatch({ spots: [...spots, { name, note: spot.note.trim() || null }] });
    setSpot({ name: '', note: '' });
    setAddingSpot(false);
  };

  const removeSpot = (i) => onPatch({ spots: spots.filter((_, j) => j !== i) });

  return (
    <div className="space-y-5 pt-3">
      {place.notes && <p className="text-sm text-slate-600 dark:text-slate-300">{place.notes}</p>}

      {/* Gastos */}
      <section>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {EXPENSE_TILES.map((t) => (
            <div key={t.key} className={tileClass}>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.emoji} {t.key}
              </p>
              <p className="font-semibold text-slate-900 dark:text-white mt-0.5">€{byCategory[t.key].toFixed(0)}</p>
            </div>
          ))}
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-900/25 px-3 py-2.5 col-span-2 sm:col-span-1">
            <p className="text-xs text-emerald-700 dark:text-emerald-400">💰 Total</p>
            <p className="font-bold text-emerald-800 dark:text-emerald-300 mt-0.5">
              €{(place.total_spent || 0).toFixed(0)}
            </p>
          </div>
        </div>

        {(place.expenses || []).length > 0 && (
          <div className="mt-2 space-y-1">
            {place.expenses.map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="min-w-0 truncate text-slate-600 dark:text-slate-300">
                  {e.category}
                  {e.description && <span className="text-slate-400">: {e.description}</span>}
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="text-slate-900 dark:text-white">€{e.amount.toFixed(2)}</span>
                  <button
                    onClick={() => onDeleteExpense(e.id)}
                    className="text-slate-400 hover:text-red-500"
                    aria-label="Apagar gasto"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}

        {addingExpense ? (
          <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-700/40 rounded-xl">
            <div className="grid sm:grid-cols-3 gap-2 mb-2">
              <select
                value={expense.category}
                onChange={(e) => setExpense({ ...expense, category: e.target.value })}
                className="input"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                value={expense.amount}
                onChange={(e) => setExpense({ ...expense, amount: e.target.value })}
                className="input"
                placeholder="Valor (€)"
                autoFocus
              />
              <input
                type="text"
                value={expense.description}
                onChange={(e) => setExpense({ ...expense, description: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && saveExpense()}
                className="input"
                placeholder="Descrição (opcional)"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setAddingExpense(false)} className="btn-secondary text-sm py-1.5 px-3">
                Cancelar
              </button>
              <button onClick={saveExpense} className="btn-primary text-sm py-1.5 px-3">
                Adicionar
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setAddingExpense(true)}
            className="mt-2 text-xs text-brand-600 hover:text-brand-700 font-medium"
          >
            + Adicionar gasto
          </button>
        )}
      </section>

      {/* Notas por categoria */}
      <section>
        <h5 className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Avaliação (0-10)</h5>
        <div className={`grid grid-cols-3 gap-2 ${ratings.length === 5 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
          {ratings.map((r) => {
            const v = place[r.field];
            const active = ratingOpen === r.field;
            return (
              <button
                key={r.field}
                onClick={() => setRatingOpen(active ? null : r.field)}
                className={`${tileClass} text-left transition-colors ${
                  active ? 'ring-2 ring-brand-500' : 'hover:bg-slate-100 dark:hover:bg-slate-700/70'
                }`}
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {r.emoji} {r.label}
                </p>
                <p className="font-semibold text-slate-900 dark:text-white mt-0.5">{fmtRating(v)}</p>
              </button>
            );
          })}
        </div>
        {ratingOpen && (
          <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-700/40 rounded-xl flex items-center justify-between gap-3 flex-wrap">
            <StarRating
              value={place[ratingOpen] || 0}
              onChange={(v) => onPatch({ [ratingOpen]: v || null })}
            />
            <button onClick={() => setRatingOpen(null)} className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400">
              Fechar
            </button>
          </div>
        )}
      </section>

      {/* Sítios dentro da cidade */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <h5 className="text-sm font-medium text-slate-700 dark:text-slate-300">📍 Os teus sítios</h5>
          {!addingSpot && (
            <button
              onClick={() => setAddingSpot(true)}
              className="inline-flex items-center gap-1 text-xs text-brand-600 hover:text-brand-700 font-medium"
            >
              <Plus className="w-3.5 h-3.5" /> Adicionar
            </button>
          )}
        </div>
        {spots.length === 0 && !addingSpot && (
          <p className="text-sm text-slate-400">Ainda sem sítios. Restaurantes, bares, miradouros…</p>
        )}
        {spots.length > 0 && (
          <ul className="space-y-1">
            {spots.map((s, i) => (
              <li key={`${s.name}-${i}`} className="flex items-start justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="min-w-0">
                  <span className="font-medium text-slate-800 dark:text-slate-200">{s.name}</span>
                  {s.note && <span className="text-slate-500 dark:text-slate-400">: {s.note}</span>}
                </span>
                <button
                  onClick={() => removeSpot(i)}
                  className="text-slate-400 hover:text-red-500 shrink-0 mt-0.5"
                  aria-label={`Apagar ${s.name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {addingSpot && (
          <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-700/40 rounded-xl">
            <div className="grid sm:grid-cols-2 gap-2 mb-2">
              <input
                value={spot.name}
                onChange={(e) => setSpot({ ...spot, name: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && saveSpot()}
                className="input"
                placeholder="Nome do sítio"
                autoFocus
              />
              <input
                value={spot.note}
                onChange={(e) => setSpot({ ...spot, note: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && saveSpot()}
                className="input"
                placeholder="Nota (opcional)"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setAddingSpot(false)} className="btn-secondary text-sm py-1.5 px-3">
                Cancelar
              </button>
              <button onClick={saveSpot} disabled={!spot.name.trim()} className="btn-primary text-sm py-1.5 px-3">
                Adicionar
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="flex items-center justify-end gap-2">
        <button onClick={onEdit} className="btn-secondary text-sm py-1.5 px-3 flex items-center gap-1.5">
          <Edit3 className="w-3.5 h-3.5" />
          Editar
        </button>
        <button onClick={onDelete} className="btn-danger text-sm py-1.5 px-3 flex items-center gap-1.5">
          <Trash2 className="w-3.5 h-3.5" />
          Apagar
        </button>
      </div>
    </div>
  );
}
