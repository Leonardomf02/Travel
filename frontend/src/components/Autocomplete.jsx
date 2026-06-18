import { useState, useRef, useMemo } from 'react';
import { useClickOutside } from './AirportPicker';

// Input de texto livre com sugestões filtradas. `suggestions`: [{label, sub?}].
// onChange(text) a cada tecla; onPick(suggestion) ao escolher da lista.
export default function Autocomplete({
  value,
  onChange,
  suggestions = [],
  onPick,
  placeholder,
  required,
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const matches = useMemo(() => {
    const q = (value || '').trim().toLowerCase();
    if (!q) return [];
    return suggestions
      .filter((s) => {
        const l = s.label.toLowerCase();
        return l.includes(q) && l !== q;
      })
      .slice(0, 8);
  }, [value, suggestions]);

  return (
    <div className="relative" ref={ref}>
      <input
        type="text"
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        className="input"
        placeholder={placeholder}
        required={required}
        autoComplete="off"
      />
      {open && matches.length > 0 && (
        <div className="absolute z-40 top-full mt-1 w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl max-h-56 overflow-y-auto">
          {matches.map((s, i) => (
            <button
              key={`${s.label}-${i}`}
              type="button"
              onClick={() => { onChange(s.label); onPick && onPick(s); setOpen(false); }}
              className="w-full text-left px-3 py-2 text-sm flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-700/50 text-slate-700 dark:text-slate-300"
            >
              <span>{s.label}</span>
              {s.sub && <span className="text-xs text-slate-400 shrink-0">{s.sub}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
