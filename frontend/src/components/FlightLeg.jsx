import { Plane } from 'lucide-react';

const AIRLINE_STYLE = {
  'Ryanair': 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  'Wizz Air': 'bg-fuchsia-50 text-fuchsia-700 dark:bg-fuchsia-900/30 dark:text-fuchsia-300',
};

export const airlineClass = (name) =>
  AIRLINE_STYLE[name] || 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300';

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('pt-PT', { weekday: 'short', day: 'numeric', month: 'short' }) : '';

// Uma perna de voo (ida ou volta): dia em destaque + horas grandes com códigos.
// A Wizz não devolve hora de chegada → nesse caso mostra só a partida + código destino.
export default function FlightLeg({ label, labelColor, originCode, destCode, date, depTime, arrTime, airline }) {
  return (
    <div className="flex items-center gap-2 sm:gap-3 text-sm">
      <span className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${labelColor}`}>
        {label}
      </span>
      <span className="text-slate-600 dark:text-slate-300 font-medium w-[78px] capitalize shrink-0">
        {fmtDate(date)}
      </span>
      <div className="flex items-center gap-2 flex-1 min-w-0">
        <div className="text-center">
          <div className="font-bold text-slate-900 dark:text-white tabular-nums leading-none">
            {depTime || '—'}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">{originCode}</div>
        </div>
        <div className="flex-1 flex items-center gap-1 min-w-[24px] text-slate-300 dark:text-slate-600">
          <span className="h-px flex-1 bg-current" />
          <Plane className="w-3 h-3 rotate-90 shrink-0" />
          <span className="h-px flex-1 bg-current" />
        </div>
        <div className="text-center">
          <div className="font-bold text-slate-900 dark:text-white tabular-nums leading-none">
            {arrTime || destCode}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">{destCode}</div>
        </div>
      </div>
      <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded shrink-0 ${airlineClass(airline)}`}>
        {airline}
      </span>
    </div>
  );
}
