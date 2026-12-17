import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../api';
import { useAuth } from './AuthContext';

const SavedFlightsContext = createContext(null);

const str = (v) => (v == null ? '' : String(v));

// Converte um voo (shape do /flights/search OU do DealAlert) para o formato canónico
// que o backend guarda. Assim o mesmo botão serve os Voos e os Deals.
export function normalizeFlight(raw, source) {
  const return_date = str(raw.return_date);
  return {
    source,
    origin_code: raw.origin_code || raw.origin || '',
    origin_city: str(raw.origin_city),
    destination_code: raw.destination_code || raw.destination || '',
    destination_city: str(raw.destination_city || raw.dest_city),
    destination_country: str(raw.destination_country || raw.dest_country),
    outbound_date: str(raw.outbound_date),
    return_date,
    nights: raw.nights || 0,
    outbound_airline: str(raw.outbound_airline || raw.airline),
    return_airline: str(raw.return_airline),
    outbound_departure_time: str(raw.outbound_departure_time),
    outbound_arrival_time: str(raw.outbound_arrival_time),
    return_departure_time: str(raw.return_departure_time),
    return_arrival_time: str(raw.return_arrival_time),
    price: raw.price,
    booking_url: str(raw.booking_url),
    outbound_booking_url: str(raw.outbound_booking_url),
    return_booking_url: str(raw.return_booking_url),
    mixed_airlines: !!raw.mixed_airlines,
    trip_type: raw.trip_type || (return_date ? 'roundtrip' : 'oneway'),
  };
}

// Identidade estável de um voo, para dedupe e para o toggle saber se já está guardado.
export function flightFingerprint(n) {
  return [
    n.origin_code,
    n.destination_code,
    n.outbound_date,
    n.return_date,
    n.outbound_airline,
    n.return_airline,
    Math.round(n.price || 0),
  ].join('|');
}

export function SavedFlightsProvider({ children }) {
  const { user } = useAuth();
  const [saved, setSaved] = useState([]);

  useEffect(() => {
    if (!user) {
      setSaved([]);
      return;
    }
    api.get('/saved-flights').then(setSaved).catch(() => {});
  }, [user]);

  const isSaved = useCallback((fp) => saved.some((s) => s.fingerprint === fp), [saved]);

  // Guarda ou remove (toggle). Atualiza o estado de forma otimista e reverte em erro.
  const toggleSave = useCallback(
    async (raw, source) => {
      const norm = normalizeFlight(raw, source);
      const fingerprint = flightFingerprint(norm);
      const existing = saved.find((s) => s.fingerprint === fingerprint);

      if (existing) {
        setSaved((prev) => prev.filter((s) => s.id !== existing.id));
        try {
          await api.delete(`/saved-flights/${existing.id}`);
        } catch {
          setSaved((prev) => [existing, ...prev]);
        }
        return;
      }

      try {
        const created = await api.post('/saved-flights', { ...norm, fingerprint });
        setSaved((prev) =>
          prev.some((s) => s.id === created.id) ? prev : [created, ...prev]
        );
      } catch {
        // falhou — nada muda
      }
    },
    [saved]
  );

  const removeSaved = useCallback(
    async (id) => {
      const snapshot = saved;
      setSaved((prev) => prev.filter((s) => s.id !== id));
      try {
        await api.delete(`/saved-flights/${id}`);
      } catch {
        setSaved(snapshot);
      }
    },
    [saved]
  );

  return (
    <SavedFlightsContext.Provider value={{ saved, isSaved, toggleSave, removeSaved }}>
      {children}
    </SavedFlightsContext.Provider>
  );
}

export function useSavedFlights() {
  const ctx = useContext(SavedFlightsContext);
  if (!ctx) throw new Error('useSavedFlights must be used within SavedFlightsProvider');
  return ctx;
}
