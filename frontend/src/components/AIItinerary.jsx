import { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../api';
import { tripCities, tripDays, isFlexible, whenLabel } from '../lib/trips';
import {
  Sparkles,
  Loader2,
  Send,
  Trash2,
  RefreshCw,
  Bus,
  Landmark,
  Utensils,
  Hotel,
  Lightbulb,
  Activity,
  Clock,
  MapPin,
  Wand2,
  AlertCircle,
  Plus,
  RotateCcw,
  X,
  CheckCircle2,
  History,
  Download,
  Map as MapIcon,
  ChevronLeft,
  ChevronRight,
  Camera,
  BookOpen,
  ExternalLink,
  PiggyBank,
  Train,
  Globe,
  Info,
  AlertTriangle,
} from 'lucide-react';

const wikiCache = new Map();
const wikiGalleryCache = new Map();
const wikiExtractCache = new Map();

async function fetchWikiImage(query) {
  if (wikiCache.has(query)) return wikiCache.get(query);
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=1&prop=pageimages&pithumbsize=600&format=json&origin=*`;
    const r = await fetch(url);
    const data = await r.json();
    const pages = data?.query?.pages;
    if (pages) {
      for (const page of Object.values(pages)) {
        if (page?.thumbnail?.source) {
          wikiCache.set(query, page.thumbnail.source);
          return page.thumbnail.source;
        }
      }
    }
  } catch {}
  wikiCache.set(query, null);
  return null;
}

async function fetchWikiGallery(query, limit = 8) {
  if (wikiGalleryCache.has(query)) return wikiGalleryCache.get(query);
  const urls = [];
  const seen = new Set();
  try {
    const r = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        query
      )}&gsrlimit=${limit}&prop=pageimages&pithumbsize=900&format=json&origin=*`
    );
    const data = await r.json();
    const pages = data?.query?.pages;
    if (pages) {
      const sorted = Object.values(pages).sort((a, b) => (a.index || 999) - (b.index || 999));
      for (const p of sorted) {
        if (p?.thumbnail?.source && !seen.has(p.thumbnail.source)) {
          seen.add(p.thumbnail.source);
          urls.push(p.thumbnail.source);
        }
      }
    }
  } catch {}
  // Top up with Wikimedia Commons if thin.
  if (urls.length < 4) {
    try {
      const r = await fetch(
        `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
          query
        )}&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url&iiurlwidth=900&format=json&origin=*`
      );
      const data = await r.json();
      const pages = data?.query?.pages;
      if (pages) {
        for (const p of Object.values(pages)) {
          const info = p?.imageinfo?.[0];
          if (info?.thumburl && !seen.has(info.thumburl)) {
            seen.add(info.thumburl);
            urls.push(info.thumburl);
          }
        }
      }
    } catch {}
  }
  wikiGalleryCache.set(query, urls);
  return urls;
}

// Wikipedia text summary. Tries PT first, falls back to EN.
async function fetchWikiExtract(query) {
  if (wikiExtractCache.has(query)) return wikiExtractCache.get(query);

  const tryLang = async (lang) => {
    try {
      // Find the most relevant article title via search.
      const sr = await fetch(
        `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
          query
        )}&srlimit=1&format=json&origin=*`
      );
      const sdata = await sr.json();
      const hit = sdata?.query?.search?.[0];
      if (!hit) return null;
      const r = await fetch(
        `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title)}`
      );
      if (!r.ok) return null;
      const data = await r.json();
      if (!data.extract) return null;
      return {
        title: data.title,
        extract: data.extract,
        url: data.content_urls?.desktop?.page,
        lang,
      };
    } catch {
      return null;
    }
  };

  const result = (await tryLang('pt')) || (await tryLang('en'));
  wikiExtractCache.set(query, result);
  return result;
}

function ItemImage({ query, fallbackIcon: FallbackIcon }) {
  const [src, setSrc] = useState(() => wikiCache.get(query) || null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!query) { setFailed(true); return; }
    if (wikiCache.has(query)) {
      setSrc(wikiCache.get(query));
      return;
    }
    let cancelled = false;
    fetchWikiImage(query).then((url) => {
      if (cancelled) return;
      if (url) setSrc(url);
      else setFailed(true);
    });
    return () => { cancelled = true; };
  }, [query]);

  if (src) return <img src={src} alt="" className="w-full h-full object-cover" loading="lazy" />;
  return (
    <div className="w-full h-full bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-700 dark:to-slate-800 flex items-center justify-center">
      <FallbackIcon className="w-6 h-6 text-slate-400 dark:text-slate-600" />
    </div>
  );
}

function SpotGallery({ query, fallbackIcon: FallbackIcon = MapPin }) {
  const [images, setImages] = useState(wikiGalleryCache.get(query) || []);
  const [idx, setIdx] = useState(0);
  const [loading, setLoading] = useState(images.length === 0);

  useEffect(() => {
    if (images.length > 0) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    fetchWikiGallery(query).then((urls) => {
      if (cancelled) return;
      setImages(urls);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [query]);

  if (loading) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-700 dark:to-slate-800 flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-slate-400 animate-spin" />
      </div>
    );
  }
  if (images.length === 0) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-700 dark:to-slate-800 flex items-center justify-center">
        <FallbackIcon className="w-12 h-12 text-slate-400 dark:text-slate-600" />
      </div>
    );
  }

  const prev = () => setIdx((i) => (i - 1 + images.length) % images.length);
  const next = () => setIdx((i) => (i + 1) % images.length);

  return (
    <div className="relative w-full h-full bg-slate-100 dark:bg-slate-900">
      <img src={images[idx]} alt="" className="w-full h-full object-cover" />
      {images.length > 1 && (
        <>
          <button
            onClick={prev}
            className="absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 hover:bg-black/60 text-white"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={next}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 hover:bg-black/60 text-white"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="absolute top-2 right-2 text-[11px] font-medium text-white bg-black/50 backdrop-blur-sm px-2 py-0.5 rounded-full flex items-center gap-1">
            <Camera className="w-3 h-3" />
            {idx + 1}/{images.length}
          </span>
        </>
      )}
    </div>
  );
}

