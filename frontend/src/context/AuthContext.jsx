import { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('token') || sessionStorage.getItem('token');
    if (token) {
      const remember = !!localStorage.getItem('token');
      api.setToken(token, { remember });
      api
        .get('/auth/me')
        .then(setUser)
        .catch(() => {
          api.setToken(null);
        })
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  const login = async (email, password, remember = true) => {
    const data = await api.post('/auth/login', { email, password });
    api.setToken(data.access_token, { remember });
    const me = await api.get('/auth/me');
    setUser(me);
  };

  const register = async (name, email, password, remember = true) => {
    const data = await api.post('/auth/register', { name, email, password });
    api.setToken(data.access_token, { remember });
    const me = await api.get('/auth/me');
    setUser(me);
  };

  const logout = () => {
    api.setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
