import { Globe2 } from 'lucide-react';

// Nome de país (inglês, como vem dos dados Ryanair/Wizz; alguns PT por segurança)
// → código ISO 3166-1 alpha-2 para a bandeira do flagcdn.
const CODES = {
  albania: 'al', andorra: 'ad', armenia: 'am', austria: 'at', azerbaijan: 'az',
  belarus: 'by', belgium: 'be', 'bosnia and herzegovina': 'ba',
  'bosnia & herzegovina': 'ba', 'bosnia-herzegovina': 'ba', bulgaria: 'bg',
  croatia: 'hr', cyprus: 'cy', 'czech republic': 'cz', czechia: 'cz',
  denmark: 'dk', egypt: 'eg', estonia: 'ee', finland: 'fi', france: 'fr',
  georgia: 'ge', germany: 'de', gibraltar: 'gi', greece: 'gr', hungary: 'hu',
  iceland: 'is', ireland: 'ie', israel: 'il', italy: 'it', jordan: 'jo',
  kazakhstan: 'kz', kosovo: 'xk', latvia: 'lv', lebanon: 'lb', lithuania: 'lt',
  luxembourg: 'lu', macedonia: 'mk', malta: 'mt', moldova: 'md', montenegro: 'me',
  morocco: 'ma', netherlands: 'nl', 'north macedonia': 'mk', norway: 'no',
  poland: 'pl', portugal: 'pt', romania: 'ro', russia: 'ru', 'saudi arabia': 'sa',
  serbia: 'rs', slovakia: 'sk', slovenia: 'si', spain: 'es', sweden: 'se',
  switzerland: 'ch', tunisia: 'tn', turkey: 'tr', ukraine: 'ua',
  'united arab emirates': 'ae', 'united kingdom': 'gb', 'great britain': 'gb',
  // variantes PT comuns
  alemanha: 'de', áustria: 'at', bélgica: 'be', croácia: 'hr', dinamarca: 'dk',
  eslováquia: 'sk', eslovénia: 'si', espanha: 'es', frança: 'fr', grécia: 'gr',
  hungria: 'hu', irlanda: 'ie', islândia: 'is', itália: 'it', letónia: 'lv',
  lituânia: 'lt', marrocos: 'ma', noruega: 'no', 'países baixos': 'nl',
  polónia: 'pl', 'reino unido': 'gb', roménia: 'ro', suécia: 'se', suíça: 'ch',
  turquia: 'tr',
};

export function countryCode(country) {
  if (!country) return null;
  return CODES[country.trim().toLowerCase()] || null;
}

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
