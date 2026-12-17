import { Outlet, NavLink, useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { api } from '../api';
import {
  Plane,
  MapPin,
  Calendar,
  LayoutDashboard,
  Compass,
  Bookmark,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
} from 'lucide-react';
import { useState, useEffect } from 'react';

// Ordem: o que se usa para planear primeiro (procurar → guardar → marcar),
// e as duas de consulta no fim.
const navItems = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/flights', label: 'Voos', icon: Plane },
  { to: '/saved', label: 'Guardados', icon: Bookmark },
  { to: '/trips', label: 'Viagens', icon: Calendar },
  { to: '/explore', label: 'Explorar', icon: Compass },
  { to: '/visited', label: 'Visitados', icon: MapPin },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const { dark, toggle } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unseen, setUnseen] = useState(0);

  useEffect(() => {
    const refresh = () => api.get('/deals').then((f) => setUnseen(f.unseen || 0)).catch(() => {});
    refresh();
    // A página de Voos marca o feed como visto sem mudar de rota → avisa por evento.
    const clear = () => setUnseen(0);
    window.addEventListener('deals-seen', clear);
    return () => window.removeEventListener('deals-seen', clear);
  }, [location.pathname]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="h-[100dvh] flex bg-paper dark:bg-paper-dark overflow-hidden">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-paper-card dark:bg-paper-dark-card border-r border-ink/[0.07] dark:border-white/[0.07] flex flex-col transition-transform duration-200 lg:translate-x-0 lg:static ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Logo */}
        <div className="h-16 flex items-center gap-3 px-6 border-b border-ink/[0.07] dark:border-white/[0.07]">
          <div className="w-8 h-8 bg-brand-700 rounded-full flex items-center justify-center">
            <Plane className="w-4 h-4 text-white" />
          </div>
          <span className="font-display font-medium text-xl tracking-tight text-ink dark:text-white">Travel</span>
        </div>

        {/* Nav */}
        <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-brand-100/70 text-brand-900 font-semibold dark:bg-brand-500/15 dark:text-brand-300'
                    : 'text-ink/60 hover:bg-ink/5 hover:text-ink dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200'
                }`
              }
            >
              <item.icon className="w-5 h-5" />
              {item.label}
              {item.to === '/flights' && unseen > 0 && (
                <span className="ml-auto min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full bg-brand-700 text-white text-[11px] font-semibold">
                  {unseen}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Theme Toggle + User */}
        <div className="p-4 border-t border-slate-100 dark:border-slate-700">
          <button
            onClick={toggle}
            className="flex items-center gap-3 w-full px-3 py-2 mb-3 text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl transition-colors"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {dark ? 'Modo claro' : 'Modo escuro'}
          </button>

          <Link
            to="/profile"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-3 mb-3 px-2 py-1.5 -mx-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors"
          >
            <div className="w-9 h-9 rounded-full bg-brand-100 dark:bg-brand-500/20 flex items-center justify-center">
              <span className="font-display text-sm font-semibold text-brand-800 dark:text-brand-300">
                {user?.name?.charAt(0)?.toUpperCase()}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                {user?.name}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Ver perfil</p>
            </div>
          </Link>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 w-full px-3 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 dark:hover:text-red-400 rounded-xl transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sair
          </button>
        </div>
      </aside>

      {/* Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/20 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Main */}
      <div className="flex-1 flex flex-col min-h-0">
        {/* Top bar (mobile) */}
        <header className="h-16 flex items-center px-4 border-b border-ink/[0.07] dark:border-white/[0.07] bg-paper-card dark:bg-paper-dark-card lg:hidden">
          <button
            onClick={() => setMobileOpen(true)}
            className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex-1 flex items-center justify-center gap-2">
            <div className="w-7 h-7 bg-brand-700 rounded-full flex items-center justify-center">
              <Plane className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-display font-medium text-lg tracking-tight text-ink dark:text-white">Travel</span>
          </div>
          <button
            onClick={toggle}
            className="p-2 text-slate-600 dark:text-slate-400"
          >
            {dark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </header>

        <main className="flex-1 min-h-0 p-4 sm:p-6 lg:p-8 overflow-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
