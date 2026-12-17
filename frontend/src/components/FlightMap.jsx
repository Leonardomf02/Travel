import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import { ExternalLink, MapPin } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import FlightLeg from './FlightLeg';
import { cityPt } from '../lib/destinations';
import { countryNamePt } from '../lib/countries';

// Esri Canvas (cinzento claro/escuro): grátis e sem chave. Os mapas da CARTO
// passaram a devolver mosaicos com "API key required".
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const TILES = {
  light: `${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
  dark: `${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
};
const ATTRIBUTION = 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors';
const MAX_ZOOM = 16;

const chipIcon = (price, highlight) =>
  L.divIcon({
    className: '',
    iconSize: null,
    html: `<div class="price-chip ${
      highlight
        ? 'bg-brand-700 border-brand-800 text-white'
        : 'bg-paper-card dark:bg-paper-dark-card border-ink/20 dark:border-white/25 text-ink dark:text-white'
    } border shadow-md rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap">€${Math.round(price)}</div>`,
  });

function FitBounds({ points }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 0) {
      map.fitBounds(L.latLngBounds(points).pad(0.15), { maxZoom: 7 });
    }
  }, [map, points]);
  return null;
}

// Mapa de resultados: um chip de preço por destino (o mais barato), popup com
// detalhes + reserva. O tercil mais barato aparece destacado a verde.
export default function FlightMap({ results, airports, tripType }) {
  const { dark } = useTheme();

  const markers = useMemo(() => {
    const coords = new Map(
      airports
        .filter((a) => a.lat != null && a.lng != null)
        .map((a) => [a.code, [a.lat, a.lng]])
    );
    const byDest = new Map();
    for (const r of results) {
      const cur = byDest.get(r.destination_code);
      if (!cur || r.price < cur.price) byDest.set(r.destination_code, r);
    }
    return [...byDest.values()]
      .map((flight) => ({ flight, pos: coords.get(flight.destination_code) }))
      .filter((m) => m.pos)
      .sort((a, b) => a.flight.price - b.flight.price);
  }, [results, airports]);

  const points = useMemo(() => markers.map((m) => m.pos), [markers]);
  const nHighlight = Math.ceil(markers.length / 3);

  return (
    <div className="h-[62vh] min-h-[420px] w-full relative z-0 rounded-2xl overflow-hidden border border-ink/10 dark:border-white/10 shadow-soft">
      <MapContainer center={[48, 10]} zoom={4} maxZoom={MAX_ZOOM} scrollWheelZoom className="h-full w-full">
        <TileLayer key={dark ? 'dark' : 'light'} url={dark ? TILES.dark : TILES.light} attribution={ATTRIBUTION} maxZoom={MAX_ZOOM} />
        <FitBounds points={points} />
        {markers.map(({ flight, pos }, idx) => (
          <Marker
            key={flight.destination_code}
            position={pos}
            icon={chipIcon(flight.price, idx < nHighlight)}
            zIndexOffset={(markers.length - idx) * 10}
          >
            <Popup minWidth={330} maxWidth={360} autoPanPadding={[40, 40]}>
              <div className="p-4 pt-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-display text-lg font-medium text-ink dark:text-white truncate">
                      {cityPt(flight.destination_city, flight.destination_country)}
                    </h3>
                    <div className="flex items-center gap-1.5 text-xs text-ink/45 dark:text-slate-400 mt-0.5 flex-wrap">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>{countryNamePt(flight.destination_country)}</span>
                      <span className="opacity-50">·</span>
                      <span className="font-medium text-ink/70 dark:text-slate-200">
                        {flight.destination_code}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xl font-semibold tabular-nums text-brand-700 dark:text-brand-300 leading-none">
                      €{flight.price.toFixed(0)}
                    </div>
                    <div className="text-[10px] text-ink/40 dark:text-slate-500 mt-1">
                      {tripType === 'roundtrip'
                        ? flight.nights > 0
                          ? `ida e volta · ${flight.nights} noite${flight.nights > 1 ? 's' : ''}`
                          : 'ida e volta'
                        : 'só ida'}
                    </div>
                  </div>
                </div>

                <div className="space-y-2 border-t border-ink/[0.07] dark:border-white/[0.07] mt-2.5 pt-2.5">
                  <FlightLeg
                    label="Ida"
                    labelColor="bg-brand-100/80 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300"
                    originCode={flight.origin_code}
                    destCode={flight.destination_code}
                    date={flight.outbound_date}
                    depTime={flight.outbound_departure_time}
                    arrTime={flight.outbound_arrival_time}
                    airline={flight.outbound_airline}
                  />
                  {tripType === 'roundtrip' && flight.return_date && (
                    <FlightLeg
                      label="Volta"
                      labelColor="bg-ink/[0.06] text-ink/70 dark:bg-white/10 dark:text-slate-300"
                      originCode={flight.destination_code}
                      destCode={flight.origin_code}
                      date={flight.return_date}
                      depTime={flight.return_departure_time}
                      arrTime={flight.return_arrival_time}
                      airline={flight.return_airline}
                    />
                  )}
                </div>

                <div className="flex items-center justify-end gap-1.5 mt-3">
                  {flight.mixed_airlines ? (
                    <>
                      <a
                        href={flight.outbound_booking_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-book inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full transition-colors bg-brand-700 hover:bg-brand-800 whitespace-nowrap"
                      >
                        Reservar ida
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <a
                        href={flight.return_booking_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-book inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full transition-colors bg-brand-500 hover:bg-brand-600 whitespace-nowrap"
                      >
                        Reservar volta
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  ) : (
                    flight.booking_url && (
                      <a
                        href={flight.booking_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-book inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-full transition-colors bg-brand-700 hover:bg-brand-800"
                      >
                        Reservar
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )
                  )}
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
