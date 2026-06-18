import { useState } from 'react';
import { Star } from 'lucide-react';

// Rating 0–10 com 10 estrelas (cada estrela = 1 ponto, meia estrela = 0.5).
// Editável: clicar na metade esquerda de uma estrela dá .5, na direita o inteiro;
// clicar no mesmo valor limpa (volta a 0).
const SIZES = { sm: 'w-3.5 h-3.5', md: 'w-5 h-5', lg: 'w-7 h-7' };

export default function StarRating({
  value = 0,
  onChange,
  readOnly = false,
  size = 'md',
  showValue = true,
}) {
  const [hover, setHover] = useState(null);
  const display = hover ?? value ?? 0;
  const cls = SIZES[size] || SIZES.md;

  const set = (v) => {
    if (readOnly || !onChange) return;
    onChange(value === v ? 0 : v);
  };

  return (
    <div className="flex items-center gap-1.5">
      <div
        className="flex items-center"
        onMouseLeave={() => !readOnly && setHover(null)}
      >
        {Array.from({ length: 10 }, (_, idx) => {
          const i = idx + 1;
          const full = display >= i;
          const half = !full && display >= i - 0.5;
          return (
            <span key={i} className="relative inline-flex shrink-0">
              <Star className={`${cls} text-slate-300 dark:text-slate-600`} />
              {(full || half) && (
                <span className={`absolute inset-y-0 left-0 overflow-hidden ${half ? 'w-1/2' : 'w-full'}`}>
                  <Star className={`${cls} fill-amber-400 text-amber-400`} />
                </span>
              )}
              {!readOnly && (
                <>
                  <button
                    type="button"
                    aria-label={`${i - 0.5} de 10`}
                    onMouseEnter={() => setHover(i - 0.5)}
                    onClick={() => set(i - 0.5)}
                    className="absolute inset-y-0 left-0 w-1/2 cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label={`${i} de 10`}
                    onMouseEnter={() => setHover(i)}
                    onClick={() => set(i)}
                    className="absolute inset-y-0 right-0 w-1/2 cursor-pointer"
                  />
                </>
              )}
            </span>
          );
        })}
      </div>
      {showValue && (
        <span className="text-sm font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
          {Number(display).toFixed(1)}
          <span className="text-slate-400 dark:text-slate-500 text-xs font-normal">/10</span>
        </span>
      )}
    </div>
  );
}
