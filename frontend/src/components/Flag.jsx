import { Globe2 } from 'lucide-react';
import { countryCode } from '../lib/countries';

export { countryCode };

export default function Flag({ country, className = 'w-12 h-9' }) {
  const code = countryCode(country);
  const base = `${className} rounded-md object-cover ring-1 ring-black/10 dark:ring-white/10 shadow-sm shrink-0`;

  if (!code) {
    return (
      <div className={`${base} bg-slate-100 dark:bg-slate-700 flex items-center justify-center`}>
        <Globe2 className="w-1/2 h-1/2 text-slate-400" />
      </div>
    );
  }

  return (
    <img
      src={`https://flagcdn.com/${code}.svg`}
      alt={country}
      title={country}
      loading="lazy"
      className={base}
    />
  );
}
