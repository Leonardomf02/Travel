import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Compass, Heart, Loader2, Plane, Sparkles } from 'lucide-react';
import { api } from '../api';
import PhotoCarousel from './PhotoCarousel';
import DreamButton from './DreamButton';
import Flag from './Flag';
import { cityPt } from '../lib/destinations';
import { countryNamePt } from '../lib/countries';

const POLL_MS = 15000;

const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const fmtShort = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]}`;

// "janeiro e fevereiro · 2 a 3 noites", a partir das preferências do Perfil.
function prefsText(p) {
  if (!p) return '';
  const names = (p.months || []).map((m) => MONTHS_LONG[Number(m.slice(5, 7)) - 1]);
  const when = names.length === 0 ? '' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
  const nights = p.min_nights && p.max_nights
    ? p.min_nights === p.max_nights ? `${p.min_nights} noites` : `${p.min_nights} a ${p.max_nights} noites`
    : '';
  return [when, nights].filter(Boolean).join(' · ');
}
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];

const fmtDay = (iso) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' }) : '';

// O que fica nos Guardados ao carregar no coração: o porquê e as atrações,
// para dar para ver mais tarde mesmo depois de a sugestão desaparecer.
function dreamNotes(s) {
  const parts = [s.why];
  if (s.attractions.length) parts.push(`A ver: ${s.attractions.map((a) => a.name).join(', ')}.`);
  if (s.best_time) parts.push(`Melhor altura: ${s.best_time}.`);
  return parts.filter(Boolean).join(' ');
}

function FlightChip({ s }) {
  const f = s.flight;
  if (!f) return null;
  const where = s.flight_elsewhere ? ` para ${cityPt(f.city, f.country)}` : '';
  const cls =
    'inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-100/80 dark:bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300';
  const body = (
    <>
      <Plane className="w-3 h-3" />
      €{f.price}
      <span className="font-normal opacity-75">
        {where}
        {f.outbound_date ? ` · ${fmtShort(f.outbound_date)}` : ''} · {f.origin}
      </span>
    </>
  );
  const title = f.outbound_date
    ? `Ida e volta${where} de ${f.origin}: ${fmtShort(f.outbound_date)} a ${fmtShort(f.return_date)}, ${f.nights} noites (${f.airline})`
    : undefined;
  return f.booking_url ? (
    <a
      href={f.booking_url}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className={`${cls} hover:bg-emerald-200/80 dark:hover:bg-emerald-500/25`}
    >
      {body}
    </a>
  ) : (
    <span className={cls} title={title}>
      {body}
    </span>
  );
}

function SuggestionCard({ s }) {
  // A foto do sítio e a seguir as das atrações, para ver arrastando para o lado.
  const slides = [
    { query: s.image_query, context: s.country, title: s.name },
    ...s.attractions.map((a) => ({ query: a.image_query, context: s.name, title: a.name })),
  ];
  return (
    <article className="card !p-0 overflow-hidden flex flex-col">
      <div className="relative">
        <PhotoCarousel slides={slides} className="h-36" />
        <Flag country={s.country} className="absolute top-2.5 left-2.5 w-7 h-5 pointer-events-none" />
        <div className="absolute top-2 right-2 rounded-full bg-white/90 dark:bg-slate-900/80 shadow-sm">
          <DreamButton
          label={false}
          className="!border-0"
          place={{
            name: s.name,
            region: s.region || countryNamePt(s.country),
            kind: s.kind,
            image_query: s.image_query,
            notes: dreamNotes(s),
          }}
          />
        </div>
      </div>
      <div className="p-3.5 flex flex-col flex-1">
        <h3 className="font-semibold text-slate-900 dark:text-white leading-tight">{s.name}</h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
          {[s.region || countryNamePt(s.country), s.days ? `${s.days} dias` : null].filter(Boolean).join(' · ')}
        </p>
        {s.why && (
          <p className="text-[13px] leading-snug text-slate-600 dark:text-slate-300 mt-2 line-clamp-4">{s.why}</p>
        )}
        <div className="mt-auto pt-3 flex items-center justify-between gap-2">
          <FlightChip s={s} />
          <Link
            to={`/explore?place=${encodeURIComponent(s.name)}`}
            title="Guia completo no Explorar"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400"
          >
            <Compass className="w-3.5 h-3.5" />
            Guia
          </Link>
        </div>
      </div>
    </article>
  );
}

// Sugestões do dia no Dashboard. A IA gera-as 1x por dia no servidor; se ainda
// estiverem a ser feitas, mostram-se as do último dia e a página vai vendo.
export default function DailySuggestions() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await api.get('/suggestions/today');
        if (!alive) return;
        setData(d);
        setFailed(false);
        if (d.generating) timer.current = setTimeout(load, POLL_MS);
      } catch {
        if (alive) setFailed(true);
      }
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer.current);
    };
  }, []);

  if (failed && !data) return null;

  const items = data?.items || [];
  const waiting = !data || (data.generating && items.length === 0);

  return (
    <section className="mb-10">
      <div className="flex items-end justify-between gap-3 mb-4 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-brand-600 dark:text-brand-400" />
            Sugestões de hoje
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {data?.stale
              ? `Estas são de ${fmtDay(data.day)}. As de hoje estão a ser preparadas.`
              : 'Mudam todos os dias. Arrasta as fotos para ver mais e carrega no coração para guardar.'}{' '}
            <Link to="/profile#sugestoes" className="text-brand-600 dark:text-brand-400 hover:underline whitespace-nowrap">
              {prefsText(data?.prefs) ? `Para ${prefsText(data.prefs)}` : 'Escolher quando queres viajar'}
            </Link>
          </p>
        </div>
        <Link
          to="/saved?tab=places"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700"
        >
          <Heart className="w-4 h-4" />
          Guardados
        </Link>
      </div>

      {waiting ? (
        <div className="card flex items-center gap-3 py-10 justify-center text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
          A preparar as sugestões de hoje. Demora um ou dois minutos.
        </div>
      ) : items.length === 0 ? (
        <div className="card py-10 text-center text-sm text-slate-500 dark:text-slate-400">
          A IA não respondeu hoje. As sugestões aparecem quando voltar.
        </div>
      ) : (
        <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-4 ${data.stale ? 'opacity-70' : ''}`}>
          {items.map((s) => (
            <SuggestionCard key={s.name} s={s} />
          ))}
        </div>
      )}
    </section>
  );
}
