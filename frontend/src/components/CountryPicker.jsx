import { useState, useMemo, useRef } from 'react';
import { ChevronDown, MapPin, Plane, X } from 'lucide-react';
import { useClickOutside } from './AirportPicker';
import Flag from './Flag';
import { countryNamePt } from '../lib/countries';
import {
  cityLabel,
  groupCountries,
  indexAirports,
  searchAirports,
  searchCountryGroups,
  searchRegions,
} from '../lib/destinations';

// `countries`/`selected`: nomes como vêm da API (EN). Pesquisa em PT ou EN.
// Com `airports` + `onPickAirports`, uma pesquisa por cidade ou região
// ("Edimburgo", "Escócia") propõe os aeroportos em vez de ficar vazia.
export default function CountryPicker({ countries, selected, onChange, placeholder, airports = [], onPickAirports }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const groups = useMemo(() => groupCountries(countries), [countries]);
  const index = useMemo(() => indexAirports(airports), [airports]);
  const q = search.trim();

  // Países, regiões e cidades. Primeiro só nomes certos; as gralhas só contam
  // se nada bater, senão "escocia" trazia também a Estónia e a Escópia.
  const { filtered, regions, cities } = useMemo(() => {
    const run = (fuzzy) => ({
      filtered: searchCountryGroups(groups, q, { fuzzy }),
      regions: onPickAirports ? searchRegions(airports, q, { fuzzy }) : [],
      // cidades só a partir de 3 letras, para "Ed" não encher a lista
      cities:
        onPickAirports && q.length >= 3
          ? searchAirports(index, q, { withCountry: false, fuzzy })
              .filter((a) => !/all airports|any$/i.test(a.city))
              .slice(0, 6)
          : [],
    });
    if (!q) return { ...run(false), filtered: groups };
    const strict = run(false);
    return strict.filtered.length || strict.regions.length || strict.cities.length ? strict : run(true);
  }, [groups, index, airports, q, onPickAirports]);

  const isOn = (g) => g.names.some((n) => selected.includes(n));
  const toggle = (g) =>
    onChange(isOn(g) ? selected.filter((n) => !g.names.includes(n)) : [...selected, ...g.names]);

  const pickAirports = (codes) => {
    onPickAirports(codes);
    setOpen(false);
    setSearch('');
  };

  // Chips: um por país, mesmo que tenha várias grafias selecionadas.
  const chips = groups.filter(isOn);

  return (
    <div className="relative" ref={ref}>
      <div
        className="input cursor-pointer min-h-[44px] flex flex-wrap gap-1.5 items-center pr-8"
        onClick={() => setOpen(!open)}
      >
        {chips.length === 0 && <span className="text-slate-400 text-sm">{placeholder}</span>}
        {chips.map((g) => (
          <span
            key={g.key}
            className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100/80 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
          >
            {g.label}
            <X
              className="w-3 h-3 opacity-50 hover:opacity-100 cursor-pointer"
              onClick={(e) => { e.stopPropagation(); toggle(g); }}
            />
          </span>
        ))}
        <ChevronDown className={`w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>

      {open && (
        <div className="absolute z-40 top-full mt-2 w-full bg-paper-card dark:bg-paper-dark-card rounded-2xl border border-ink/10 dark:border-white/10 shadow-soft-lg max-h-80 overflow-hidden flex flex-col animate-in">
          <div className="p-2.5 border-b border-ink/10 dark:border-white/10">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="País, região ou cidade (PT ou EN)..."
              className="w-full px-3 py-2 bg-ink/5 dark:bg-white/5 border-0 rounded-md text-sm focus:bg-ink/10 dark:focus:bg-white/10 placeholder:text-ink/35 dark:placeholder:text-slate-500 dark:text-slate-200"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className="overflow-y-auto flex-1">
            {(regions.length > 0 || cities.length > 0) && (
              <>
                <p className={sectionClass}>Regiões e cidades</p>
                {regions.map((r) => (
                  <button key={r.name} className={rowClass(false)} onClick={() => pickAirports(r.codes)}>
                    <span className="flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 opacity-50" />
                      <span>
                        {r.name}{' '}
                        <span className="text-ink/40 dark:text-slate-500 text-xs">
                          {countryNamePt(r.country)} · {r.codes.length === 1 ? '1 aeroporto' : `${r.codes.length} aeroportos`}
                        </span>
                      </span>
                    </span>
                  </button>
                ))}
                {cities.map((a) => (
                  <button key={a.code} className={rowClass(false)} onClick={() => pickAirports([a.code])}>
                    <span className="flex items-center gap-2">
                      <Plane className="w-3.5 h-3.5 opacity-50" />
                      <span>
                        {cityLabel(a)}{' '}
                        <span className="text-ink/40 dark:text-slate-500 text-xs">
                          {a.code} · {countryNamePt(a.country)}
                        </span>
                      </span>
                    </span>
                  </button>
                ))}
                {filtered.length > 0 && <p className={sectionClass}>Países</p>}
              </>
            )}
            {filtered.map((g) => (
              <button key={g.key} className={rowClass(isOn(g))} onClick={() => toggle(g)}>
                <span className="flex items-center gap-2">
                  <Flag country={g.names[0]} className="w-5 h-3.5" />
                  {g.label}
                </span>
                {isOn(g) && <span className="text-xs text-emerald-600">✓</span>}
              </button>
            ))}
            {filtered.length === 0 && regions.length === 0 && cities.length === 0 && (
              <p className="px-4 py-3 text-sm text-ink/40 dark:text-slate-500">
                A Ryanair/Wizz não voa para nada que bata com "{q}".
              </p>
            )}
          </div>
          {(regions.length > 0 || cities.length > 0) && (
            <p className="px-4 py-2 text-[11px] text-ink/40 dark:text-slate-500 border-t border-ink/10 dark:border-white/10">
              Escolher uma região ou cidade passa o destino para o modo Aeroporto.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const sectionClass =
  'px-3.5 pt-2 pb-1 text-[11px] font-semibold text-ink/40 dark:text-slate-500 uppercase tracking-wider';

const rowClass = (active) =>
  `w-full text-left px-4 py-2 text-sm flex items-center justify-between transition-colors ${
    active
      ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-800 dark:text-emerald-300'
      : 'text-ink/80 dark:text-slate-300 hover:bg-ink/5 dark:hover:bg-white/5'
  }`;