function SpotModal({ spot, day, trip, onClose }) {
  const baseQuery = spot.image_query || `${spot.name} ${day?.location || trip.destination}`;
  const wikiQuery = spot.type === 'food'
    ? `${spot.name} restaurant ${day?.location || trip.destination}`
    : `${spot.name} ${day?.location || trip.destination}`;

  const [extract, setExtract] = useState(null);
  const [extractLoading, setExtractLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setExtractLoading(true);
    fetchWikiExtract(wikiQuery).then((r) => {
      if (!cancelled) {
        setExtract(r);
        setExtractLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [wikiQuery]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const address = [spot.name, spot.neighborhood, day?.location || trip.destination, trip.country]
    .filter(Boolean)
    .join(', ');
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-2 sm:p-6"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-md" />
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] overflow-hidden flex flex-col sm:flex-row"
      >
        <button
          onClick={onClose}
          className="absolute top-3 right-3 z-20 p-2 rounded-full bg-black/50 hover:bg-black/70 text-white"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Left: Gallery */}
        <div className="sm:w-1/2 h-64 sm:h-auto flex-shrink-0">
          <SpotGallery query={baseQuery} fallbackIcon={spot.type === 'food' ? Utensils : Landmark} />
        </div>

        {/* Right: Text */}
        <div className="flex-1 p-5 sm:p-6 overflow-y-auto">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-1">{spot.name}</h2>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-3 flex-wrap">
            {spot.neighborhood && (
              <span className="flex items-center gap-1">
                <MapPin className="w-3 h-3" />{spot.neighborhood}
              </span>
            )}
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <span>{day?.location || trip.destination}, {trip.country}</span>
            {spot.duration && (
              <>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3" />{spot.duration}
                </span>
              </>
            )}
          </div>

          {/* Badges */}
          <div className="flex flex-wrap items-center gap-2 mb-4">
            {spot.price != null && (
              <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300">
                {spot.price === 0 ? 'Grátis' : `€${spot.price}`}
              </span>
            )}
            {spot.price_note && (
              <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">
                {spot.price_note}
              </span>
            )}
          </div>

          {/* AI description */}
          {spot.description && (
            <div className="mb-4">
              <p className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1">
                Resumo
              </p>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {spot.description}
              </p>
            </div>
          )}

          {/* Must-try (food) */}
          {spot.must_try && (
            <div className="mb-4 p-3 rounded-xl bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 border border-amber-200/50 dark:border-amber-700/30">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300 mb-1">
                <Sparkles className="w-3 h-3" />
                Tens de provar
              </div>
              <p className="text-sm text-amber-800 dark:text-amber-200">{spot.must_try}</p>
            </div>
          )}

          {/* Wikipedia extract */}
          <div className="mb-5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2">
              <BookOpen className="w-3 h-3" />
              História (Wikipedia)
            </div>
            {extractLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                A procurar...
              </div>
            ) : extract ? (
              <>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {extract.extract}
                </p>
                {extract.url && (
                  <a
                    href={extract.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline mt-2"
                  >
                    Ler mais na Wikipedia
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-400 italic">Sem entrada na Wikipedia para este sítio.</p>
            )}
          </div>

          {/* Actions */}
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-700">
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl"
            >
              <MapIcon className="w-4 h-4" />
              Abrir no Google Maps · guardar na lista
            </a>
            <a
              href={`https://www.google.com/search?q=${encodeURIComponent(spot.name + ' ' + (day?.location || trip.destination))}&tbm=isch`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-sm font-medium rounded-xl"
            >
              <Camera className="w-4 h-4" />
              Ver mais fotos no Google
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

const TIP_CONFIG = {
  saving:    { icon: PiggyBank,     label: 'Poupança',  bg: 'bg-emerald-50 dark:bg-emerald-900/20', text: 'text-emerald-700 dark:text-emerald-400', border: 'border-emerald-200 dark:border-emerald-800/40' },
  transport: { icon: Train,         label: 'Transporte', bg: 'bg-blue-50 dark:bg-blue-900/20',      text: 'text-blue-700 dark:text-blue-400',       border: 'border-blue-200 dark:border-blue-800/40' },
  culture:   { icon: Globe,         label: 'Cultura',    bg: 'bg-purple-50 dark:bg-purple-900/20',  text: 'text-purple-700 dark:text-purple-400',   border: 'border-purple-200 dark:border-purple-800/40' },
  food:      { icon: Utensils,      label: 'Comida',     bg: 'bg-orange-50 dark:bg-orange-900/20',  text: 'text-orange-700 dark:text-orange-400',   border: 'border-orange-200 dark:border-orange-800/40' },
  warning:   { icon: AlertTriangle, label: 'Atenção',    bg: 'bg-red-50 dark:bg-red-900/20',        text: 'text-red-700 dark:text-red-400',         border: 'border-red-200 dark:border-red-800/40' },
  practical: { icon: Info,          label: 'Prático',    bg: 'bg-slate-50 dark:bg-slate-700/40',    text: 'text-slate-700 dark:text-slate-300',     border: 'border-slate-200 dark:border-slate-700' },
};

const TYPE_CONFIG = {
  transport: { icon: Bus, label: 'Transporte', color: 'bg-blue-500', bg: 'bg-blue-50 dark:bg-blue-900/20', text: 'text-blue-700 dark:text-blue-400' },
  attraction: { icon: Landmark, label: 'Atração', color: 'bg-purple-500', bg: 'bg-purple-50 dark:bg-purple-900/20', text: 'text-purple-700 dark:text-purple-400' },
  food: { icon: Utensils, label: 'Comida', color: 'bg-orange-500', bg: 'bg-orange-50 dark:bg-orange-900/20', text: 'text-orange-700 dark:text-orange-400' },
  accommodation: { icon: Hotel, label: 'Estadia', color: 'bg-rose-500', bg: 'bg-rose-50 dark:bg-rose-900/20', text: 'text-rose-700 dark:text-rose-400' },
  activity: { icon: Activity, label: 'Atividade', color: 'bg-emerald-500', bg: 'bg-emerald-50 dark:bg-emerald-900/20', text: 'text-emerald-700 dark:text-emerald-400' },
  tip: { icon: Lightbulb, label: 'Dica', color: 'bg-amber-500', bg: 'bg-amber-50 dark:bg-amber-900/20', text: 'text-amber-700 dark:text-amber-400' },
};

// Gerações a decorrer, por viagem: { ctrl, promise }. Vive fora do componente de
// propósito — mudar de separador desmonta-o, e a geração demora minutos. Sem
// isto, voltar ao separador do plano mostrava o formulário vazio (parecia que
// nada estava a acontecer) e arrancava uma segunda geração da mesma viagem.
const inflight = new Map();

// Viagens cuja geração automática já arrancou nesta sessão — para o automatismo
// só disparar uma vez, mesmo que se saia e volte ao separador.
const autoStarted = new Set();

// Pedido inicial à IA quando a viagem acabou de ser criada: as notas do
// utilizador se as escreveu, senão um pedido genérico a partir da própria viagem.
function initialPrompt(trip) {
  const notes = (trip.notes || '').trim();
  const places = tripCities(trip).map((c) => c.city).join(', ');
  const dias = tripDays(trip);
  const quando = isFlexible(trip) ? ` Ainda não tenho datas: ${whenLabel(trip)}.` : '';
  if (notes) {
    return `Quero ver o melhor de ${places} em ${dias} dias.${quando} O que quero mesmo fazer: ${notes}`;
  }
  return `Quero ver o melhor de ${places} em ${dias} dias.${quando}`;
}

export default function AIItinerary({ trip, profile, autoStart = false }) {
  const [itinerary, setItinerary] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [history, setHistory] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showTips, setShowTips] = useState(true);
  const [tipCategoryFilter, setTipCategoryFilter] = useState('all');
  const [loading, setLoading] = useState(() => inflight.has(trip.id));
  const [loadingInitial, setLoadingInitial] = useState(true);
  // Pedido em fila no servidor por a IA estar em baixo.
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');

  // Modify
  const [modifyInput, setModifyInput] = useState('');
  const [modifying, setModifying] = useState(false);

  // Spot detail modal
  const [selectedSpot, setSelectedSpot] = useState(null); // { item, day } | null

  // Per-day "change location" inline editor
  const [editingDayNum, setEditingDayNum] = useState(null);
  const [editingDayValue, setEditingDayValue] = useState('');

  // Abort controller for in-flight AI requests (cancel button).
  const abortRef = useRef(null);

  // Mudar de separador NÃO cancela a geração — ela demora minutos quando os
  // agentes online estão em rate limit e cai para o modelo local, e antes disto
  // bastava clicar em "Resumo" para deitar fora o trabalho todo. Só o botão
  // Cancelar aborta. (Fechar a página aborta na mesma: o servidor cancela o
  // pedido quando o cliente desliga.)
  const cancelInflight = useCallback(() => {
    const job = inflight.get(trip.id);
    if (job) {
      job.ctrl.abort();
      inflight.delete(trip.id);
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, [trip.id]);

  // Liga o estado do componente a uma geração desta viagem (nova ou já a correr).
  const followGeneration = useCallback((job, pedido) => {
    setLoading(true);
    setError('');
    return job.promise.then(
      (data) => {
        // A IA estava em baixo: o servidor ficou com o pedido e volta a tentar.
        if (data?.status === 'pending') {
          setPending(data);
          setItinerary(null);
        } else {
          setItinerary(data);
          setHistory([pedido ?? job.prompt]);
          setPending(null);
        }
        setLoading(false);
      },
      (err) => {
        setError(err.name === 'AbortError' ? 'Pedido cancelado.' : err.message || 'Erro ao gerar plano.');
        setLoading(false);
      }
    );
  }, []);

  const handleGenerate = useCallback((text) => {
    const pedido = (text ?? prompt).trim();
    if (!pedido || inflight.has(trip.id)) return;
    setPrompt(pedido);

    const ctrl = new AbortController();
    const promise = api
      .post('/ai/itinerary', { trip_id: trip.id, prompt: pedido }, { signal: ctrl.signal })
      .finally(() => inflight.delete(trip.id));
    const job = { ctrl, promise, prompt: pedido };
    inflight.set(trip.id, job);
    return followGeneration(job, pedido);
  }, [prompt, trip.id, followGeneration]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let existing = null;
      try {
        const data = await api.get(`/ai/itinerary/${trip.id}`);
        if (cancelled) return;
        if (data.itinerary) {
          existing = data;
          setItinerary(data.itinerary);
          setPrompt(data.prompt || '');
          setHistory(data.history || []);
        }
        setPending(data.pending || null);
        if (data.pending && !data.itinerary) {
          setPrompt(data.pending.prompt || '');
          setLoadingInitial(false);
          return;
        }
      } catch {}
      if (cancelled) return;

      // Já havia uma geração a decorrer (voltámos ao separador): apanha-lhe o
      // resultado em vez de mostrar o formulário como se nada estivesse a acontecer.
      const job = inflight.get(trip.id);
      if (job) {
        setPrompt(job.prompt);
        setLoadingInitial(false);
        followGeneration(job);
        return;
      }

      // Sem plano ainda: a caixa já vem preenchida com a viagem e as notas, para
      // não se ter de reescrever à mão o que já se disse no planeador.
      if (!existing) setPrompt(initialPrompt(trip));
      setLoadingInitial(false);

      // Viagem acabada de criar: gera o plano sem o utilizador ter de pedir.
      if (!existing && autoStart && !autoStarted.has(trip.id)) {
        autoStarted.add(trip.id);
        handleGenerate(initialPrompt(trip));
      }
    })();
    return () => { cancelled = true; };
  }, [trip.id, autoStart]);

  // `auto` marca as instruções que a app escreve sozinha (incluir o que falta,
  // remover/substituir um item). O backend usa-as para falar com a IA mas não
  // as conta como pedidos do utilizador — senão as próprias palavras da
  // instrução apareciam depois na lista de sítios em falta.
  const runInstruction = async (instruction, { auto = false } = {}) => {
    if (!instruction || modifying) return;
    setModifying(true);
    setError('');
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const data = await api.post(
        '/ai/itinerary/modify',
        { trip_id: trip.id, instruction, auto },
        { signal: ctrl.signal }
      );
      setItinerary(data);
      if (!auto) setHistory((h) => [...h, instruction]);
    } catch (err) {
      if (err.name === 'AbortError') {
        setError('Pedido cancelado.');
      } else {
        setError(err.message || 'Erro ao alterar plano.');
      }
    } finally {
      abortRef.current = null;
      setModifying(false);
    }
  };

  const handleModify = async () => {
    if (!modifyInput.trim()) return;
    const text = modifyInput;
    setModifyInput('');
    await runInstruction(text);
  };

  const TYPE_LABEL_PT = {
    attraction: 'atração',
    food: 'comida',
    activity: 'atividade',
    transport: 'transporte',
    accommodation: 'estadia',
  };

  const removeItem = (day, item) => {
    const label = TYPE_LABEL_PT[item.type] || 'item';
    runInstruction(
      `No dia ${day.day_number}, remove "${item.name}" (${label}) do plano. Não adiciones substituto, simplesmente tira.`,
      { auto: true }
    );
  };

  const replaceItem = (day, item) => {
    const label = TYPE_LABEL_PT[item.type] || 'item';
    runInstruction(
      `No dia ${day.day_number}, substitui "${item.name}" (${label}) por outra opção diferente do mesmo tipo. Mantém o resto do plano.`,
      { auto: true }
    );
  };

  // Build a CSV of all spots in the itinerary, ready to import into Google My Maps.
  // Google My Maps geocodes from the `Address` column automatically — no lat/lng needed.
  const GEO_TYPES = new Set(['attraction', 'food', 'activity', 'accommodation']);

  const csvEscape = (val) => {
    const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const buildSpotsCsv = () => {
    const rows = [['Name', 'Address', 'Google Maps URL', 'Day', 'Type', 'Price', 'Notes']];
    (itinerary?.days || []).forEach((day) => {
      const loc = day.location || trip.destination;
      (day.items || []).forEach((item) => {
        if (!GEO_TYPES.has(item.type) || !item.name) return;
        const addressParts = [item.name];
        if (item.neighborhood) addressParts.push(item.neighborhood);
        addressParts.push(loc);
        if (trip.country) addressParts.push(trip.country);
        const address = addressParts.join(', ');
        const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

        const notesParts = [];
        if (item.description) notesParts.push(item.description);
        if (item.must_try) notesParts.push(`Provar: ${item.must_try}`);
        if (item.price_note) notesParts.push(item.price_note);
        if (item.duration) notesParts.push(`Duração: ${item.duration}`);
        const notes = notesParts.join(' | ');

        const priceStr =
          item.price == null ? '' : item.price === 0 ? 'Grátis' : `€${item.price}`;

        rows.push([
          item.name,
          address,
          mapsUrl,
          `Dia ${day.day_number}`,
          item.type,
          priceStr,
          notes,
        ]);
      });
    });
    return rows.map((r) => r.map(csvEscape).join(',')).join('\n');
  };

  const collectGeoSpots = () => {
    const spots = [];
    (itinerary?.days || []).forEach((day) => {
      const loc = day.location || trip.destination;
      (day.items || []).forEach((item) => {
        if (!GEO_TYPES.has(item.type) || !item.name) return;
        const address = [item.name, item.neighborhood, loc, trip.country]
          .filter(Boolean)
          .join(', ');
        spots.push({
          name: item.name,
          url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`,
        });
      });
    });
    return spots;
  };

  const handleOpenAllInMaps = () => {
    const spots = collectGeoSpots();
    if (spots.length === 0) {
      alert('Nenhum spot para abrir.');
      return;
    }
    const ok = confirm(
      `Vou abrir ${spots.length} separadores no Google Maps (um por spot).\n\n` +
      `Em cada separador clica "Guardar" → escolhe a lista (cria "${trip.destination}" se ainda não existir). ` +
      `Da segunda vez o Google lembra-se da lista.\n\n` +
      `⚠ Permite popups deste site se o browser pedir.`
    );
    if (!ok) return;

    // Open in small batches with a short delay so the browser doesn't block us
    // as a popup spammer. 5 tabs per ~400ms keeps Chrome happy up to ~50 tabs.
    const batchSize = 5;
    const delayMs = 400;
    spots.forEach((spot, i) => {
      const batchIdx = Math.floor(i / batchSize);
      setTimeout(() => {
        const w = window.open(spot.url, '_blank', 'noopener,noreferrer');
        if (!w && i === 0) {
          alert('O browser bloqueou os separadores. Permite popups para este site e tenta de novo.');
        }
      }, batchIdx * delayMs);
    });
  };

  const handleExportCsv = () => {
    const csv = buildSpotsCsv();
    const lineCount = csv.split('\n').length - 1; // minus header
    if (lineCount === 0) {
      alert('Nenhum spot para exportar.');
      return;
    }
    // Prepend BOM so Excel/Sheets opens UTF-8 properly.
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const safe = (s) => (s || '').replace(/[^a-zA-Z0-9-_]/g, '_');
    const a = document.createElement('a');
    a.href = url;
    a.download = `spots_${safe(trip.destination)}_${safe(trip.country)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const addMoreToDay = (day, kind) => {
    const labels = { attraction: 'atrações', food: 'restaurantes/comida', activity: 'atividades' };
    runInstruction(
      `No dia ${day.day_number}, adiciona pelo menos 4 a 5 novas ${labels[kind] || kind} interessantes e diferentes das que já estão no plano. NÃO removas nada do que já existe. NÃO removas o dia. NÃO toques nos outros dias.`,
      { auto: true }
    );
  };

  const fillEmptyDay = (day) => {
    runInstruction(
      `O dia ${day.day_number} ficou vazio na geração anterior (resposta truncada). Preenche-o agora com um plano completo de 8 a 12 items (atrações + comida + atividades + transportes), no estilo dos outros dias. NÃO toques em nenhum outro dia. NÃO removas nenhum dia.`,
      { auto: true }
    );
  };

  const forceDayLocation = async (day, newLocation) => {
    const loc = newLocation.trim();
    if (!loc || modifying) return;
    setModifying(true);
    setError('');
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const data = await api.post(
        '/ai/itinerary/replace-day',
        { trip_id: trip.id, day_number: day.day_number, new_location: loc },
        { signal: ctrl.signal }
      );
      setItinerary(data);
      setHistory((h) => [...h, `Dia ${day.day_number} → ${loc}`]);
    } catch (err) {
      if (err.name === 'AbortError') {
        setError('Pedido cancelado.');
      } else {
        setError(err.message || 'Erro ao mudar o dia.');
      }
    } finally {
      abortRef.current = null;
      setModifying(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm('Apagar o plano gerado?')) return;
    try {
      await api.delete(`/ai/itinerary/${trip.id}`);
      setItinerary(null);
      setPrompt('');
      setHistory([]);
    } catch {}
  };

  const profileMissing = !profile?.budget_level && !profile?.age && !profile?.is_student;

  if (loadingInitial) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="w-8 h-8 text-brand-600 animate-spin" />
      </div>
    );
  }

  // Pedido em fila: a IA estava em baixo e o servidor volta a tentar sozinho.
  if (!itinerary && pending && !loading) {
    const desde = pending.last_attempt
      ? new Date(pending.last_attempt + 'Z').toLocaleString('pt-PT', {
          day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
        })
      : null;
    return (
      <div className="card">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center">
            <Clock className="w-6 h-6 text-white" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Plano na fila</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              A IA está em baixo. O pedido ficou guardado e a app volta a tentar de {pending.retry_hours === 1 ? 'hora a hora' : `${pending.retry_hours} em ${pending.retry_hours} horas`} até sair.
            </p>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 mb-4">
          <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider mb-1">
            O pedido
          </p>
          <p className="text-sm text-slate-700 dark:text-slate-300">{pending.prompt}</p>
          <p className="text-[11px] text-amber-700/80 dark:text-amber-400/80 mt-2">
            {pending.attempts} tentativa{pending.attempts !== 1 ? 's' : ''}
            {desde && ` · última às ${desde}`}
            {pending.error && ` · ${pending.error}`}
          </p>
        </div>

        <p className="text-xs text-slate-400 dark:text-slate-500 mb-3">
          Não precisas de deixar a página aberta. Quando a IA voltar, o plano aparece aqui.
        </p>

        <div className="flex gap-2">
          <button
            onClick={() => handleGenerate(pending.prompt)}
            className="flex-1 py-2.5 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-xl flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            Tentar agora
          </button>
          <button
            onClick={async () => {
              try {
                await api.post(`/ai/itinerary/${trip.id}/cancel-pending`, {});
                setPending(null);
                setPrompt(initialPrompt(trip));
              } catch {}
            }}
            className="px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl"
          >
            Cancelar pedido
          </button>
        </div>
      </div>
    );
  }

  // No itinerary yet → show prompt UI
  if (!itinerary) {
    return (
      <div className="card">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center">
            <Wand2 className="w-6 h-6 text-white" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Plano de Viagem Inteligente</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Descreve o que queres e a IA cria um plano dia-a-dia.
            </p>
          </div>
        </div>

        {profileMissing && (
          <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl text-xs text-amber-700 dark:text-amber-400">
            <strong>Dica:</strong> define o teu <a href="/profile" className="underline font-medium">perfil de viajante</a> (idade, estudante, budget) para o plano ter descontos e preços ajustados.
          </div>
        )}

        <label className="label">A tua viagem</label>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={`Ex: Vou a ${trip.destination} mas só quero estar lá uns 2 dias, o necessário para ver tudo. O resto quero ir ver ilhas / nightlife / natureza...`}
          className="input min-h-[120px] resize-y mb-3"
        />

        {error && (
          <p className="text-sm text-red-500 mb-3 flex items-center gap-1">
            <AlertCircle className="w-4 h-4" />
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <button
            onClick={() => handleGenerate()}
            disabled={loading || !prompt.trim()}
            className="flex-1 py-3 text-sm font-semibold text-white bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 shadow-md"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                A criar plano... (pode demorar minutos)
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Gerar plano com IA
              </>
            )}
          </button>
          {loading && (
            <button
              onClick={cancelInflight}
              type="button"
              className="px-4 py-3 text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl"
            >
              Cancelar
            </button>
          )}
        </div>
        {loading && (
          <p className="mt-3 text-[11px] text-slate-400 dark:text-slate-500 text-center">
            Primeiro sai o resumo da viagem e depois cada dia, um a um.
            Podes ver os outros separadores enquanto esperas. Só não feches a página.
          </p>
        )}
      </div>
    );
  }

  // Has itinerary
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="card bg-gradient-to-br from-purple-50 to-pink-50 dark:from-purple-900/20 dark:to-pink-900/20 border-purple-200/50 dark:border-purple-800/30">
        <div className="flex items-start justify-between gap-4 mb-3">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="w-4 h-4 text-purple-500" />
              <span className="text-xs font-semibold text-purple-700 dark:text-purple-400 uppercase tracking-wider">Plano IA</span>
            </div>
            {itinerary.summary && (
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{itinerary.summary}</p>
            )}
            {itinerary.total_estimated_cost != null && (
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-3">
                Custo estimado total: <span className="font-bold text-purple-700 dark:text-purple-400">€{itinerary.total_estimated_cost}</span>
                <span className="text-xs text-slate-400 ml-1">por pessoa (soma dos dias)</span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-1 flex-wrap justify-end">
            <button
              onClick={handleOpenAllInMaps}
              title="Abrir cada spot no Google Maps (clicas Guardar em cada um)"
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors"
            >
              <MapIcon className="w-3.5 h-3.5" />
              Abrir tudo no Maps
            </button>
            <button
              onClick={handleExportCsv}
              title="Exportar CSV para Google My Maps"
              className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-600 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              onClick={handleDelete}
              title="Apagar plano"
              className="p-2 text-slate-400 hover:text-red-500 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Já há plano, mas foi pedido outro e a IA estava em baixo. */}
        {pending && (
          <div className="mt-3 p-3 bg-amber-50 dark:bg-amber-900/20 rounded-xl border border-amber-200 dark:border-amber-800/40 flex items-start gap-3">
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
                Novo plano na fila
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                A IA está em baixo. Este é o plano antigo, o novo aparece quando ficar pronto
                ({pending.attempts} tentativa{pending.attempts !== 1 ? 's' : ''}).
              </p>
            </div>
            <button
              onClick={() => handleGenerate(pending.prompt)}
              disabled={loading}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white shrink-0"
            >
              Tentar agora
            </button>
          </div>
        )}

        {/* O que foi pedido e o plano não tem. Comparado com os dias, não com o
            que o resumo garante ter incluído. */}
        {Array.isArray(itinerary.coverage_gaps) && itinerary.coverage_gaps.length > 0 && (
          <div className="mt-3 p-3 bg-red-50 dark:bg-red-900/20 rounded-xl border border-red-200 dark:border-red-800/40">
            <div className="flex items-center gap-1.5 mb-2 text-xs font-semibold text-red-700 dark:text-red-400 uppercase tracking-wider">
              <AlertTriangle className="w-3.5 h-3.5" />
              Este plano ignorou o que pediste
            </div>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {itinerary.coverage_gaps.map((g, i) => (
                <span
                  key={i}
                  className="text-xs font-medium px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800/50 text-red-700 dark:text-red-300"
                >
                  {g}
                </span>
              ))}
            </div>
            <button
              onClick={() =>
                runInstruction(
                  `O plano não inclui: ${itinerary.coverage_gaps.join(', ')}. ` +
                  `Refaz o plano de forma a que cada um destes sítios tenha pelo menos um dia ` +
                  `(ou, no caso de sítios concretos, apareça como item do dia da zona onde fica), ` +
                  `incluindo o transporte entre eles. Não inventes: usa só sítios que existem mesmo. ` +
                  `Mantém o número de dias.`,
                  { auto: true }
                )
              }
              disabled={modifying}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white"
            >
              {modifying ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              {modifying ? 'A pedir à IA…' : 'Pedir à IA para incluir'}
            </button>
          </div>
        )}

        {/* Rules inferred by the AI from all user instructions */}
        {Array.isArray(itinerary.rules) && itinerary.rules.length > 0 && (
          <div className="mt-3 p-3 bg-white/60 dark:bg-slate-900/30 rounded-xl border border-purple-200/40 dark:border-purple-800/30">
            <div className="flex items-center gap-1.5 mb-2 text-xs font-semibold text-purple-700 dark:text-purple-400 uppercase tracking-wider">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Regras do plano
            </div>
            <ul className="space-y-1">
              {itinerary.rules.map((r, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
                  <span className="text-purple-500 dark:text-purple-400 mt-0.5">•</span>
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Country tips */}
        {Array.isArray(itinerary.country_tips) && itinerary.country_tips.length > 0 && (() => {
          const tips = itinerary.country_tips;
          const cats = Array.from(new Set(tips.map((t) => t.category)));
          const filtered = tipCategoryFilter === 'all' ? tips : tips.filter((t) => t.category === tipCategoryFilter);
          return (
            <div className="mt-3 p-3 bg-white/60 dark:bg-slate-900/30 rounded-xl border border-purple-200/40 dark:border-purple-800/30">
              <button
                onClick={() => setShowTips((v) => !v)}
                className="flex items-center justify-between w-full mb-2"
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold text-purple-700 dark:text-purple-400 uppercase tracking-wider">
                  <Lightbulb className="w-3.5 h-3.5" />
                  Dicas do país ({tips.length})
                </span>
                <ChevronRight className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showTips ? 'rotate-90' : ''}`} />
              </button>
              {showTips && (
                <>
                  {cats.length > 1 && (
                    <div className="flex flex-wrap gap-1 mb-3">
                      <button
                        onClick={() => setTipCategoryFilter('all')}
                        className={`text-[11px] px-2 py-0.5 rounded-full font-medium transition-colors ${
                          tipCategoryFilter === 'all'
                            ? 'bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-900'
                            : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                        }`}
                      >
                        Todas ({tips.length})
                      </button>
                      {cats.map((cat) => {
                        const cfg = TIP_CONFIG[cat] || TIP_CONFIG.practical;
                        const count = tips.filter((t) => t.category === cat).length;
                        const active = tipCategoryFilter === cat;
                        return (
                          <button
                            key={cat}
                            onClick={() => setTipCategoryFilter(cat)}
                            className={`text-[11px] px-2 py-0.5 rounded-full font-medium transition-colors inline-flex items-center gap-1 ${
                              active
                                ? `${cfg.bg} ${cfg.text} ring-1 ring-current`
                                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
                            }`}
                          >
                            <cfg.icon className="w-2.5 h-2.5" />
                            {cfg.label} ({count})
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="grid sm:grid-cols-2 gap-2">
                    {filtered.map((tip, i) => {
                      const cfg = TIP_CONFIG[tip.category] || TIP_CONFIG.practical;
                      const Icon = cfg.icon;
                      return (
                        <div key={i} className={`p-3 rounded-xl border ${cfg.bg} ${cfg.border}`}>
                          <div className={`flex items-center gap-1.5 mb-1 text-[11px] font-semibold uppercase tracking-wider ${cfg.text}`}>
                            <Icon className="w-3 h-3" />
                            {cfg.label}
                          </div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">{tip.title}</p>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{tip.description}</p>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {/* Collapsible history of every instruction the user gave */}
        {history.length > 0 && (
          <div className="mt-3">
            <button
              onClick={() => setShowHistory((v) => !v)}
              className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
            >
              <History className="w-3.5 h-3.5" />
              {showHistory ? 'Esconder' : 'Ver'} histórico de pedidos ({history.length})
            </button>
            {showHistory && (
              <ol className="mt-2 space-y-1 pl-1 text-xs text-slate-500 dark:text-slate-400">
                {history.map((h, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="font-mono text-slate-400 dark:text-slate-500">{i + 1}.</span>
                    <span className="italic">"{h}"</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>

      {/* Modify input */}
      <div className="card">
        <label className="label flex items-center gap-1.5">
          <Wand2 className="w-3.5 h-3.5 text-purple-500" />
          Alterar o plano
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={modifyInput}
            onChange={(e) => setModifyInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleModify(); }}
            placeholder='Ex: "Não quero ir à ilha X" / "Quero menos praias, mais nightlife"'
            className="input flex-1"
            disabled={modifying}
          />
          <button
            onClick={handleModify}
            disabled={modifying || !modifyInput.trim()}
            className="px-4 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-xl flex items-center gap-1.5"
          >
            {modifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {modifying ? '...' : 'Aplicar'}
          </button>
        </div>
        {error && (
          <p className="text-sm text-red-500 mt-2 flex items-center gap-1">
            <AlertCircle className="w-4 h-4" />
            {error}
          </p>
        )}
      </div>

      {/* Days */}
      {(() => {
        // Detect duplicate locations across days to flag them visually.
        const locCounts = {};
        (itinerary.days || []).forEach((d) => {
          const k = (d.location || '').trim().toLowerCase();
          if (!k) return;
          locCounts[k] = (locCounts[k] || 0) + 1;
        });
        return itinerary.days?.map((day) => {
          const isEmpty = day.incomplete || !(day.items && day.items.length > 0);
          const locKey = (day.location || '').trim().toLowerCase();
          const isDuplicate = locKey && locCounts[locKey] > 1;
          const isEditingLoc = editingDayNum === day.day_number;
          return (
        <div key={day.day_number} className={`card ${isEmpty ? 'border-amber-300 dark:border-amber-700/50' : ''}`}>
          {/* Day header */}
          <div className="flex items-center gap-3 mb-4 pb-3 border-b border-slate-100 dark:border-slate-700">
            <div className={`w-12 h-12 rounded-xl flex items-center justify-center text-white ${isEmpty ? 'bg-gradient-to-br from-amber-500 to-amber-600' : 'bg-gradient-to-br from-brand-500 to-brand-600'}`}>
              <span className="text-xl font-bold">{day.day_number}</span>
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                {day.title || `Dia ${day.day_number}`}
              </h3>
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap">
                {day.date && (
                  <span>
                    {new Date(day.date).toLocaleDateString('pt-PT', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                )}
                {day.location && !isEditingLoc && (
                  <>
                    <span>•</span>
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {day.location}
                    </span>
                    <button
                      onClick={() => { setEditingDayNum(day.day_number); setEditingDayValue(day.location || ''); }}
                      disabled={modifying}
                      title="Mudar localização deste dia"
                      className="text-[11px] text-purple-600 dark:text-purple-400 hover:underline disabled:opacity-50"
                    >
                      mudar local
                    </button>
                  </>
                )}
                {isEditingLoc && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const target = editingDayValue;
                      setEditingDayNum(null);
                      setEditingDayValue('');
                      forceDayLocation(day, target);
                    }}
                    className="flex items-center gap-1 flex-1 min-w-0"
                  >
                    <MapPin className="w-3 h-3 flex-shrink-0 text-purple-500" />
                    <input
                      autoFocus
                      value={editingDayValue}
                      onChange={(e) => setEditingDayValue(e.target.value)}
                      onBlur={() => { if (!editingDayValue.trim()) { setEditingDayNum(null); } }}
                      placeholder='Ex: "Sounion", "Hydra"...'
                      className="flex-1 min-w-0 text-xs px-2 py-1 rounded-md border border-purple-300 dark:border-purple-700 bg-white dark:bg-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-purple-400"
                    />
                    <button
                      type="submit"
                      className="text-[11px] font-semibold text-white bg-purple-600 hover:bg-purple-700 px-2 py-1 rounded-md"
                    >
                      Aplicar
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditingDayNum(null); setEditingDayValue(''); }}
                      className="text-[11px] text-slate-500 hover:text-slate-700 px-1 dark:text-slate-400"
                    >
                      cancelar
                    </button>
                  </form>
                )}
                {isDuplicate && !isEditingLoc && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/30 px-1.5 py-0.5 rounded">
                    <AlertTriangle className="w-2.5 h-2.5" />
                    Localização repetida
                  </span>
                )}
              </div>
            </div>
            {day.estimated_day_cost != null && !isEmpty && (
              <div className="text-right">
                <p className="text-[10px] uppercase text-slate-400 tracking-wider">Dia</p>
                <p className="font-bold text-slate-900 dark:text-white">€{day.estimated_day_cost}</p>
              </div>
            )}
          </div>

          {/* Empty/incomplete day banner */}
          {isEmpty && (
            <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 rounded-xl flex items-start gap-3">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0" />
              <div className="flex-1">
                <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Dia por preencher</p>
                <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">A IA cortou a resposta antes de chegar a este dia. Clica para o preencher.</p>
              </div>
              <button
                onClick={() => fillEmptyDay(day)}
                disabled={modifying}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 flex items-center gap-1.5"
              >
                <Sparkles className="w-3 h-3" />
                Preencher
              </button>
            </div>
          )}

          {/* Items */}
          <div className="space-y-3">
            {day.items?.map((item, idx) => {
              const cfg = TYPE_CONFIG[item.type] || TYPE_CONFIG.tip;
              const Icon = cfg.icon;
              const isTip = item.type === 'tip';

              if (isTip) {
                return (
                  <div key={idx} className={`flex gap-3 p-3 rounded-xl ${cfg.bg}`}>
                    <Icon className={`w-4 h-4 flex-shrink-0 mt-0.5 ${cfg.text}`} />
                    <p className={`text-sm ${cfg.text}`}>{item.description}</p>
                  </div>
                );
              }

              const clickable = GEO_TYPES.has(item.type);
              return (
                <div
                  key={idx}
                  onClick={clickable ? () => setSelectedSpot({ item, day }) : undefined}
                  className={`flex gap-3 group relative ${clickable ? 'cursor-pointer rounded-xl -mx-2 px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors' : ''}`}
                >
                  {/* Image */}
                  <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden flex-shrink-0">
                    <ItemImage query={item.image_query || `${item.name} ${trip.destination}`} fallbackIcon={Icon} />
                  </div>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded uppercase tracking-wider ${cfg.bg} ${cfg.text}`}>
                            <Icon className="w-2.5 h-2.5" />
                            {cfg.label}
                          </span>
                          {item.duration && (
                            <span className="text-[10px] text-slate-400 flex items-center gap-0.5">
                              <Clock className="w-2.5 h-2.5" />
                              {item.duration}
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white leading-tight">
                          {item.name}
                        </h4>
                        {item.neighborhood && (
                          <p className="text-[11px] text-slate-400 flex items-center gap-0.5 mt-0.5">
                            <MapPin className="w-2.5 h-2.5" />
                            {item.neighborhood}
                          </p>
                        )}
                      </div>
                      {item.price != null && (
                        <div className="text-right flex-shrink-0">
                          <p className="text-sm font-bold text-slate-900 dark:text-white">
                            {item.price === 0 ? 'Grátis' : `€${item.price}`}
                          </p>
                        </div>
                      )}
                    </div>
                    {item.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                        {item.description}
                      </p>
                    )}
                    {item.price_note && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1 font-medium">
                        {item.price_note}
                      </p>
                    )}
                    {item.must_try && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1">
                        <Sparkles className="w-2.5 h-2.5" />
                        Provar: <span className="font-medium">{item.must_try}</span>
                      </p>
                    )}
                    {GEO_TYPES.has(item.type) && (
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                          [item.name, item.neighborhood, day.location || trip.destination, trip.country].filter(Boolean).join(', ')
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        <MapIcon className="w-3 h-3" />
                        Abrir no Google Maps · guardar na lista
                      </a>
                    )}
                  </div>

                  {/* Inline actions: replace / remove */}
                  <div className="absolute top-0 right-0 flex gap-1 opacity-60 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={(e) => { e.stopPropagation(); replaceItem(day, item); }}
                      disabled={modifying}
                      title="Sugerir alternativa"
                      className="p-1.5 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-500 hover:text-purple-600 dark:hover:text-purple-400 shadow-sm disabled:opacity-50 dark:text-slate-400"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); removeItem(day, item); }}
                      disabled={modifying}
                      title="Remover do plano"
                      className="p-1.5 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-500 hover:text-red-500 shadow-sm disabled:opacity-50 dark:text-slate-400"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add-more chips per day */}
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-700 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400 dark:text-slate-500 mr-1">Adicionar a este dia:</span>
            {[
              { kind: 'attraction', label: 'Atração', icon: Landmark },
              { kind: 'food', label: 'Comida', icon: Utensils },
              { kind: 'activity', label: 'Atividade', icon: Activity },
            ].map(({ kind, label, icon: KIcon }) => (
              <button
                key={kind}
                onClick={() => addMoreToDay(day, kind)}
                disabled={modifying}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-700/50 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-colors"
              >
                <Plus className="w-3 h-3" />
                <KIcon className="w-3 h-3" />
                {label}
              </button>
            ))}
          </div>
        </div>
          );
        });
      })()}

      {/* Spot detail modal */}
      {selectedSpot && (
        <SpotModal
          spot={selectedSpot.item}
          day={selectedSpot.day}
          trip={trip}
          onClose={() => setSelectedSpot(null)}
        />
      )}

      {/* Global modifying overlay banner (small) */}
      {modifying && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 bg-slate-900 text-white rounded-xl shadow-2xl flex items-center gap-3 text-sm max-w-xs">
          <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="font-medium">A regenerar plano...</p>
            <p className="text-[11px] text-slate-300 mt-0.5">Pode demorar alguns minutos.</p>
          </div>
          <button
            onClick={cancelInflight}
            className="ml-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white"
          >
            Cancelar
          </button>
        </div>
      )}
    </div>
  );
}
