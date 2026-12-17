import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plane, Heart } from 'lucide-react';
import usePersistentState from '../hooks/usePersistentState';
import { useSavedFlights } from '../context/SavedFlightsContext';
import { useDreams } from '../context/DreamsContext';
import SavedFlightsList from '../components/SavedFlightsList';
import SavedPlacesList from '../components/SavedPlacesList';

const TABS = [
  { value: 'flights', label: 'Voos', icon: Plane },
  { value: 'places', label: 'Sítios', icon: Heart },
];

export default function Saved() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = usePersistentState('saved.tab', 'flights');
  const { saved } = useSavedFlights();
  const { dreams } = useDreams();

  // ?tab=places serve os links externos (dashboard, rota antiga /dreams).
  const urlTab = params.get('tab');
  useEffect(() => {
    if (urlTab && TABS.some((t) => t.value === urlTab)) setTab(urlTab);
  }, [urlTab]);

  const select = (value) => {
    setTab(value);
    if (urlTab) setParams({}, { replace: true });
  };

  const counts = { flights: saved.length, places: dreams.length };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-6 mt-2">
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink dark:text-white">
          Guardados
        </h1>
      </div>

      <div className="seg mb-6">
        {TABS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            onClick={() => select(value)}
            className={`seg-btn ${tab === value ? 'seg-btn-active' : ''}`}
          >
            <Icon className="w-4 h-4" />
            {label}
            {counts[value] > 0 && (
              <span className="text-xs text-ink/35 dark:text-slate-500">{counts[value]}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'flights' ? <SavedFlightsList /> : <SavedPlacesList />}
    </div>
  );
}
