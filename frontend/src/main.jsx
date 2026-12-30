import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { AuthProvider, useAuth } from './auth';
import Login from './Login';
import Files from './Files';
import Share from './Share';
import './index.css';

function App() {
  const { signedIn } = useAuth();
  if (signedIn === null) return <p className="p-8">Loading…</p>;
  return (
    <Routes>
      <Route path="/s/:token" element={<Share />} />
      <Route path="/login" element={signedIn ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/" element={signedIn ? <Files /> : <Navigate to="/login" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
createRoot(document.getElementById('root')).render(<AuthProvider><BrowserRouter><App /></BrowserRouter></AuthProvider>);
