import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import FlightExplorer from './pages/FlightExplorer';
import Deals from './pages/Deals';
import Countries from './pages/Countries';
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
        <Route path="countries" element={<Countries />} />
        <Route path="flights" element={<FlightExplorer />} />
        <Route path="deals" element={<Deals />} />
        <Route path="visited" element={<VisitedPlaces />} />
        <Route path="trips" element={<TripPlanner />} />
        <Route path="trips/:id" element={<TripDetail />} />
        <Route path="profile" element={<Profile />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
