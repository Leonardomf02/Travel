import { Link } from 'react-router-dom';
import { Bookmark, Plane } from 'lucide-react';
import { useSavedFlights } from '../context/SavedFlightsContext';
import FlightCard from './FlightCard';

const SOURCE_LABEL = { flights: 'Voos', deals: 'Deals' };

export default function SavedFlightsList() {
  const { saved } = useSavedFlights();

  if (saved.length === 0) {
    return (
      <div className="bg-paper-card dark:bg-paper-dark-card rounded-2xl border border-ink/[0.07] dark:border-white/[0.07] text-center py-16">
        <Plane className="w-9 h-9 text-ink/25 dark:text-slate-600 mx-auto mb-4" />
        <p className="font-display text-xl text-ink dark:text-white">Ainda não guardaste voos</p>
        <p className="text-sm text-ink/45 dark:text-slate-500 mt-2 max-w-md mx-auto">
          Carrega no{' '}
          <Bookmark className="w-3.5 h-3.5 inline -mt-0.5" /> em qualquer voo ou deal dos{' '}
          <Link to="/flights" className="text-brand-700 dark:text-brand-300 font-medium">Voos</Link>{' '}
          para o veres aqui.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {saved.map((f) => (
        <FlightCard
          key={f.id}
          flight={f}
          source={f.source}
          footerLeft={
            <span className="text-[11px] font-medium px-2 py-1 rounded-full bg-ink/[0.05] text-ink/55 dark:bg-white/[0.07] dark:text-slate-400">
              {SOURCE_LABEL[f.source] || 'Guardado'}
            </span>
          }
        />
      ))}
    </div>
  );
}
