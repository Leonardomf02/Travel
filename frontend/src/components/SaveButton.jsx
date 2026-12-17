import { Bookmark } from 'lucide-react';
import {
  useSavedFlights,
  normalizeFlight,
  flightFingerprint,
} from '../context/SavedFlightsContext';

// Botão de guardar (bookmark) para um voo. `source`: "flights" ou "deals".
export default function SaveButton({ flight, source, className = '' }) {
  const { isSaved, toggleSave } = useSavedFlights();
  const saved = isSaved(flightFingerprint(normalizeFlight(flight, source)));

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleSave(flight, source);
      }}
      title={saved ? 'Remover dos guardados' : 'Guardar voo'}
      aria-pressed={saved}
      className={`inline-flex items-center gap-1.5 shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold transition-colors ${
        saved
          ? 'bg-brand-100/80 text-brand-800 dark:bg-brand-500/20 dark:text-brand-200'
          : 'border border-ink/15 text-ink/60 hover:border-brand-600 hover:text-brand-700 dark:border-white/15 dark:text-slate-300 dark:hover:border-brand-400 dark:hover:text-brand-200'
      } ${className}`}
    >
      <Bookmark className={`w-3.5 h-3.5 ${saved ? 'fill-current' : ''}`} />
      {saved ? 'Guardado' : 'Guardar'}
    </button>
  );
}
