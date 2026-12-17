import { CalendarCheck, CalendarClock } from 'lucide-react';
import MonthPicker from './MonthPicker';

const DAY_PRESETS = [3, 5, 7, 10, 14];

// Escolha do "quando" de uma viagem: datas marcadas, ou — se ainda for só uma
// ideia — mais ou menos quantos dias e em que mês(es).
// `value`: { date_mode, start_date, end_date, start_time, end_time, approx_days, months }
export default function TripWhenPicker({ value, onChange }) {
  const flexible = value.date_mode === 'flexible';
  const set = (patch) => onChange({ ...value, ...patch });

  return (
    <div>
      <label className="label">Quando</label>
      <div className="grid grid-cols-2 gap-2 mb-4">
        {[
          { mode: 'exact', icon: CalendarCheck, title: 'Datas marcadas', sub: 'Já sei os dias certos' },
          { mode: 'flexible', icon: CalendarClock, title: 'Ainda não sei', sub: 'Só uma ideia, sem datas' },
        ].map(({ mode, icon: Icon, title, sub }) => {
          const active = flexible === (mode === 'flexible');
          return (
            <button
              key={mode}
              type="button"
              onClick={() => set({ date_mode: mode })}
              className={`flex items-start gap-2.5 text-left px-3 py-2.5 rounded-xl border transition-all ${
                active
                  ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/25 dark:border-brand-600'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-brand-600 dark:text-brand-400' : 'text-slate-400'}`} />
              <span>
                <span className={`block text-sm font-medium ${active ? 'text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
                  {title}
                </span>
                <span className="block text-[11px] text-slate-400">{sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      {flexible ? (
        <div className="space-y-4">
          <div>
            <label className="label">Quantos dias, mais ou menos?</label>
            <div className="flex flex-wrap items-center gap-2">
              {DAY_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => set({ approx_days: d })}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                    value.approx_days === d
                      ? 'bg-brand-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                  }`}
                >
                  {d} dias
                </button>
              ))}
              <input
                type="number"
                min="1"
                max="90"
                value={value.approx_days || ''}
                onChange={(e) => set({ approx_days: parseInt(e.target.value, 10) || null })}
                className="input w-24"
                placeholder="outro"
              />
            </div>
          </div>

          <div>
            <label className="label">Em que mês(es) estás a pensar?</label>
            <MonthPicker
              selectedMonths={value.months || []}
              onChange={(months) => set({ months })}
            />
            <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
              Podes escolher mais do que um, por exemplo Setembro ou Outubro.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Data início</label>
            <input
              type="date"
              value={value.start_date || ''}
              onChange={(e) => set({ start_date: e.target.value })}
              className="input"
              required
            />
          </div>
          <div>
            <label className="label">Data fim</label>
            <input
              type="date"
              value={value.end_date || ''}
              onChange={(e) => set({ end_date: e.target.value })}
              className="input"
              required
            />
          </div>
          <div>
            <label className="label">
              Hora chegada <span className="font-normal text-slate-400 text-xs">(opcional)</span>
            </label>
            <input
              type="time"
              value={value.start_time || ''}
              onChange={(e) => set({ start_time: e.target.value })}
              className="input"
            />
          </div>
          <div>
            <label className="label">
              Hora partida <span className="font-normal text-slate-400 text-xs">(opcional)</span>
            </label>
            <input
              type="time"
              value={value.end_time || ''}
              onChange={(e) => set({ end_time: e.target.value })}
              className="input"
            />
          </div>
        </div>
      )}
    </div>
  );
}
