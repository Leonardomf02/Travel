import { useState, useRef, useMemo } from 'react';
import { useClickOutside } from './AirportPicker';
import { fold, rank, strictThenFuzzy } from '../lib/search';

// Nome e sinónimos contam primeiro; o `sub` (ex: o país de uma cidade) só
// depois, para "Itália" dar primeiro a Itália e só a seguir as cidades italianas.
function rankOf(s, q, fuzzy) {
  const r = rank(q, [s.label, s.terms || ''].join('|'), fuzzy);
  if (r !== Infinity || s.subSearch === false) return r;
  return rank(q, s.sub || '', fuzzy) + 10;
}

// Input de texto livre com sugestões filtradas. `suggestions`: [{label, sub?, terms?}].
// O `sub` (nome do país da cidade, nome PT do país) e os `terms` (sinónimos, não
// mostrados, separados por "|") também contam para a pesquisa, com gralhas.
// onChange(text) a cada tecla; onPick(suggestion) ao escolher da lista (rato ou
// setas + Enter); onSubmit(text) no Enter sem nenhuma sugestão destacada.
export default function Autocomplete({
  value,
  onChange,
  suggestions = [],
  onPick,
  onSubmit,
  placeholder,
  required,
  className = 'input',
  limit = 8,
  hideExact = true, // esconder a sugestão igual ao que já está escrito
  autoFocus = false,
  wrapperClassName = '',
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const matches = useMemo(() => {
    const q = fold(value || '');
    if (!q) return [];
    return strictThenFuzzy(suggestions, (s, fuzzy) =>
      hideExact && fold(s.label) === q ? Infinity : rankOf(s, q, fuzzy)
    ).slice(0, limit);
  }, [value, suggestions, limit, hideExact]);

  const pick = (s) => {
    onChange(s.label);
    onPick && onPick(s);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e) => {
    const shown = open && matches.length > 0;
    if (e.key === 'ArrowDown' && shown) {
      e.preventDefault();
      setActive((a) => (a + 1) % matches.length);
    } else if (e.key === 'ArrowUp' && shown) {
      e.preventDefault();
      setActive((a) => (a <= 0 ? matches.length - 1 : a - 1));
    } else if (e.key === 'Enter') {
      if (shown && active >= 0) {
        e.preventDefault();
        pick(matches[active]);
      } else if (onSubmit) {
        e.preventDefault();
        setOpen(false);
        onSubmit(value);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className={`relative ${wrapperClassName}`} ref={ref}>
      <input
        type="text"
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className={className}
        placeholder={placeholder}
        required={required}
        autoComplete="off"
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open && matches.length > 0}
        aria-autocomplete="list"
      />
      {open && matches.length > 0 && (
        <div
          role="listbox"
          className="absolute z-40 top-full mt-1 w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl max-h-72 overflow-y-auto"
        >
          {matches.map((s, i) => (
            <button
              key={`${s.label}-${i}`}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s)}
              className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between gap-3 text-slate-700 dark:text-slate-300 ${
                i === active ? 'bg-slate-100 dark:bg-slate-700/70' : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
              }`}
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
