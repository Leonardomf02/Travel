import { useState, useEffect, useMemo, useRef } from 'react';
import { ChevronDown, X } from 'lucide-react';

export function useClickOutside(ref, handler) {
  useEffect(() => {
    const listener = (e) => {
      if (!ref.current || ref.current.contains(e.target)) return;
      handler();
    };
    document.addEventListener('mousedown', listener);
    return () => document.removeEventListener('mousedown', listener);
  }, [ref, handler]);
}

export default function AirportPicker({ airports, selected, onChange, placeholder, color = 'brand' }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const countries = useMemo(() => {
    const map = {};
    airports.forEach((a) => {
      if (!map[a.country]) map[a.country] = [];
      map[a.country].push(a);
    });
    return map;
  }, [airports]);

  const filtered = useMemo(() => {
    if (!search) return countries;
    const q = search.toLowerCase();
    const result = {};
    Object.entries(countries).forEach(([country, aps]) => {
      const matches = aps.filter(
        (a) =>
          a.city.toLowerCase().includes(q) ||
          a.code.toLowerCase().includes(q) ||
          country.toLowerCase().includes(q)
      );
      if (matches.length) result[country] = matches;
    });
    return result;
  }, [countries, search]);

  const toggle = (code) => {
    onChange(
      selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code]
    );
  };

  const toggleCountry = (country) => {
    const codes = countries[country]?.map((a) => a.code) || [];
    const allIn = codes.every((c) => selected.includes(c));
    onChange(
      allIn
        ? selected.filter((c) => !codes.includes(c))
        : [...new Set([...selected, ...codes])]
    );
  };

  const getLabel = (code) => {
    const a = airports.find((ap) => ap.code === code);
    return a ? a.city : code;
  };

  const colorMap = {
    brand: {
      tag: 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400',
      active: 'bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-400',
      check: 'text-brand-600',
    },
    emerald: {
      tag: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
      active: 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400',
      check: 'text-emerald-600',
    },
  };
  const c = colorMap[color] || colorMap.brand;

  return (
    <div className="relative" ref={ref}>
      <div
        className="input cursor-pointer min-h-[44px] flex flex-wrap gap-1.5 items-center pr-8"
        onClick={() => setOpen(!open)}
      >
        {selected.length === 0 && (
          <span className="text-slate-400 text-sm">{placeholder}</span>
        )}
        {selected.map((code) => (
          <span
            key={code}
            className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg ${c.tag}`}
          >
            {getLabel(code)}
            <span className="text-[10px] opacity-60">{code}</span>
            <X
              className="w-3 h-3 opacity-50 hover:opacity-100 cursor-pointer"
              onClick={(e) => { e.stopPropagation(); toggle(code); }}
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
              placeholder="Procurar cidade ou país..."
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-700 border-0 rounded-lg text-sm focus:ring-2 focus:ring-brand-200 dark:focus:ring-brand-800 placeholder:text-slate-400 dark:text-slate-200"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className="overflow-y-auto flex-1">
            {Object.entries(filtered).map(([country, aps]) => (
              <div key={country}>
                <button
                  className="w-full text-left px-3 py-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider hover:bg-slate-50 dark:hover:bg-slate-700/50 flex items-center justify-between"
                  onClick={() => toggleCountry(country)}
                >
                  {country}
                  <span className="text-[10px] font-normal normal-case tracking-normal">todos</span>
                </button>
                {aps.map((a) => (
                  <button
                    key={a.code}
                    className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between transition-colors ${
                      selected.includes(a.code) ? c.active : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/50'
                    }`}
                    onClick={() => toggle(a.code)}
                  >
                    <span>
                      {a.city} <span className="text-slate-400 text-xs">{a.code}</span>
                    </span>
                    {selected.includes(a.code) && <span className={`text-xs ${c.check}`}>✓</span>}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
