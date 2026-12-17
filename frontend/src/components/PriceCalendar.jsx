import { useEffect, useMemo, useState } from 'react';
import { BarChart3, CalendarDays, ChevronLeft, ChevronRight, Loader2, RotateCcw } from 'lucide-react';
import { api } from '../api';
import FlightCard from './FlightCard';
import { normalizeFlight } from '../context/SavedFlightsContext';
import { cityShort } from '../lib/destinations';

// Calendário / gráfico de preços por dia, ao estilo do site da Ryanair.
// Só ida: preço da ida de cada dia. Ida e volta: em cada dia, o preço TOTAL da
// viagem mais barata que começa nesse dia (dentro das noites pedidas); depois de
// escolher a ida, o calendário passa a mostrar os dias de volta possíveis.

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEK = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

// Datas como "YYYY-MM-DD", sempre em UTC para não haver desvios de fuso.
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const weekday = (s) => (toDate(s).getUTCDay() + 6) % 7; // 0 = segunda
const monthOf = (s) => s.slice(0, 7);
const daysIn = (m) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
};
const monthName = (m, short = false) => {
  const [y, mo] = m.split('-').map(Number);
  return short ? `${MONTHS_SHORT[mo - 1]}` : `${MONTHS[mo - 1]} ${y}`;
};
const monthRange = (from, to) => {
  const out = [];
  let m = monthOf(from);
  while (m <= monthOf(to)) {
    out.push(m);
    const [y, mo] = m.split('-').map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return out;
};
const fmtDay = (s) =>
  `${WEEK[weekday(s)].toLowerCase()}, ${Number(s.slice(8))} ${MONTHS_SHORT[Number(s.slice(5, 7)) - 1]}`;
const euro = (v) => `€${Math.round(v)}`;
const euroExact = (v) => `€${v.toFixed(2).replace('.', ',')}`;

const RT_URL = {
  Ryanair: (o, d, out, ret) =>
    `https://www.ryanair.com/gb/en/trip/flights/select?adults=1&teens=0&children=0&infants=0&dateOut=${out}&dateIn=${ret}&originIata=${o}&destinationIata=${d}&isConnectedFlight=false&isReturn=true&discount=0`,
  'Wizz Air': (o, d, out, ret) =>
    `https://wizzair.com/en-gb/booking/select-flight/${o}/${d}/${out}/${ret}/1/0/0/null`,
};

function comboFlight(o, r, tripType) {
  const builder = r && o.airline === r.airline ? RT_URL[o.airline] : null;
  const url = !r ? o.booking_url : builder ? builder(o.origin, o.destination, o.date, r.date) : '';
  return normalizeFlight(
    {
      origin_code: o.origin,
      destination_code: o.destination,
      destination_city: o.dest_city,
      destination_country: o.dest_country,
      outbound_date: o.date,
      return_date: r?.date || '',
      nights: r ? Math.round((toDate(r.date) - toDate(o.date)) / 86400000) : 0,
      outbound_airline: o.airline,
      return_airline: r?.airline || '',
      outbound_departure_time: o.dep_time,
      outbound_arrival_time: o.arr_time,
      return_departure_time: r?.dep_time || '',
      return_arrival_time: r?.arr_time || '',
      price: Math.round((o.price + (r?.price || 0)) * 100) / 100,
      booking_url: url,
      outbound_booking_url: url ? '' : o.booking_url,
      return_booking_url: url ? '' : r?.booking_url || '',
      mixed_airlines: !!r && !url,
      trip_type: tripType,
    },
    'flights'
  );
}

// Barato / médio / caro pelos tercis dos preços visíveis.
function tiersOf(values) {
  const s = [...values].sort((a, b) => a - b);
  // Com 1-2 dias não há tercis: o mais barato é "barato", o resto "caro".
  if (s.length < 3) return (v) => (v <= s[0] ? 0 : 2);
  const t1 = s[Math.floor(s.length / 3)];
  const t2 = s[Math.floor((2 * s.length) / 3)];
  return (v) => (v <= t1 ? 0 : v <= t2 ? 1 : 2);
}

const TIER_CELL = [
  'bg-emerald-100 dark:bg-emerald-500/25',
  'bg-emerald-50 dark:bg-emerald-500/10',
  'bg-transparent',
];
const TIER_LABEL = ['Barato', 'Médio', 'Caro'];

function Legend() {
  return (
    <div className="flex items-center justify-center gap-4 mt-4 text-xs text-ink/55 dark:text-slate-400">
      {TIER_LABEL.map((l, i) => (
        <span key={l} className="inline-flex items-center gap-1.5">
          <span className={`w-3.5 h-3.5 rounded ${TIER_CELL[i]} ring-1 ring-ink/10 dark:ring-white/15`} />
          {l}
        </span>
      ))}
    </div>
  );
}

function MonthGrid({ month, days, tier, selected, onPick }) {
  const first = `${month}-01`;
  const lead = weekday(first);
  const n = daysIn(month);
  const cells = [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  return (
    <div className="flex-1 min-w-0">
      <h4 className="font-medium text-ink dark:text-white mb-3">{monthName(month)}</h4>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEK.map((w) => (
          <div key={w} className="text-[11px] font-medium text-ink/40 dark:text-slate-500 pb-1">{w}</div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const info = days.get(d);
          const isSel = selected === d;
          return (
            <button
              key={d}
              disabled={!info}
              onClick={() => onPick(d)}
              title={info ? `${fmtDay(d)} · ${euroExact(info.price)}` : undefined}
              className={`rounded-lg py-1.5 min-h-[52px] flex flex-col items-center justify-center transition-colors ${
                isSel
                  ? 'bg-brand-700 text-white'
                  : info
                    ? `${TIER_CELL[tier(info.price)]} hover:ring-2 hover:ring-brand-500/50 text-ink dark:text-white`
                    : 'text-ink/25 dark:text-slate-600 cursor-default'
              }`}
            >
              <span className={`text-sm ${info ? 'font-semibold' : ''}`}>{Number(d.slice(8))}</span>
              {info && (
                <span className={`text-[11px] tabular-nums ${isSel ? 'text-white/90' : 'text-ink/60 dark:text-slate-300'}`}>
                  {euro(info.price)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function niceMax(v) {
  const step = v > 200 ? 50 : v > 80 ? 20 : 10;
  return Math.ceil(v / step) * step || step;
}

function MonthGraph({ month, days, selected, onPick, routeLabel }) {
  const [hover, setHover] = useState(null);
  const n = daysIn(month);
  const list = Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const prices = list.map((d) => days.get(d)?.price).filter((v) => v != null);
  if (prices.length === 0) {
    return <p className="text-sm text-ink/45 dark:text-slate-500 text-center py-16">Sem voos neste mês.</p>;
  }
  const max = niceMax(Math.max(...prices));
  const min = Math.min(...prices);
  const H = 200;
  const ticks = [max, max / 2, 0];
  const hv = hover && days.get(hover);

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[620px] flex gap-2">
        {/* eixo y */}
        <div className="relative w-10 shrink-0 mt-3" style={{ height: H }}>
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2 text-[10px] text-ink/40 dark:text-slate-500 tabular-nums"
              style={{ top: H - (t / max) * H }}
            >
              €{t}
            </span>
          ))}
        </div>
        <div className="flex-1">
          <div className="relative mt-3" style={{ height: H }}>
            {ticks.map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t border-ink/[0.07] dark:border-white/[0.08]"
                style={{ top: H - (t / max) * H }}
              />
            ))}
            {/* mínimo do mês */}
            <div
              className="absolute inset-x-0 border-t border-emerald-600/70 dark:border-emerald-400/70"
              style={{ top: H - (min / max) * H }}
            >
              <span className="absolute right-0 -top-5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300 bg-paper-card dark:bg-paper-dark-card px-1 rounded">
                mín. {euro(min)}
              </span>
            </div>
            <div className="absolute inset-0 flex items-end">
              {list.map((d) => {
                const info = days.get(d);
                const isSel = selected === d;
                return (
                  <button
                    key={d}
                    disabled={!info}
                    onClick={() => onPick(d)}
                    onPointerEnter={() => setHover(d)}
                    onPointerLeave={() => setHover(null)}
                    onFocus={() => setHover(d)}
                    onBlur={() => setHover(null)}
                    aria-label={info ? `${fmtDay(d)}: ${euroExact(info.price)}` : `${fmtDay(d)}: sem voos`}
                    className="flex-1 h-full flex items-end justify-center group disabled:cursor-default"
                  >
                    {info && (
                      <span
                        className={`block w-full max-w-[24px] mx-[1px] rounded-t-[4px] transition-colors ${
                          isSel
                            ? 'bg-brand-700 dark:bg-brand-400'
                            : hover === d
                              ? 'bg-brand-500 dark:bg-brand-400/80'
                              : 'bg-brand-300/80 dark:bg-brand-500/50'
                        }`}
                        style={{ height: Math.max(3, (info.price / max) * H) }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
            {hv && (
              <div
                className={`absolute z-10 pointer-events-none bg-paper-card dark:bg-paper-dark-card border border-ink/10 dark:border-white/15 shadow-soft-lg rounded-xl px-3 py-2 text-xs whitespace-nowrap ${
                  Number(hover.slice(8)) > n * 0.6 ? '-translate-x-[calc(100%+14px)]' : 'translate-x-[14px]'
                }`}
                style={{
                  // Ao lado da barra (não por cima), com o topo dentro do gráfico.
                  left: `${((Number(hover.slice(8)) - 0.5) / n) * 100}%`,
                  bottom: Math.min(H - 76, Math.max(0, (hv.price / max) * H - 30)),
                }}
              >
                <div className="text-base font-semibold text-ink dark:text-white">{euroExact(hv.price)}</div>
                <div className="text-ink/55 dark:text-slate-400">{fmtDay(hover)}</div>
                <div className="text-ink/45 dark:text-slate-500">
                  {routeLabel(hv.leg)} · {hv.leg.airline}
                </div>
              </div>
            )}
          </div>
          {/* eixo x */}
          <div className="flex mt-1.5">
            {list.map((d) => (
              <div
                key={d}
                className={`flex-1 text-center leading-tight ${
                  selected === d ? 'text-ink dark:text-white font-bold' : 'text-ink/40 dark:text-slate-500'
                }`}
              >
                <div className="text-[10px] tabular-nums">{Number(d.slice(8))}</div>
                <div className="text-[9px]">{WEEK[weekday(d)].slice(0, 2)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PriceCalendar({ body, airports }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem('flights.calendarView') || 'calendar';
    } catch {
      return 'calendar';
    }
  });
  const [route, setRoute] = useState('all');
  const [out, setOut] = useState(null); // perna de ida escolhida
  const [ret, setRet] = useState(null); // perna de volta escolhida
  const [month, setMonth] = useState(null);

  const tripType = body.trip_type;
  const roundtrip = tripType !== 'oneway';
  const minN = body.min_nights;
  const maxN = body.max_nights;
  const depDays = useMemo(() => new Set(body.departure_days || []), [body.departure_days]);
  const bodyKey = JSON.stringify(body);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    setOut(null);
    setRet(null);
    setRoute('all');
    setMonth(null);
    api
      .post('/flights/calendar', body)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e?.message || 'Não deu para carregar o calendário.'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [bodyKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeView = (v) => {
    setView(v);
    try {
      localStorage.setItem('flights.calendarView', v);
    } catch {
      // sem storage: fica só nesta sessão
    }
  };

  const byCode = useMemo(() => new Map(airports.map((a) => [a.code, a])), [airports]);
  const place = (code) => (byCode.has(code) ? cityShort(byCode.get(code)) : code);
  const routeLabel = (l) => `${place(l.origin)} → ${place(l.destination)}`;

  const routes = useMemo(() => {
    const seen = new Map();
    for (const l of data?.outbound || []) seen.set(`${l.origin}-${l.destination}`, l);
    return [...seen.entries()];
  }, [data]);

  // Voltas por rota+dia, para emparelhar depressa.
  const inIndex = useMemo(() => {
    const m = new Map();
    for (const l of data?.inbound || []) m.set(`${l.origin}-${l.destination}-${l.date}`, l);
    return m;
  }, [data]);

  const bestReturn = (o) => {
    let best = null;
    for (let n = minN; n <= maxN; n++) {
      const r = inIndex.get(`${o.destination}-${o.origin}-${addDays(o.date, n)}`);
      if (r && (!best || r.price < best.price)) best = r;
    }
    return best;
  };

  // Fase 1: dias de ida. Fase 2 (ida e volta com ida escolhida): dias de volta.
  const phase = roundtrip && out ? 'in' : 'out';
  const days = useMemo(() => {
    const m = new Map();
    if (!data) return m;
    if (phase === 'out') {
      for (const l of data.outbound) {
        if (route !== 'all' && `${l.origin}-${l.destination}` !== route) continue;
        if (depDays.size && !depDays.has(weekday(l.date))) continue;
        let price = l.price;
        let r = null;
        if (roundtrip) {
          r = bestReturn(l);
          if (!r) continue;
          price = l.price + r.price;
        }
        const cur = m.get(l.date);
        if (!cur || price < cur.price) m.set(l.date, { price, leg: l, ret: r });
      }
    } else {
      for (let n = minN; n <= maxN; n++) {
        const d = addDays(out.date, n);
        const r = inIndex.get(`${out.destination}-${out.origin}-${d}`);
        if (r) m.set(d, { price: out.price + r.price, leg: r });
      }
    }
    return m;
  }, [data, phase, route, out, depDays, inIndex, roundtrip, minN, maxN]); // eslint-disable-line react-hooks/exhaustive-deps

  const months = useMemo(() => {
    if (phase === 'in') return monthRange(addDays(out.date, minN), addDays(out.date, maxN));
    return monthRange(body.date_from, body.date_to);
  }, [phase, out, minN, maxN, body.date_from, body.date_to]);

  const monthMin = useMemo(() => {
    const m = new Map();
    for (const [d, info] of days) {
      const k = monthOf(d);
      if (!m.has(k) || info.price < m.get(k)) m.set(k, info.price);
    }
    return m;
  }, [days]);

  // Mês visível: o escolhido se for válido, senão o primeiro com voos.
  const shownMonth =
    month && months.includes(month) ? month : months.find((m) => monthMin.has(m)) || months[0];
  const idx = months.indexOf(shownMonth);
  const tier = useMemo(() => tiersOf([...days.values()].map((v) => v.price)), [days]);

  const pick = (d) => {
    const info = days.get(d);
    if (!info) return;
    if (phase === 'out') {
      setOut(info.leg);
      setRet(null);
      setMonth(null);
    } else {
      setRet(info.leg);
    }
  };

  const resetOut = () => {
    setMonth(out ? monthOf(out.date) : null);
    setOut(null);
    setRet(null);
  };

  if (loading) {
    return (
      <div className="card flex items-center justify-center gap-2 py-16 text-sm text-ink/50 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
        A carregar os preços de cada dia...
      </div>
    );
  }
  if (error) {
    return <div className="card text-center py-14 text-sm text-red-500">{error}</div>;
  }
  if (!data || days.size === 0 && phase === 'out') {
    return (
      <div className="card text-center py-14 text-sm text-ink/50 dark:text-slate-400">
        Sem voos com estas datas e noites.
      </div>
    );
  }

  const selectedDay = phase === 'out' ? out?.date : ret?.date;
  const chosen = roundtrip ? out && ret && comboFlight(out, ret, tripType) : out && comboFlight(out, null, tripType);

  return (
    <div className="space-y-4 animate-fade-up">
      <div className="card !p-4 sm:!p-6">
        {/* Topo: instruções + vista */}
        <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
          <div className="min-w-0">
            <h3 className="font-medium text-ink dark:text-white">
              {phase === 'out' ? 'Escolhe o dia da ida' : 'Escolhe o dia da volta'}
            </h3>
            <p className="text-xs text-ink/45 dark:text-slate-500 mt-0.5 max-w-xl">
              {!roundtrip
                ? 'Preço da ida mais barata de cada dia.'
                : phase === 'out'
                  ? `Preço da ida e volta mais barata a partir de cada dia (${minN} a ${maxN} noites).`
                  : 'Preço total da ida e volta.'}
            </p>
          </div>
          <div className="seg !p-0.5">
            <button
              onClick={() => changeView('calendar')}
              className={`seg-btn !px-2.5 !py-1 !text-xs ${view === 'calendar' ? 'seg-btn-active' : ''}`}
            >
              <CalendarDays className="w-3 h-3" /> Calendário
            </button>
            <button
              onClick={() => changeView('graph')}
              className={`seg-btn !px-2.5 !py-1 !text-xs ${view === 'graph' ? 'seg-btn-active' : ''}`}
            >
              <BarChart3 className="w-3 h-3" /> Gráfico
            </button>
          </div>
        </div>

        {/* Rotas (com várias origens/destinos) */}
        {phase === 'out' && routes.length > 1 && (
          <div className="flex flex-wrap gap-1.5 mb-4">
            {[['all', null], ...routes].map(([key, l]) => (
              <button
                key={key}
                onClick={() => setRoute(key)}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                  route === key
                    ? 'bg-brand-700 text-white'
                    : 'bg-ink/[0.05] text-ink/60 hover:bg-ink/10 dark:bg-white/[0.07] dark:text-slate-400'
                }`}
              >
                {l ? routeLabel(l) : 'Todas as rotas'}
              </button>
            ))}
          </div>
        )}

        {/* Ida escolhida */}
        {phase === 'in' && (
          <div className="flex items-center justify-between gap-3 flex-wrap rounded-xl bg-brand-100/50 dark:bg-brand-500/10 px-3.5 py-2.5 mb-4 text-sm">
            <span className="text-ink/75 dark:text-slate-300">
              <span className="font-semibold text-ink dark:text-white">Ida:</span> {fmtDay(out.date)} ·{' '}
              {routeLabel(out)} · {out.dep_time && `${out.dep_time} · `}
              {out.airline} · {euroExact(out.price)}
            </span>
            <button
              onClick={resetOut}
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-brand-300"
            >
              <RotateCcw className="w-3 h-3" />
              Mudar ida
            </button>
          </div>
        )}

        {/* Meses */}
        <div className="flex items-center gap-1 mb-4">
          <button
            onClick={() => idx > 0 && setMonth(months[idx - 1])}
            disabled={idx <= 0}
            className="p-1.5 rounded-full text-ink/50 hover:bg-ink/5 dark:text-slate-400 dark:hover:bg-white/5 disabled:opacity-25"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 flex gap-1 overflow-x-auto">
            {months.map((m) => (
              <button
                key={m}
                onClick={() => setMonth(m)}
                className={`shrink-0 px-3 py-1.5 rounded-xl text-center transition-colors ${
                  m === shownMonth
                    ? 'bg-brand-700 text-white'
                    : 'hover:bg-ink/5 dark:hover:bg-white/5 text-ink/70 dark:text-slate-300'
                }`}
              >
                <div className="text-xs font-semibold capitalize">
                  {monthName(m, true)} {m.slice(2, 4)}
                </div>
                <div className={`text-[10px] tabular-nums ${m === shownMonth ? 'text-white/80' : 'text-ink/40 dark:text-slate-500'}`}>
                  {monthMin.has(m) ? `desde ${euro(monthMin.get(m))}` : '—'}
                </div>
              </button>
            ))}
          </div>
          <button
            onClick={() => idx < months.length - 1 && setMonth(months[idx + 1])}
            disabled={idx >= months.length - 1}
            className="p-1.5 rounded-full text-ink/50 hover:bg-ink/5 dark:text-slate-400 dark:hover:bg-white/5 disabled:opacity-25"
            aria-label="Mês seguinte"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {view === 'calendar' ? (
          <>
            <div className="flex flex-col md:flex-row gap-6">
              <MonthGrid month={shownMonth} days={days} tier={tier} selected={selectedDay} onPick={pick} />
              {months[idx + 1] && (
                <div className="hidden md:block flex-1 min-w-0">
                  <MonthGrid month={months[idx + 1]} days={days} tier={tier} selected={selectedDay} onPick={pick} />
                </div>
              )}
            </div>
            <Legend />
          </>
        ) : (
          <MonthGraph month={shownMonth} days={days} selected={selectedDay} onPick={pick} routeLabel={routeLabel} />
        )}
      </div>

      {chosen && <FlightCard flight={chosen} source="flights" className="animate-fade-up" />}
    </div>
  );
}
