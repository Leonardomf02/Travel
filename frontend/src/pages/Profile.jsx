import { useState, useEffect } from 'react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { User as UserIcon, GraduationCap, Wallet, Loader2, Check } from 'lucide-react';

const BUDGETS = [
  { value: 'low', label: 'Baixo', desc: 'Hostels, street food, transportes públicos', emoji: '💸' },
  { value: 'mid', label: 'Médio', desc: 'Mix de grátis e pago, hotéis 3⭐', emoji: '💰' },
  { value: 'high', label: 'Alto', desc: 'Hotéis 4⭐+, restaurantes top, táxis', emoji: '💎' },
];

export default function Profile() {
  const { user } = useAuth();
  const [form, setForm] = useState({
    is_student: false,
    age: '',
    budget_level: '',
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (user) {
      setForm({
        is_student: !!user.is_student,
        age: user.age ?? '',
        budget_level: user.budget_level ?? '',
      });
    }
  }, [user]);

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    try {
      await api.put('/auth/profile', {
        is_student: form.is_student,
        age: form.age === '' ? null : parseInt(form.age, 10),
        budget_level: form.budget_level || null,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
          <UserIcon className="w-7 h-7 text-brand-600 dark:text-brand-400" />
          Perfil de Viajante
        </h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          Define o teu perfil para a IA ajustar preços, descontos e sugestões automaticamente.
        </p>
      </div>

      <div className="card space-y-6">
        {/* Idade */}
        <div>
          <label className="label flex items-center gap-2">
            Idade
            <span className="font-normal text-slate-400 text-xs">(para descontos por faixa etária)</span>
          </label>
          <input
            type="number"
            min="0"
            max="120"
            value={form.age}
            onChange={(e) => setForm({ ...form, age: e.target.value })}
            placeholder="Ex: 22"
            className="input max-w-[140px]"
          />
        </div>

        {/* Estudante */}
        <div>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_student}
              onChange={(e) => setForm({ ...form, is_student: e.target.checked })}
              className="w-5 h-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            <span className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              <GraduationCap className="w-4 h-4 text-brand-500" />
              Sou estudante
            </span>
          </label>
          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1 ml-8">
            Aplica descontos de estudante (entradas grátis em museus UE para &lt;26, etc).
          </p>
        </div>

        {/* Budget */}
        <div>
          <label className="label flex items-center gap-2">
            <Wallet className="w-4 h-4" />
            Budget de viagem
          </label>
          <div className="grid sm:grid-cols-3 gap-2">
            {BUDGETS.map((b) => (
              <button
                key={b.value}
                type="button"
                onClick={() => setForm({ ...form, budget_level: b.value })}
                className={`p-3 rounded-xl text-left transition-all border ${
                  form.budget_level === b.value
                    ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300'
                    : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-lg">{b.emoji}</span>
                  <span className="text-sm font-semibold">{b.label}</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{b.desc}</p>
              </button>
            ))}
          </div>
        </div>

        {/* Save */}
        <div className="flex items-center justify-end gap-3 pt-2">
          {saved && (
            <span className="text-sm text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <Check className="w-4 h-4" />
              Guardado
            </span>
          )}
          <button onClick={handleSave} disabled={saving} className="btn-primary">
            {saving ? <Loader2 className="w-4 h-4 animate-spin inline mr-1" /> : null}
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
