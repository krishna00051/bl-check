import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import Layout from './components/Layout';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import ResetPassword from './pages/ResetPassword';
import Dashboard from './pages/Dashboard';
import NewShipment from './pages/NewShipment';
import ShipmentSetup from './pages/ShipmentSetup';
import Report from './pages/Report';
import QueryApprove from './pages/QueryApprove';
import FieldMap from './pages/FieldMap';
import Masters from './pages/Masters';

export default function App() {
  const { session, profile, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!session) {
    return (
      <Routes>
        <Route path="/reset" element={<ResetPassword />} />
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  if (!profile?.active) {
    return <div className="p-10 text-center text-sm text-muted">Your account is not active. Please contact IT.</div>;
  }
  return (
    <Routes>
      <Route path="/reset" element={<ResetPassword />} />
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="new" element={<NewShipment />} />
        <Route path="shipments/:id" element={<Report />} />
        <Route path="shipments/:id/setup" element={<ShipmentSetup />} />
        <Route path="shipments/:id/approve" element={<QueryApprove />} />
        <Route path="admin/field-map" element={<FieldMap />} />
        <Route path="admin/masters" element={<Masters />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
