import { Plane } from 'lucide-react';

const AIRLINE_STYLE = {
  'Ryanair': 'bg-sky-100/70 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300',
  'Wizz Air': 'bg-rose-100/70 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300',
};

export const airlineClass = (name) =>
  AIRLINE_STYLE[name] || 'bg-ink/[0.06] text-ink/70 dark:bg-white/10 dark:text-slate-300';

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('pt-PT', { weekday: 'short', day: 'numeric', month: 'short' }) : '';

// Uma ponta da perna: hora grande com o código por baixo. Sem hora (Wizz não
// devolve chegada, deals antigos não têm horas) mostra só o código.
function Endpoint({ time, code }) {
  return (
    <div className="text-center">
      <div className="font-semibold text-[15px] text-ink dark:text-white tabular-nums leading-none">
        {time || code}
      </div>
      {time && <div className="text-[10px] text-ink/40 dark:text-slate-500 mt-0.5">{code}</div>}
    </div>
  );
}

// Uma perna de voo (ida ou volta): dia em destaque + horas grandes com códigos.
export default function FlightLeg({ label, labelColor, originCode, destCode, date, depTime, arrTime, airline }) {
  return (
    <div className="flex items-center gap-2 sm:gap-3 text-sm">
      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${labelColor}`}>
        {label}
      </span>
      <span className="text-xs text-ink/55 dark:text-slate-400 w-[80px] capitalize shrink-0">
        {fmtDate(date)}
      </span>
      <div className="flex items-center gap-2 flex-1 min-w-0">
        <Endpoint time={depTime} code={originCode} />
        <div className="flex-1 flex items-center gap-1.5 min-w-[24px] text-ink/15 dark:text-slate-700">
          <span className="h-px flex-1 border-t border-dotted border-current" />
          <Plane className="w-3 h-3 rotate-90 shrink-0 text-ink/30 dark:text-slate-500" />
          <span className="h-px flex-1 border-t border-dotted border-current" />
        </div>
        <Endpoint time={arrTime} code={destCode} />
      </div>
      <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${airlineClass(airline)}`}>
        {airline}
      </span>
    </div>
  );
}
