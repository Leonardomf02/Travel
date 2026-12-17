import { useState } from 'react';
import {
  BellRing,
  ChevronDown,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import FlightCard from './FlightCard';

const PAGE = 10;

const fmtWhen = (iso) =>
  iso
    ? new Date(/[Zz]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`).toLocaleString('pt-PT', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

function PriceChange({ best, prev }) {
  if (best == null || prev == null) return null;
  const diff = Math.round(best - prev);
  if (diff === 0) {
    return <span className="text-[11px] text-ink/40 dark:text-slate-500">igual à última vez</span>;
  }
  const down = diff < 0;
  const Icon = down ? TrendingDown : TrendingUp;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full ${
        down
          ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
          : 'bg-rose-100/80 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
      }`}
    >
      <Icon className="w-3 h-3" />
      {down ? '-' : '+'}€{Math.abs(diff)}
    </span>
  );
}

// Uma pesquisa seguida na aba Deals: melhor preço de hoje, variação desde a
// última corrida, mínimo de sempre e os voos encontrados (expansíveis).
export default function WatchedSearchCard({ ws, title, subtitle, onRun, onOpen, onDelete }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    try {
      await onRun(ws);
    } finally {
      setRunning(false);
    }
  };

  const atLow = ws.best_price != null && ws.lowest_price != null && ws.best_price <= ws.lowest_price + 0.01;
  const n = ws.results.length;

  return (
    <div
      className={`bg-paper-card dark:bg-paper-dark-card rounded-2xl border shadow-soft p-4 sm:p-5 ${
        ws.seen ? 'border-ink/[0.07] dark:border-white/[0.07]' : 'border-brand-500/40 dark:border-brand-400/30'
      } ${ws.expired ? 'opacity-60' : ''}`}
    >
      <div className="flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-full bg-brand-100/70 dark:bg-brand-500/15 flex items-center justify-center shrink-0">
          <BellRing className="w-[18px] h-[18px] text-brand-700 dark:text-brand-300" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-medium text-ink dark:text-white">{title}</h3>
            {!ws.seen && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-brand-700 text-white">
                Novo mínimo
              </span>
            )}
            {ws.expired && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-ink/[0.06] dark:bg-white/10 text-ink/50 dark:text-slate-400">
                datas já passaram
              </span>
            )}
          </div>
          <p className="text-xs text-ink/45 dark:text-slate-500 mt-0.5">{subtitle}</p>
          <p className="text-[11px] text-ink/35 dark:text-slate-500 mt-1.5">
            {ws.last_error
              ? `Falhou a ${fmtWhen(ws.last_run_at)}. Carrega em Atualizar.`
              : ws.last_run_at
                ? `Atualizada ${fmtWhen(ws.last_run_at)} · repete sozinha 1x por dia`
                : 'Ainda não correu'}
          </p>
        </div>
        <div className="text-right shrink-0">
          {ws.best_price != null && n > 0 ? (
            <>
              <div
                className={`text-2xl font-semibold tabular-nums leading-none ${
                  atLow ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink dark:text-white'
                }`}
              >
                €{Math.round(ws.best_price)}
              </div>
              <div className="mt-1.5 flex flex-col items-end gap-1">
                <PriceChange best={ws.best_price} prev={ws.prev_best_price} />
                {ws.lowest_price != null && (
                  <span className="text-[10px] text-ink/40 dark:text-slate-500 tabular-nums">
                    mín. de sempre €{Math.round(ws.lowest_price)}
                  </span>
                )}
              </div>
            </>
          ) : (
            <span className="text-xs text-ink/40 dark:text-slate-500">sem voos</span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap mt-4">
        {n > 0 && (
          <button
            onClick={() => setOpen(!open)}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-800"
          >
            {open ? 'Esconder voos' : `Ver ${n} voo${n !== 1 ? 's' : ''}`}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
        {!ws.expired && (
          <button
            onClick={run}
            disabled={running}
            className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 dark:border-white/15 px-3.5 py-1.5 text-xs font-semibold text-ink/70 dark:text-slate-300 hover:bg-ink/5 dark:hover:bg-white/5 disabled:opacity-50"
          >
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            {running ? 'A procurar...' : 'Atualizar'}
          </button>
        )}
        <button
          onClick={() => onOpen(ws)}
          className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 dark:border-white/15 px-3.5 py-1.5 text-xs font-semibold text-ink/70 dark:text-slate-300 hover:bg-ink/5 dark:hover:bg-white/5"
        >
          <Search className="w-3.5 h-3.5" />
          Abrir na pesquisa
        </button>
        <button
          onClick={() => onDelete(ws)}
          className="ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-ink/40 dark:text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Deixar de seguir
        </button>
      </div>

      {open && (
        <div className="mt-4 space-y-3">
          {ws.results.slice(0, shown).map((f, i) => (
            <FlightCard
              key={`${f.origin_code}-${f.destination_code}-${f.outbound_date}-${f.return_date}-${i}`}
              flight={{ ...f, trip_type: ws.trip_type }}
              source="flights"
            />
          ))}
          {shown < n && (
            <button
              onClick={() => setShown(shown + PAGE)}
              className="w-full text-center text-sm font-medium text-brand-700 dark:text-brand-300 py-2"
            >
              Mostrar mais ({n - shown})
            </button>
          )}
        </div>
      )}
    </div>
  );
}
