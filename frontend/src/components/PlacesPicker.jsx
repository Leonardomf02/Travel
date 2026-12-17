import { useState, useRef, useEffect } from 'react';
import { MapPin, X, Plus, Sparkles, Heart, Compass } from 'lucide-react';
import { loadUserPlaces, searchPlaces, parsePlaceInput } from '../lib/places';
import Flag from './Flag';
import { countryNamePt } from '../lib/countries';
import Autocomplete from './Autocomplete';
import { REGION_SUGGESTIONS } from '../lib/exploreSuggestions';

// Etiqueta do tipo de sítio — só aparece quando não é uma cidade, que é o caso normal.
const KIND_LABEL = {
  'região': 'região', regiao: 'região', ilha: 'ilha', 'país': 'país',
  pais: 'país', natureza: 'natureza', zona: 'zona', spot: 'spot',
};

const SOURCE_ICON = { sonho: Heart, explorar: Compass };

// Sítios de uma viagem: cidades, mas também regiões, ilhas ou países inteiros —
// incluindo os que vieram do Explorar. `value` é [{city, country, kind?}].
export default function PlacesPicker({ value = [], onChange, onError }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [userPlaces, setUserPlaces] = useState([]);
  // Sítio escrito à mão que não reconhecemos: em vez de erro, perguntamos onde fica.
  const [pendingName, setPendingName] = useState('');
  const [pendingRegion, setPendingRegion] = useState('');
  const boxRef = useRef(null);

  useEffect(() => { loadUserPlaces().then(setUserPlaces); }, []);

  useEffect(() => {
    const close = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const suggestions = searchPlaces(text, { userPlaces, exclude: value });

  const add = (place) => {
    const exists = value.some(
      (c) => c.city.toLowerCase() === place.city.toLowerCase() &&
             (c.country || '').toLowerCase() === (place.country || '').toLowerCase()
    );
    if (!exists) onChange([...value, place]);
    setText('');
    setOpen(false);
    setHighlight(-1);
    setPendingName('');
    setPendingRegion('');
    onError?.('');
  };

  const addSuggestion = (p) => add({ city: p.name, country: p.region, kind: p.kind || undefined });

  const addFromText = () => {
    if (!text.trim()) return;
    const parsed = parsePlaceInput(text, userPlaces);
    if (parsed) {
      add(parsed);
    } else {
      // Não sabemos onde fica — perguntamos, em vez de recusar.
      setPendingName(text.trim());
      setPendingRegion('');
      setOpen(false);
      onError?.('');
    }
  };

  const confirmPending = () => {
    if (!pendingRegion.trim()) return;
    add({ city: pendingName, country: pendingRegion.trim() });
  };

  const remove = (idx) => onChange(value.filter((_, i) => i !== idx));

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown' && suggestions.length) {
      e.preventDefault();
      setOpen(true);
      setHighlight((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === 'ArrowUp' && suggestions.length) {
      e.preventDefault();
      setHighlight((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && highlight >= 0 && suggestions[highlight]) addSuggestion(suggestions[highlight]);
      else if (open && suggestions.length === 1) addSuggestion(suggestions[0]);
      else addFromText();
    } else if (e.key === 'Escape') {
      setOpen(false);
    } else if (e.key === 'Backspace' && !text && value.length) {
      remove(value.length - 1);
    }
  };

  return (
    <div ref={boxRef}>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {value.map((c, i) => {
            const kind = KIND_LABEL[(c.kind || '').toLowerCase()];
            const region = c.country && c.country !== c.city ? countryNamePt(c.country) : '';
            return (
              <span
                key={`${c.city}-${c.country}-${i}`}
                className="inline-flex items-center gap-2 pl-2 pr-1 py-1 rounded-lg bg-brand-50 dark:bg-brand-900/25 border border-brand-200/70 dark:border-brand-800/50 text-sm"
              >
                <Flag country={c.country} className="w-4 h-3 rounded-sm" />
                <span className="font-medium text-slate-800 dark:text-slate-100">{c.city}</span>
                {region && <span className="text-xs text-slate-400">{region}</span>}
                {kind && kind !== 'cidade' && (
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-brand-700/70 dark:text-brand-300/70">
                    {kind}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => remove(i)}
                  className="p-0.5 rounded text-slate-400 hover:text-red-500 hover:bg-white/60 dark:hover:bg-slate-800/60"
                  aria-label={`Remover ${c.city}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="relative">
        <div className="relative">
          <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={text}
            onChange={(e) => { setText(e.target.value); setOpen(true); setHighlight(-1); setPendingName(''); }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            className="input pl-9 pr-20"
            placeholder={value.length ? 'Adicionar outro sítio...' : 'Ex: Baviera, Sófia, Açores...'}
            autoComplete="off"
          />
          <button
            type="button"
            onClick={addFromText}
            disabled={!text.trim()}
            className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 disabled:opacity-40"
          >
            <Plus className="w-3 h-3" />
            Juntar
          </button>
        </div>

        {open && suggestions.length > 0 && (
          <ul className="absolute z-50 left-0 right-0 mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-60 overflow-y-auto">
            {suggestions.map((s, i) => {
              const SourceIcon = SOURCE_ICON[s.source];
              const kind = KIND_LABEL[(s.kind || '').toLowerCase()];
              return (
                <li
                  key={`${s.name}-${s.region}`}
                  onClick={() => addSuggestion(s)}
                  onMouseEnter={() => setHighlight(i)}
                  className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                    i === highlight
                      ? 'bg-blue-50 dark:bg-blue-900/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
                  }`}
                >
                  {SourceIcon ? (
                    <SourceIcon className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
                  ) : (
                    <MapPin className="w-4 h-4 text-blue-500 shrink-0" />
                  )}
                  <span className="font-medium text-slate-900 dark:text-white">{s.name}</span>
                  {s.region !== s.name && (
                    <span className="text-slate-400 text-sm">{countryNamePt(s.region)}</span>
                  )}
                  {kind && kind !== 'cidade' && (
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                      {kind}
                    </span>
                  )}
                  {SourceIcon && (
                    <span className="ml-auto text-[10px] text-brand-600/70 dark:text-brand-400/70 shrink-0">
                      {s.source === 'sonho' ? 'quero visitar' : 'do Explorar'}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Sítio desconhecido: perguntar onde fica em vez de dar erro */}
      {pendingName && (
        <div className="mt-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40">
          <p className="text-xs text-amber-800 dark:text-amber-300 mb-2">
            Não conheço <strong>{pendingName}</strong>. Onde fica?
          </p>
          <div className="flex gap-2">
            <Autocomplete
              value={pendingRegion}
              onChange={setPendingRegion}
              onPick={(s) => setPendingRegion(s.label)}
              onSubmit={() => confirmPending()}
              suggestions={REGION_SUGGESTIONS}
              hideExact={false}
              autoFocus
              wrapperClassName="flex-1"
              placeholder="Ex: Reino Unido"
            />
            <button
              type="button"
              onClick={confirmPending}
              disabled={!pendingRegion.trim()}
              className="btn-primary text-sm px-3 py-1.5 disabled:opacity-40"
            >
              Juntar
            </button>
            <button
              type="button"
              onClick={() => setPendingName('')}
              className="text-sm text-slate-500 hover:text-slate-700 px-2 dark:text-slate-400"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1">
        <Sparkles className="w-3 h-3" />
        Cidade, região, ilha ou país. Os sítios que guardaste no Explorar aparecem aqui.
      </p>
    </div>
  );
}
