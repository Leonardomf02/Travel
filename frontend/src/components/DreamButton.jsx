import { Heart } from 'lucide-react';
import { useDreams } from '../context/DreamsContext';

// Botão para marcar um sítio como "quero visitar". `place` = { name, region, kind, image_query }.
export default function DreamButton({ place, label = true, className = '' }) {
  const { isDream, toggleDream } = useDreams();
  const saved = isDream(place.name, place.region);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleDream(place);
      }}
      title={saved ? 'Remover dos guardados' : 'Quero visitar'}
      aria-pressed={saved}
      className={`inline-flex items-center gap-1.5 shrink-0 rounded-full transition-colors ${
        label ? 'px-3.5 py-2 text-xs font-semibold' : 'p-2'
      } ${
        saved
          ? 'bg-rose-100/80 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
          : 'border border-ink/15 text-ink/60 hover:border-rose-500 hover:text-rose-600 dark:border-white/15 dark:text-slate-300 dark:hover:border-rose-400 dark:hover:text-rose-300'
      } ${className}`}
    >
      <Heart className={`w-3.5 h-3.5 ${saved ? 'fill-current' : ''}`} />
      {label && (saved ? 'Guardado' : 'Quero visitar')}
    </button>
  );
}
