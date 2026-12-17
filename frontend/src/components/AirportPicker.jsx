import { useState, useEffect, useMemo, useRef } from 'react';
import { ChevronDown, MapPin, X } from 'lucide-react';
import { countryCode, countryNamePt } from '../lib/countries';
import { cityLabel, cityShort, indexAirports, searchAirports, searchRegions } from '../lib/destinations';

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

  const index = useMemo(() => indexAirports(airports), [airports]);
  // Sem gralhas primeiro; só se nada bater é que se aceitam.
  const strictFound = useMemo(
    () => ({
      regions: searchRegions(airports, search, { fuzzy: false }),
      airports: searchAirports(index, search, { fuzzy: false }),
    }),
    [airports, index, search]
  );
  const useFuzzy = !strictFound.regions.length && !strictFound.airports.length;
  const regions = useMemo(
    () => (useFuzzy ? searchRegions(airports, search) : strictFound.regions),
    [useFuzzy, airports, search, strictFound]
  );

  // Agrupado por país (nome PT). "Turkey" e "Türkiye" caem no mesmo grupo.
  // Sem pesquisa por ordem alfabética; com pesquisa o país do melhor resultado primeiro.
  const filtered = useMemo(() => {
    const groups = new Map();
    for (const a of useFuzzy ? searchAirports(index, search) : strictFound.airports) {
      const key = countryCode(a.country) || a.country;
      if (!groups.has(key)) groups.set(key, { label: countryNamePt(a.country), airports: [] });
      groups.get(key).airports.push(a);
    }
    const list = [...groups.values()];
    if (!search.trim()) list.sort((x, y) => x.label.localeCompare(y.label, 'pt'));
    return list;
  }, [index, search, useFuzzy, strictFound]);

  const toggle = (code) => {
    onChange(
      selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code]
    );
  };

  const toggleMany = (codes) => {
    const allIn = codes.every((c) => selected.includes(c));
    onChange(
      allIn
        ? selected.filter((c) => !codes.includes(c))
        : [...new Set([...selected, ...codes])]
    );
  };

  const getLabel = (code) => {
    const a = airports.find((ap) => ap.code === code);
    return a ? cityShort(a) : code;
  };

  const colorMap = {
    brand: {
      tag: 'bg-brand-100/80 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300',
      active: 'bg-brand-100/60 dark:bg-brand-500/15 text-brand-800 dark:text-brand-300',
      check: 'text-brand-700 dark:text-brand-300',
    },
    emerald: {
      tag: 'bg-emerald-100/80 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
      active: 'bg-emerald-100/60 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
      check: 'text-emerald-700 dark:text-emerald-300',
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
            className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${c.tag}`}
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
        <div className="absolute z-40 top-full mt-2 w-full bg-paper-card dark:bg-paper-dark-card rounded-2xl border border-ink/10 dark:border-white/10 shadow-soft-lg max-h-72 overflow-hidden flex flex-col animate-in">
          <div className="p-2.5 border-b border-ink/10 dark:border-white/10">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cidade, país ou região (PT ou EN)..."
              className="w-full px-3 py-2 bg-ink/5 dark:bg-white/5 border-0 rounded-md text-sm focus:bg-ink/10 dark:focus:bg-white/10 placeholder:text-ink/35 dark:placeholder:text-slate-500 dark:text-slate-200"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className="overflow-y-auto flex-1">
            {regions.map((r) => {
              const allIn = r.codes.every((code) => selected.includes(code));
              return (
                <button
                  key={r.name}
                  className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between transition-colors ${
                    allIn ? c.active : 'text-ink/80 dark:text-slate-300 hover:bg-ink/5 dark:hover:bg-white/5'
                  }`}
                  onClick={() => toggleMany(r.codes)}
                >
                  <span className="flex items-center gap-2">
                    <MapPin className="w-3.5 h-3.5 opacity-50" />
                    <span>
                      {r.name}{' '}
                      <span className="text-ink/40 dark:text-slate-500 text-xs">
                        {r.codes.length === 1 ? '1 aeroporto' : `todos os ${r.codes.length} aeroportos`}
                      </span>
                    </span>
                  </span>
                  {allIn && <span className={`text-xs ${c.check}`}>✓</span>}
                </button>
              );
            })}
            {filtered.map(({ label, airports: aps }) => (
              <div key={label}>
                <button
                  className="w-full text-left px-3.5 py-1.5 text-[11px] font-semibold text-ink/40 dark:text-slate-500 uppercase tracking-wider hover:bg-ink/5 dark:hover:bg-white/5 flex items-center justify-between"
                  onClick={() => toggleMany(aps.map((a) => a.code))}
                >
                  {label}
                  <span className="text-[10px] font-normal normal-case tracking-normal">todos</span>
                </button>
                {aps.map((a) => (
                  <button
                    key={a.code}
                    className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between transition-colors ${
                      selected.includes(a.code) ? c.active : 'text-ink/80 dark:text-slate-300 hover:bg-ink/5 dark:hover:bg-white/5'
                    }`}
                    onClick={() => toggle(a.code)}
                  >
                    <span>
                      {cityLabel(a)} <span className="text-ink/40 dark:text-slate-500 text-xs">{a.code}</span>
                    </span>
                    {selected.includes(a.code) && <span className={`text-xs ${c.check}`}>✓</span>}
                  </button>
                ))}
              </div>
            ))}
            {filtered.length === 0 && regions.length === 0 && (
              <p className="px-4 py-3 text-sm text-ink/40 dark:text-slate-500">
                Nenhum aeroporto Ryanair/Wizz encontrado para "{search}".
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
