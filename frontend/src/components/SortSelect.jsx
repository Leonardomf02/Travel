import { ArrowUpDown, ChevronDown } from 'lucide-react';

// Seletor de ordenação partilhado (Voos + Deals). `options`: [{ value, label }].
export default function SortSelect({ value, onChange, options, className = '' }) {
  return (
    <div className={`relative ${className}`}>
      <ArrowUpDown className="w-3.5 h-3.5 text-ink/40 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Ordenar por"
        className="appearance-none text-xs font-medium rounded-full pl-9 pr-8 py-2 bg-ink/[0.05] dark:bg-white/[0.07] border-0 text-ink dark:text-slate-300 focus:outline-none cursor-pointer hover:bg-ink/10 dark:hover:bg-white/10"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="w-3.5 h-3.5 text-ink/40 dark:text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
    </div>
  );
}
