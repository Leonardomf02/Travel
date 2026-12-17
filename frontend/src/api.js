// Em dev usa o proxy do Vite (/api). Em produção (Cloudflare Pages) aponta
// para o backend via VITE_API_URL, ex: https://travel-api.duckdns.org
const API_URL = (import.meta.env.VITE_API_URL ?? '') + '/api';

class ApiClient {
  constructor() {
    this.token = localStorage.getItem('token') || sessionStorage.getItem('token');
  }

  setToken(token, { remember = true } = {}) {
    this.token = token;
    if (token) {
      if (remember) {
        localStorage.setItem('token', token);
        sessionStorage.removeItem('token');
      } else {
        sessionStorage.setItem('token', token);
        localStorage.removeItem('token');
      }
    } else {
      localStorage.removeItem('token');
      sessionStorage.removeItem('token');
    }
  }

  async request(endpoint, options = {}) {
    const { signal, ...rest } = options;
    const headers = {
      'Content-Type': 'application/json',
      ...rest.headers,
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const response = await fetch(`${API_URL}${endpoint}`, {
      ...rest,
      headers,
      signal,
    });

    // Um 401 no login é password errada, não sessão caducada.
    if (response.status === 401 && !endpoint.startsWith('/auth/login')) {
      this.setToken(null);
      window.location.href = '/login';
      throw new Error('Session expired');
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      const msg = typeof error.detail === 'string' ? error.detail : 'Algo correu mal. Tenta outra vez.';
      throw new Error(msg);
    }

    return response.json();
  }

  get(endpoint, options = {}) {
    return this.request(endpoint, options);
  }

  post(endpoint, data, options = {}) {
    return this.request(endpoint, {
      ...options,
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  put(endpoint, data, options = {}) {
    return this.request(endpoint, {
      ...options,
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  delete(endpoint, options = {}) {
    return this.request(endpoint, {
      ...options,
      method: 'DELETE',
    });
  }
}

export const api = new ApiClient();
