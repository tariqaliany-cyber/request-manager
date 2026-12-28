import { useState, useEffect, Suspense, lazy } from 'react';
import Login from './views/Login';
import EssaView from './views/EssaView';
import MajedView from './views/MajedView';
import { signOutSession, hasOwnerSession, onSignedOut } from './storage';

// Tariq's admin bundle (sidebar, unified request page, delivery notes, etc.)
// is the largest part of the app and only ever reached by one role — load
// it on demand instead of shipping it to Essa's and Majed's bundles too.
const TariqView = lazy(() => import('./views/TariqView'));

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [expired, setExpired] = useState(false);

  // The saved name alone is not a login. Tariq's screens open only with a real
  // database session; without one every financial request is refused, which used
  // to look like missing menus and blank amounts.
  const expire = () => { sessionStorage.removeItem('maint_user'); setUser(null); setExpired(true); };

  useEffect(() => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem('maint_user')); } catch {}
    if (saved?.role !== 'tariq') { setUser(saved); setChecking(false); return; }
    hasOwnerSession().catch(() => false).then(ok => { ok ? setUser(saved) : expire(); setChecking(false); });
  }, []);

  useEffect(() => { if (user?.role === 'tariq') return onSignedOut(expire); }, [user]);

  const handleLogin = (userData) => {
    sessionStorage.setItem('maint_user', JSON.stringify(userData));
    setExpired(false);
    setUser(userData);
  };

  const handleLogout = () => {
    sessionStorage.removeItem('maint_user');
    signOutSession();
    setUser(null);
  };

  if (checking) return null;
  if (!user) return <Login onLogin={handleLogin} notice={expired ? 'Your session has ended. Please sign in again. / انتهت الجلسة، سجّل الدخول مرة أخرى' : ''} />;

  if (user.role === 'essa')  return <EssaView  user={user} onLogout={handleLogout} />;
  if (user.role === 'majed') return <MajedView user={user} onLogout={handleLogout} />;
  if (user.role === 'tariq') return (
    <Suspense fallback={<div className="empty-state"><div className="empty-icon">⏳</div><div className="empty-title">Loading...</div></div>}>
      <TariqView user={user} onLogout={handleLogout} />
    </Suspense>
  );

  return <Login onLogin={handleLogin} />;
}
