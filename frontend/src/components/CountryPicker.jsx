import { useState, useMemo, useRef } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useClickOutside } from './AirportPicker';

export default function CountryPicker({ countries, selected, onChange, placeholder }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const filtered = useMemo(() => {
    if (!search) return countries;
    const q = search.toLowerCase();
    return countries.filter((c) => c.toLowerCase().includes(q));
  }, [countries, search]);

  const toggle = (c) =>
    onChange(selected.includes(c) ? selected.filter((x) => x !== c) : [...selected, c]);

  return (
    <div className="relative" ref={ref}>
      <div
        className="input cursor-pointer min-h-[44px] flex flex-wrap gap-1.5 items-center pr-8"
        onClick={() => setOpen(!open)}
      >
        {selected.length === 0 && <span className="text-slate-400 text-sm">{placeholder}</span>}
        {selected.map((c) => (
          <span
            key={c}
            className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400"
          >
            {c}
            <X
              className="w-3 h-3 opacity-50 hover:opacity-100 cursor-pointer"
              onClick={(e) => { e.stopPropagation(); toggle(c); }}
            />
          </span>
        ))}
        <ChevronDown className={`w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>

      {open && (
        <div className="absolute z-40 top-full mt-1.5 w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl max-h-72 overflow-hidden flex flex-col">
          <div className="p-2.5 border-b border-slate-100 dark:border-slate-700">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Procurar país..."
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-700 border-0 rounded-lg text-sm focus:ring-2 focus:ring-emerald-200 dark:focus:ring-emerald-800 placeholder:text-slate-400 dark:text-slate-200"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className="overflow-y-auto flex-1">
            {filtered.map((c) => (
              <button
                key={c}
                className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between transition-colors ${
                  selected.includes(c)
                    ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50'
                }`}
                onClick={() => toggle(c)}
              >
                <span>{c}</span>
                {selected.includes(c) && <span className="text-xs text-emerald-600">✓</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
