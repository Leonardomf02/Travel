import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../api';
import { useAuth } from './AuthContext';

const DreamsContext = createContext(null);

// Identidade estável de um sonho — tem de bater certo com o dedupe_key do backend.
export function dreamKey(name, region) {
  const norm = (v) =>
    (v || '')
      .trim()
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '');
  return `${norm(name)}|${norm(region)}`;
}

export function DreamsProvider({ children }) {
  const { user } = useAuth();
  const [dreams, setDreams] = useState([]);

  useEffect(() => {
    if (!user) {
      setDreams([]);
      return;
    }
    api.get('/dreams').then(setDreams).catch(() => {});
  }, [user]);

  const isDream = useCallback(
    (name, region) => dreams.some((d) => d.dedupe_key === dreamKey(name, region)),
    [dreams]
  );

  const findDream = useCallback(
    (name, region) => dreams.find((d) => d.dedupe_key === dreamKey(name, region)),
    [dreams]
  );

  const addDream = useCallback(async (place) => {
    const created = await api.post('/dreams', place);
    setDreams((prev) => (prev.some((d) => d.id === created.id) ? prev : [created, ...prev]));
    return created;
  }, []);

  const removeDream = useCallback(
    async (id) => {
      const snapshot = dreams;
      setDreams((prev) => prev.filter((d) => d.id !== id));
      try {
        await api.delete(`/dreams/${id}`);
      } catch {
        setDreams(snapshot);
      }
    },
    [dreams]
  );

  // Guarda ou remove (toggle) a partir do nome+zona do sítio.
  const toggleDream = useCallback(
    async (place) => {
      const existing = findDream(place.name, place.region);
      if (existing) {
        await removeDream(existing.id);
        return;
      }
      try {
        await addDream(place);
      } catch {
        // falhou — nada muda
      }
    },
    [findDream, removeDream, addDream]
  );

  const updateDream = useCallback(async (id, changes) => {
    const snapshot = dreams;
    setDreams((prev) => prev.map((d) => (d.id === id ? { ...d, ...changes } : d)));
    try {
      const saved = await api.put(`/dreams/${id}`, changes);
      setDreams((prev) => prev.map((d) => (d.id === id ? saved : d)));
    } catch {
      setDreams(snapshot);
    }
  }, [dreams]);

  return (
    <DreamsContext.Provider
      value={{ dreams, isDream, findDream, addDream, toggleDream, updateDream, removeDream }}
    >
      {children}
    </DreamsContext.Provider>
  );
}

export function useDreams() {
  const ctx = useContext(DreamsContext);
  if (!ctx) throw new Error('useDreams must be used within DreamsProvider');
  return ctx;
}
