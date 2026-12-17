import { useEffect, useState } from 'react';
import { Check, Loader2, Sparkles } from 'lucide-react';
import { api } from '../api';
import MonthPicker from './MonthPicker';

// Perfil → quando queres viajar, para as sugestões do dia (e os preços que
// mostram) serem dessa altura e dessa duração.
export default function SuggestionSettings() {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api
      .get('/suggestions/settings')
      .then((s) => setForm({ months: s.months || [], min: s.min_nights ?? '', max: s.max_nights ?? '' }))
      .catch(() => setForm({ months: [], min: '', max: '' }));
  }, []);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    try {
      const s = await api.put('/suggestions/settings', {
        months: form.months,
        min_nights: form.min === '' ? null : parseInt(form.min, 10),
        max_nights: form.max === '' ? null : parseInt(form.max, 10),
      });
      setForm({ months: s.months || [], min: s.min_nights ?? '', max: s.max_nights ?? '' });
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div id="sugestoes" className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Sparkles className="w-6 h-6 text-brand-600 dark:text-brand-400" />
          Sugestões do dia
        </h2>
        <p className="text-slate-500 dark:text-slate-400 mt-1 text-sm">
          Quando queres viajar. As sugestões e os preços dos voos passam a ser dessa altura.
        </p>
      </div>

      {!form ? (
        <div className="card flex justify-center py-8">
          <Loader2 className="w-6 h-6 text-brand-600 animate-spin" />
        </div>
      ) : (
        <div className="card space-y-5">
          <div>
            <label className="label">
              Meses <span className="font-normal text-slate-400 text-xs">(nenhum = qualquer altura)</span>
            </label>
            <MonthPicker selectedMonths={form.months} onChange={(months) => setForm({ ...form, months })} />
          </div>
          <div>
            <label className="label">Noites</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="1"
                max="30"
                value={form.min}
                onChange={(e) => setForm({ ...form, min: e.target.value })}
                placeholder="2"
                className="input w-20 text-center"
              />
              <span className="text-slate-400 text-sm">a</span>
              <input
                type="number"
                min="1"
                max="30"
                value={form.max}
                onChange={(e) => setForm({ ...form, max: e.target.value })}
                placeholder="5"
                className="input w-20 text-center"
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-3">
            {saved && (
              <span className="text-sm text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                <Check className="w-4 h-4" />
                Guardado. As sugestões de hoje vão ser refeitas (1 a 2 minutos).
              </span>
            )}
            <button onClick={save} disabled={saving} className="btn-primary">
              {saving ? <Loader2 className="w-4 h-4 animate-spin inline mr-1" /> : null}
              Guardar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
