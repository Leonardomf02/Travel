import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import PlacePhoto from './PlacePhoto';

// Fotos lado a lado: arrasta-se para o lado (ou setas) para ver as seguintes.
// Só carrega a foto seguinte quando se chega perto dela, para não gastar
// pedidos de fotos em slides que ninguém vê.
// slides: [{ query, context, title }]
export default function PhotoCarousel({ slides, className = 'h-36' }) {
  const ref = useRef(null);
  const [index, setIndex] = useState(0);
  const [seen, setSeen] = useState(0);

  const go = (i) => {
    const el = ref.current;
    if (!el) return;
    const next = Math.max(0, Math.min(slides.length - 1, i));
    el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
  };

  const onScroll = () => {
    const el = ref.current;
    if (!el || !el.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    setIndex(i);
    setSeen((s) => Math.max(s, i));
  };

  return (
    <div className={`relative group ${className}`}>
      <div
        ref={ref}
        onScroll={onScroll}
        className="flex h-full overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((s, i) => (
          <div key={`${s.query}-${i}`} className="w-full h-full shrink-0 snap-center" title={s.title}>
            {i <= seen + 1 ? (
              <PlacePhoto query={s.query} context={s.context} alt={s.title} className="w-full h-full" creditOnHover />
            ) : (
              <div className="w-full h-full bg-slate-100 dark:bg-slate-700" />
            )}
          </div>
        ))}
      </div>

      {slides.length > 1 && (
        <>
          {index > 0 && (
            <button
              type="button"
              onClick={() => go(index - 1)}
              aria-label="Foto anterior"
              className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/40 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
          {index < slides.length - 1 && (
            <button
              type="button"
              onClick={() => go(index + 1)}
              aria-label="Foto seguinte"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/40 text-white flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
          <div className="absolute bottom-2 inset-x-0 flex justify-center gap-1 pointer-events-none">
            {slides.map((s, i) => (
              <span
                key={`dot-${i}`}
                className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/60'}`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
