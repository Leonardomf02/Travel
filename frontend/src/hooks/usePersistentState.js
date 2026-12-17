import { useState, useEffect } from 'react';

// Como useState, mas o valor sobrevive à navegação entre páginas (persiste na
// sessão do browser). Útil para não perder filtros/resultados ao mudar de secção.
export default function usePersistentState(key, defaultValue) {
  const [value, setValue] = useState(() => {
    try {
      const saved = sessionStorage.getItem(key);
      if (saved !== null) return JSON.parse(saved);
    } catch {
      // storage indisponível ou JSON inválido — cai no default
    }
    return typeof defaultValue === 'function' ? defaultValue() : defaultValue;
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignora (ex: modo privado com quota a zero)
    }
  }, [key, value]);

  return [value, setValue];
}
