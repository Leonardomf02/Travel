import { countryNamePt } from './countries';

// Formatação das viagens do planeador. Uma viagem pode ter vários sítios e
// pode ainda não estar marcada ("flexible"): nesse caso as datas guardadas são
// só uma janela provisória e nunca se mostram ao utilizador.

export const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

export const isFlexible = (trip) => trip?.date_mode === 'flexible';

export function tripCities(trip) {
  if (Array.isArray(trip?.cities) && trip.cities.length > 0) return trip.cities;
  return trip?.destination ? [{ city: trip.destination, country: trip.country }] : [];
}

export function citiesLabel(trip) {
  const cities = tripCities(trip);
  return cities.map((c) => c.city).join(' · ') || '—';
}

// Onde ficam os sítios da viagem, sempre em português — a lista de cidades tem
// os países em inglês e os sítios do Explorar em PT, e "Alemanha · Germany" na
// mesma linha era o resultado. Um sítio que é o próprio país (ex: Islândia) já
// aparece no título, por isso não se repete aqui.
export function countriesLabel(trip) {
  const places = tripCities(trip);
  const names = places.map((p) => countryNamePt(p.city));
  const seen = [];
  for (const { country } of places) {
    const pt = countryNamePt(country);
    if (pt && !names.includes(pt) && !seen.includes(pt)) seen.push(pt);
  }
  return seen.join(' · ');
}

// "2026-09" → "Setembro" (com ano só quando não é o ano corrente)
export function monthLabel(key, { withYear = 'auto' } = {}) {
  const [y, m] = String(key).split('-').map(Number);
  if (!y || !m) return key;
  const name = MONTHS_PT[m - 1];
  const show = withYear === true || (withYear === 'auto' && y !== new Date().getFullYear());
  return show ? `${name} ${y}` : name;
}

export function monthsLabel(trip) {
  const months = trip?.months || [];
  if (months.length === 0) return '';
  return [...months].sort().map((m) => monthLabel(m)).join(' ou ');
}

export function tripNights(trip) {
  if (!trip?.start_date || !trip?.end_date) return 0;
  return Math.round((new Date(trip.end_date) - new Date(trip.start_date)) / 86400000);
}

export function tripDays(trip) {
  return isFlexible(trip) ? (trip.approx_days || tripNights(trip) + 1) : tripNights(trip) + 1;
}

const fmt = (d, opts) => new Date(d).toLocaleDateString('pt-PT', opts);

// Texto de "quando" pronto a mostrar num cartão ou cabeçalho.
export function whenLabel(trip, { long = false } = {}) {
  if (isFlexible(trip)) {
    const days = tripDays(trip);
    const months = monthsLabel(trip);
    const dias = `~${days} dia${days !== 1 ? 's' : ''}`;
    return months ? `${dias} em ${months}` : dias;
  }
  const start = fmt(trip.start_date, { day: 'numeric', month: long ? 'long' : 'short' });
  const end = fmt(trip.end_date, { day: 'numeric', month: long ? 'long' : 'short', year: 'numeric' });
  return `${start} → ${end}`;
}

export function tripStatus(trip) {
  if (isFlexible(trip)) {
    return { label: 'Por marcar', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' };
  }
  const now = new Date();
  const start = new Date(trip.start_date);
  const end = new Date(trip.end_date);
  if (now > end) return { label: 'Concluída', color: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300' };
  if (now >= start) return { label: 'Agora', color: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' };
  return { label: 'Planeada', color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' };
}
