import { useState, useEffect } from 'react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import AirportPicker from '../components/AirportPicker';
import SuggestionSettings from '../components/SuggestionSettings';
import { User as UserIcon, GraduationCap, Wallet, Loader2, Check, BellRing, Plane, Mail } from 'lucide-react';

const BUDGETS = [
  { value: 'low', label: 'Baixo', desc: 'Hostels, street food, transportes públicos', emoji: '💸' },
  { value: 'mid', label: 'Médio', desc: 'Mix de grátis e pago, hotéis 3⭐', emoji: '💰' },
  { value: 'high', label: 'Alto', desc: 'Hotéis 4⭐+, restaurantes top, táxis', emoji: '💎' },
];

export default function Profile() {
  const { user, refreshUser } = useAuth();
  const [form, setForm] = useState({
    is_student: false,
    age: '',
    budget_level: '',
    gender: '',
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const [airports, setAirports] = useState([]);
  const [deal, setDeal] = useState(null);
  const [dealSaving, setDealSaving] = useState(false);
  const [dealSaved, setDealSaved] = useState(false);

  useEffect(() => {
    if (user) {
      setForm({
        is_student: !!user.is_student,
        age: user.age ?? '',
        budget_level: user.budget_level ?? '',
        gender: user.gender ?? '',
      });
    }
  }, [user]);

  // Vindo do Dashboard ("Escolher quando queres viajar"): salta para a secção.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 300);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    api.get('/flights/airports').then(setAirports).catch(() => {});
    api.get('/deals/settings').then(setDeal).catch(() => {});
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    try {
      await api.put('/auth/profile', {
        is_student: form.is_student,
        age: form.age === '' ? null : parseInt(form.age, 10),
        budget_level: form.budget_level || null,
        gender: form.gender || null,
      });
      await refreshUser();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleDealSave = async () => {
    setDealSaving(true);
    setDealSaved(false);
    try {
      const updated = await api.put('/deals/settings', deal);
      setDeal(updated);
      setDealSaved(true);
      setTimeout(() => setDealSaved(false), 2000);
    } finally {
      setDealSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
          <UserIcon className="w-7 h-7 text-brand-600 dark:text-brand-400" />
          Perfil de Viajante
        </h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          Serve para a IA acertar nos preços, descontos e sugestões.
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

        {/* Sexo */}
        <div>
          <label className="label">Sexo</label>
          <div className="seg">
            {[
              ['m', 'Masculino'],
              ['f', 'Feminino'],
            ].map(([v, l]) => (
              <button
                key={v}
                type="button"
                onClick={() => setForm({ ...form, gender: v })}
                className={`seg-btn ${form.gender === v ? 'seg-btn-active' : ''}`}
              >
                {l}
              </button>
            ))}
          </div>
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

      <SuggestionSettings />

      {/* Alertas de voos */}
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <BellRing className="w-6 h-6 text-brand-600 dark:text-brand-400" />
          Alertas de voos
        </h2>
        <p className="text-slate-500 dark:text-slate-400 mt-1 text-sm">
          Avisa-te quando um voo dos teus aeroportos fica muito mais barato que o normal. Países
          onde já foste não contam.
        </p>
      </div>

      {deal && (
        <div className="card space-y-6">
          {/* Aeroportos-base */}
          <div>
            <label className="label flex items-center gap-2">
              <Plane className="w-4 h-4" />
              Os meus aeroportos
              <span className="font-normal text-slate-400 text-xs">(de onde costumas partir)</span>
            </label>
            <AirportPicker
              airports={airports}
              selected={deal.home_airports}
              onChange={(v) => setDeal({ ...deal, home_airports: v })}
              placeholder="Ex: Krakow (KRK), Katowice (KTW)"
              color="brand"
            />
          </div>

          {/* Ligar alertas */}
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={deal.alert_enabled}
              onChange={(e) => setDeal({ ...deal, alert_enabled: e.target.checked })}
              className="w-5 h-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Vigiar preços e detetar deals automaticamente
            </span>
          </label>

          {/* Email */}
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={deal.alert_email_enabled}
              onChange={(e) => setDeal({ ...deal, alert_email_enabled: e.target.checked })}
              className="w-5 h-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            <span className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              <Mail className="w-4 h-4 text-brand-500" />
              Enviar-me email com os deals
            </span>
          </label>

          {/* Noites + horizonte */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Noites (ida e volta)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max="30"
                  value={deal.alert_min_nights}
                  onChange={(e) => setDeal({ ...deal, alert_min_nights: parseInt(e.target.value) || 1 })}
                  className="input w-20 text-center"
                />
                <span className="text-slate-400 text-sm">a</span>
                <input
                  type="number"
                  min="1"
                  max="30"
                  value={deal.alert_max_nights}
                  onChange={(e) => setDeal({ ...deal, alert_max_nights: parseInt(e.target.value) || 1 })}
                  className="input w-20 text-center"
                />
              </div>
            </div>
            <div>
              <label className="label">
                Horizonte <span className="font-normal text-slate-400 text-xs">(dias à frente a procurar)</span>
              </label>
              <input
                type="number"
                min="7"
                max="180"
                value={deal.alert_horizon_days}
                onChange={(e) => setDeal({ ...deal, alert_horizon_days: parseInt(e.target.value) || 7 })}
                className="input max-w-[120px]"
              />
            </div>
          </div>

          {/* Threshold */}
          <div>
            <label className="label">
              Sensibilidade do deal
              <span className="font-normal text-slate-400 text-xs ml-1">
                (avisar quando o preço estiver pelo menos {deal.alert_threshold_pct}% abaixo do habitual)
              </span>
            </label>
            <input
              type="range"
              min="5"
              max="90"
              step="5"
              value={deal.alert_threshold_pct}
              onChange={(e) => setDeal({ ...deal, alert_threshold_pct: parseInt(e.target.value) })}
              className="w-full accent-brand-600"
            />
            <div className="flex justify-between text-[11px] text-slate-400 mt-1">
              <span>Mais alertas (5%)</span>
              <span className="font-semibold text-brand-600 dark:text-brand-400">−{deal.alert_threshold_pct}%</span>
              <span>Só pechinchas (90%)</span>
            </div>
          </div>

          {/* Save */}
          <div className="flex items-center justify-end gap-3 pt-2">
            {dealSaved && (
              <span className="text-sm text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                <Check className="w-4 h-4" />
                Guardado
              </span>
            )}
            <button onClick={handleDealSave} disabled={dealSaving} className="btn-primary">
              {dealSaving ? <Loader2 className="w-4 h-4 animate-spin inline mr-1" /> : null}
              Guardar alertas
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
