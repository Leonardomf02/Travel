import { useState, useEffect } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { fetchPlacePhoto } from '../lib/photos';

// Foto de um sítio, com estados de loading e de vazio. As fotos do Unsplash
// levam o crédito ao autor por cima, como as regras deles exigem.
export default function PlacePhoto({
  query,
  context = '',
  alt = '',
  className = 'h-40 w-full',
  // Em miniaturas pequenas o crédito não cabe: aparece só ao passar o rato.
  creditOnHover = false,
  // Dentro de um <a>/<Link> não pode haver outro <a>: o crédito vira um span
  // que abre a página do autor numa aba nova.
  insideLink = false,
}) {
  const [photo, setPhoto] = useState(undefined); // undefined=loading, null=sem foto

  useEffect(() => {
    let alive = true;
    setPhoto(undefined);
    fetchPlacePhoto(query, context).then((p) => {
      if (alive) setPhoto(p || null);
    });
    return () => {
      alive = false;
    };
  }, [query, context]);

  if (photo === undefined) {
    return (
      <div className={`${className} bg-slate-100 dark:bg-slate-700 flex items-center justify-center`}>
        <Loader2 className="w-5 h-5 text-slate-400 animate-spin" />
      </div>
    );
  }
  if (!photo) {
    return (
      <div className={`${className} bg-slate-100 dark:bg-slate-700 flex items-center justify-center`}>
        <Camera className="w-7 h-7 text-slate-300 dark:text-slate-500" />
      </div>
    );
  }

  return (
    <div className={`${className} relative overflow-hidden group`}>
      <img src={photo.url} alt={alt || query} loading="lazy" className="w-full h-full object-cover" />
      {photo.source === 'unsplash' && photo.author && (() => {
        const href = `${photo.authorUrl || 'https://unsplash.com'}?utm_source=travel&utm_medium=referral`;
        const cls = `absolute bottom-0 right-0 max-w-full truncate px-1.5 py-0.5 text-[9px] leading-none text-white/80 bg-black/35 rounded-tl hover:text-white transition-opacity cursor-pointer ${
          creditOnHover ? 'opacity-0 group-hover:opacity-100' : ''
        }`;
        if (insideLink) {
          return (
            <span
              role="link"
              className={cls}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                window.open(href, '_blank', 'noopener,noreferrer');
              }}
            >
              {photo.author} / Unsplash
            </span>
          );
        }
        return (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={(e) => e.stopPropagation()}
            className={cls}
          >
            {photo.author} / Unsplash
          </a>
        );
      })()}
    </div>
  );
}
