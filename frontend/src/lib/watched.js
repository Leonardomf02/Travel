import { countryNamePt } from './countries';
import { cityShort } from './destinations';

// Texto das pesquisas seguidas, a partir do estado do formulário de voos.

const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const DAYS_SHORT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

const monthShort = (key) => {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS_SHORT[m - 1]} ${y}`;
};

const nextMonth = (key) => {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

// Meses seguidos viram um intervalo ("Out 2026 – Set 2027"); soltos, uma lista.
function monthsText(months) {
  const sorted = [...months].sort();
  if (sorted.length === 0) return '';
  if (sorted.length === 1) return monthShort(sorted[0]);
  const contiguous = sorted.every((k, i) => i === 0 || nextMonth(sorted[i - 1]) === k);
  if (contiguous) return `${monthShort(sorted[0])} a ${monthShort(sorted[sorted.length - 1])}`;
  return sorted.map(monthShort).join(', ');
}

const fmtDay = (iso) => {
  const [, m, d] = (iso || '').split('-').map(Number);
  return m && d ? `${d}/${String(m).padStart(2, '0')}` : '';
};

export function describeSearch(form, airports = []) {
  const byCode = new Map(airports.map((a) => [a.code, a]));
  const place = (code) => (byCode.has(code) ? cityShort(byCode.get(code)) : code);

  const from = (form.origins || []).map(place).join(', ');
  let to = 'Qualquer lado';
  if (form.destMode === 'airport' && form.destinations?.length) {
    to = form.destinations.map(place).join(', ');
  } else if (form.destMode !== 'airport' && form.destCountries?.length) {
    to = [...new Set(form.destCountries.map(countryNamePt))].join(', ');
  }

  const when =
    form.dateMode === 'exact'
      ? `${fmtDay(form.dateFrom)} a ${fmtDay(form.dateTo)}`
      : monthsText(form.selectedMonths || []);
  const parts = [when];
  if (form.tripType === 'oneway') {
    parts.push('só ida');
  } else {
    parts.push(
      form.minNights === form.maxNights ? `${form.minNights} noites` : `${form.minNights} a ${form.maxNights} noites`
    );
  }
  if (form.departureDays?.length) {
    parts.push(`partida ${[...form.departureDays].sort().map((d) => DAYS_SHORT[d]).join('/')}`);
  }
  if (form.includeMoreAirlines) parts.push('+ outras companhias');

  return { title: `${from} → ${to}`, subtitle: parts.filter(Boolean).join(' · ') };
}
