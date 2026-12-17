import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Flights from './pages/Flights';
import Saved from './pages/Saved';
import Explore from './pages/Explore';
import VisitedPlaces from './pages/VisitedPlaces';
import TripPlanner from './pages/TripPlanner';
import TripDetail from './pages/TripDetail';
import Profile from './pages/Profile';

export default function App() {
  const { loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-brand-600 border-t-transparent" />
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="explore" element={<Explore />} />
        {/* Explorar deixou de ser só países — o link antigo continua a servir */}
        <Route path="countries" element={<Navigate to="/explore" replace />} />
        <Route path="flights" element={<Flights />} />
        {/* Voos e Deals passaram a ser a mesma página — links antigos continuam a servir */}
        <Route path="deals" element={<Navigate to="/flights" replace />} />
        <Route path="saved" element={<Saved />} />
        {/* Sonhos passaram a ser a aba Sítios dos Guardados */}
        <Route path="dreams" element={<Navigate to="/saved?tab=places" replace />} />
        <Route path="visited" element={<VisitedPlaces />} />
        <Route path="trips" element={<TripPlanner />} />
        <Route path="trips/:id" element={<TripDetail />} />
        <Route path="profile" element={<Profile />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
