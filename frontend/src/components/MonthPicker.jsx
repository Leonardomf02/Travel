import { useMemo } from 'react';

const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

// Intervalo [from, to] (ISO) a partir dos meses selecionados: do 1º dia do mês mais
// cedo (limitado a hoje) até ao último dia do mês mais tarde.
export function monthsRange(selectedMonths) {
  if (!selectedMonths || selectedMonths.length === 0) return { from: '', to: '' };
  const sorted = [...selectedMonths].sort();
  const first = sorted[0].split('-');
  const last = sorted[sorted.length - 1].split('-');
  const fromDate = new Date(parseInt(first[0]), parseInt(first[1]) - 1, 1);
  const toDate = new Date(parseInt(last[0]), parseInt(last[1]), 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const from = fromDate < today ? today : fromDate;
  // formato local (evita o desvio de 1 dia do toISOString em fusos a leste de UTC)
  const iso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: iso(from), to: iso(toDate) };
}

export default function MonthPicker({ selectedMonths, onChange }) {
  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  const months = useMemo(() => {
    const arr = [];
    for (let i = 0; i < 12; i++) {
      const m = (currentMonth + i) % 12;
      const y = currentYear + Math.floor((currentMonth + i) / 12);
      arr.push({ month: m, year: y, key: `${y}-${String(m + 1).padStart(2, '0')}` });
    }
    return arr;
  }, [currentMonth, currentYear]);

  const toggle = (key) => {
    onChange(
      selectedMonths.includes(key)
        ? selectedMonths.filter((k) => k !== key)
        : [...selectedMonths, key]
    );
  };

  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
      {months.map(({ month, year, key }) => {
        const active = selectedMonths.includes(key);
        const isCurrentMonth = month === currentMonth && year === currentYear;
        return (
          <button
            key={key}
            onClick={() => toggle(key)}
            className={`relative px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
              active
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-slate-50 dark:bg-slate-700/50 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <div>{MONTHS_PT[month].slice(0, 3)}</div>
            <div className={`text-[10px] ${active ? 'text-brand-200' : 'text-slate-400 dark:text-slate-500'}`}>
              {year}
            </div>
            {isCurrentMonth && (
              <span className={`absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : 'bg-brand-500'}`} />
            )}
          </button>
        );
      })}
    </div>
  );
}
