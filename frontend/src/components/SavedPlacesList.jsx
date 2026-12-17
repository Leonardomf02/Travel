import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useDreams } from '../context/DreamsContext';
import PlacePhoto from './PlacePhoto';
import Autocomplete from './Autocomplete';
import { EXPLORE_SUGGESTIONS, REGION_SUGGESTIONS } from '../lib/exploreSuggestions';
import { Heart, Plus, Trash2, Compass, MapPin, Loader2 } from 'lucide-react';

const PRIORITIES = {
  3: { label: 'Próxima viagem', chip: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300' },
  2: { label: 'Quero mesmo', chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300' },
  1: { label: 'Um dia', chip: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300' },
};

function PlaceCard({ place, onUpdate, onRemove }) {
  const [notes, setNotes] = useState(place.notes || '');
  const [removing, setRemoving] = useState(false);
  const prio = PRIORITIES[place.priority] || PRIORITIES[2];

  const cyclePriority = () => onUpdate(place.id, { priority: (place.priority % 3) + 1 });

  const saveNotes = () => {
    if ((place.notes || '') !== notes) onUpdate(place.id, { notes });
  };

  return (
    <div className="rounded-2xl overflow-hidden border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm flex flex-col">
      <div className="relative">
        <PlacePhoto
          query={place.image_query || place.name}
          context={place.region || ''}
          alt={place.name}
          className="h-40 w-full"
        />
        <button
          onClick={cyclePriority}
          title="Mudar prioridade"
          className={`absolute top-2 left-2 text-[11px] font-semibold px-2.5 py-1 rounded-lg shadow-sm ${prio.chip}`}
        >
          {prio.label}
        </button>
        <button
          onClick={async () => {
            setRemoving(true);
            await onRemove(place.id);
          }}
          title="Remover dos guardados"
          className="absolute top-2 right-2 p-1.5 rounded-lg bg-white/90 dark:bg-slate-900/80 text-slate-500 hover:text-red-500 shadow-sm transition-colors dark:text-slate-400"
        >
          {removing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
        </button>
      </div>

      <div className="p-4 flex flex-col flex-1">
        <h3 className="font-semibold text-slate-900 dark:text-white leading-tight">{place.name}</h3>
        <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-400 dark:text-slate-500">
          {place.region && (
            <span className="flex items-center gap-1">
              <MapPin className="w-3 h-3" />
              {place.region}
            </span>
          )}
          {place.kind && <span className="capitalize">· {place.kind}</span>}
        </div>

        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={saveNotes}
          rows={2}
          placeholder="Notas: porque queres ir, o que viste…"
          className="input mt-3 text-sm resize-none"
        />

        <Link
          to={`/explore?place=${encodeURIComponent(place.name)}`}
          className="mt-3 inline-flex items-center justify-center gap-2 text-xs font-semibold px-3 py-2 rounded-full border border-ink/15 text-ink/70 hover:border-brand-600 hover:text-brand-700 dark:border-white/15 dark:text-slate-300 dark:hover:border-brand-400 dark:hover:text-brand-200 transition-colors"
        >
          <Compass className="w-3.5 h-3.5" />
          Explorar
        </Link>
      </div>
    </div>
  );
}

export default function SavedPlacesList() {
  const { dreams, addDream, updateDream, removeDream } = useDreams();
  const [name, setName] = useState('');
  const [region, setRegion] = useState('');
  const [kind, setKind] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);

  const sorted = useMemo(
    () =>
      dreams
        .slice()
        .sort(
          (a, b) =>
            (b.priority || 2) - (a.priority || 2) ||
            new Date(b.created_at) - new Date(a.created_at)
        ),
    [dreams]
  );

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || adding) return;
    setAdding(true);
    setError(null);
    try {
      await addDream({ name: name.trim(), region: region.trim() || null, kind });
      setName('');
      setRegion('');
      setKind(null);
    } catch (err) {
      setError(err.message || 'Não consegui guardar');
    } finally {
      setAdding(false);
    }
  };

  return (
    <div>
      <form onSubmit={submit} className="card mb-6">
        <div className="flex flex-col sm:flex-row gap-3">
          {/* Escolher da lista já diz onde fica; escrito à mão, pergunta-se */}
          <Autocomplete
            value={name}
            onChange={(v) => {
              setName(v);
              setKind(null);
            }}
            onPick={(s) => {
              setKind(s.kind || null);
              setRegion(s.kind === 'país' ? '' : s.sub || '');
            }}
            suggestions={EXPLORE_SUGGESTIONS}
            hideExact={false}
            wrapperClassName="flex-1"
            placeholder="Sítio (ex: Lapland, Edimburgo)"
          />
          <Autocomplete
            value={region}
            onChange={setRegion}
            suggestions={REGION_SUGGESTIONS}
            wrapperClassName="flex-1"
            placeholder="Onde fica (opcional)"
          />
          <button
            type="submit"
            disabled={adding || !name.trim()}
            className="btn-primary flex items-center justify-center gap-2 shrink-0"
          >
            {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Adicionar
          </button>
        </div>
        {error && <p className="text-sm text-red-600 dark:text-red-400 mt-2">{error}</p>}
      </form>

      {sorted.length === 0 ? (
        <div className="card flex flex-col items-center justify-center py-16 text-center">
          <Heart className="w-12 h-12 text-slate-300 dark:text-slate-600 mb-3" />
          <p className="text-slate-500 dark:text-slate-400 max-w-md">
            Ainda não guardaste sítios. Adiciona um aqui ou{' '}
            <Link to="/explore" className="text-brand-700 dark:text-brand-300 font-medium">explora</Link>{' '}
            e carrega em "Quero visitar".
          </p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sorted.map((p) => (
            <PlaceCard key={p.id} place={p} onUpdate={updateDream} onRemove={removeDream} />
          ))}
        </div>
      )}
    </div>
  );
}
