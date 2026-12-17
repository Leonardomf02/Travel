import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../api';
import { citiesLabel, countriesLabel, whenLabel } from '../lib/trips';
import { countryCode } from '../lib/countries';
import DailySuggestions from '../components/DailySuggestions';
import {
  Plane,
  MapPin,
  Calendar,
  DollarSign,
  ArrowRight,
  TrendingUp,
  Heart,
} from 'lucide-react';

export default function Dashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState({
    totalVisited: 0,
    totalTrips: 0,
    totalSpent: 0,
    countries: 0,
  });
  const [recentTrips, setRecentTrips] = useState([]);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const [visited, trips, visitedCountries] = await Promise.all([
        api.get('/visited'),
        api.get('/trips'),
        api.get('/visited/countries').catch(() => []),
      ]);

      const visitedSpent = visited.reduce((sum, p) => sum + (p.total_spent || 0), 0);
      const tripSpent = trips.reduce((sum, t) => sum + (t.total_expense || 0), 0);
      // Só países onde já se foi (as viagens planeadas ainda não contam), pelo
      // código ISO para "Czechia" e "Czech Republic" serem o mesmo.
      const countries = new Set(
        [...visited.map((p) => p.country), ...visitedCountries.map((c) => c.country)]
          .filter(Boolean)
          .map((c) => countryCode(c) || c.toLowerCase())
      );

      setStats({
        totalVisited: visited.length,
        totalTrips: trips.length,
        totalSpent: visitedSpent + tripSpent,
        countries: countries.size,
      });

      setRecentTrips(trips.slice(0, 3));
    } catch {
      // silently fail
    }
  };

  const statCards = [
    {
      label: 'Sítios visitados',
      value: stats.totalVisited,
      icon: MapPin,
      color: 'bg-emerald-50 text-emerald-600',
      iconBg: 'bg-emerald-100',
    },
    {
      label: 'Viagens planeadas',
      value: stats.totalTrips,
      icon: Calendar,
      color: 'bg-blue-50 text-blue-600',
      iconBg: 'bg-blue-100',
    },
    {
      label: 'Países visitados',
      value: stats.countries,
      icon: TrendingUp,
      color: 'bg-purple-50 text-purple-600',
      iconBg: 'bg-purple-100',
    },
    {
      label: 'Total gasto',
      value: `€${stats.totalSpent.toFixed(0)}`,
      icon: DollarSign,
      color: 'bg-amber-50 text-amber-600',
      iconBg: 'bg-amber-100',
    },
  ];

  return (
    <div className="max-w-6xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
          Olá, {user?.name?.split(' ')[0]} 👋
        </h1>
      </div>

      <DailySuggestions />

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {statCards.map((stat) => (
          <div key={stat.label} className="card">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${stat.iconBg}`}
            >
              <stat.icon className={`w-5 h-5 ${stat.color.split(' ')[1]}`} />
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white">{stat.value}</p>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{stat.label}</p>
          </div>
        ))}
      </div>

      {/* Quick Actions */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <Link
          to="/flights"
          className="card group hover:border-brand-200 dark:hover:border-brand-800 hover:shadow-md transition-all duration-200 cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-brand-50 dark:bg-brand-900/30 rounded-xl flex items-center justify-center">
              <Plane className="w-5 h-5 text-brand-600 dark:text-brand-400" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-slate-900 dark:text-white">Explorar Voos</h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">Encontra voos baratos</p>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors" />
          </div>
        </Link>

        <Link
          to="/visited"
          className="card group hover:border-emerald-200 dark:hover:border-emerald-800 hover:shadow-md transition-all duration-200 cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-50 dark:bg-emerald-900/30 rounded-xl flex items-center justify-center">
              <MapPin className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-slate-900 dark:text-white">Sítios Visitados</h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">Gere o teu histórico</p>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors" />
          </div>
        </Link>

        <Link
          to="/saved?tab=places"
          className="card group hover:border-rose-200 dark:hover:border-rose-800 hover:shadow-md transition-all duration-200 cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-rose-50 dark:bg-rose-900/30 rounded-xl flex items-center justify-center">
              <Heart className="w-5 h-5 text-rose-600 dark:text-rose-400" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-slate-900 dark:text-white">Quero Visitar</h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">Sítios que guardaste</p>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-rose-600 dark:group-hover:text-rose-400 transition-colors" />
          </div>
        </Link>

        <Link
          to="/trips"
          className="card group hover:border-blue-200 dark:hover:border-blue-800 hover:shadow-md transition-all duration-200 cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-50 dark:bg-blue-900/30 rounded-xl flex items-center justify-center">
              <Calendar className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-slate-900 dark:text-white">Planear Viagem</h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">Organiza a próxima trip</p>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" />
          </div>
        </Link>
      </div>

      {/* Recent Trips */}
      {recentTrips.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Viagens recentes</h2>
            <Link
              to="/trips"
              className="text-sm text-brand-600 dark:text-brand-400 hover:text-brand-700 font-medium"
            >
              Ver todas →
            </Link>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            {recentTrips.map((trip) => (
              <Link
                key={trip.id}
                to={`/trips/${trip.id}`}
                className="card hover:shadow-md transition-shadow"
              >
                <h3 className="font-semibold text-slate-900 dark:text-white mb-1">
                  {citiesLabel(trip)}
                </h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">{countriesLabel(trip)}</p>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500 dark:text-slate-400">{whenLabel(trip)}</span>
                  {trip.total_expense > 0 && (
                    <span className="font-medium text-slate-900 dark:text-white">
                      €{trip.total_expense.toFixed(0)}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
