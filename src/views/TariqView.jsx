import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { getRequestById, createRequest, logActivity, canAccessPriceList, canAccessFinance, compressImage } from '../storage';
import { BRANCHES, branchLabel } from '../branchData';
import AppSidebar from '../components/AppSidebar';
import AppHeader from '../components/AppHeader';
import MobileTabs from '../components/MobileTabs';
import HomeDashboard from './HomeDashboard';
import TariqRequestDetail from './TariqRequestDetail';
import { isFinanceOwner } from '../finance/store';
import { LiveTrackingPage } from '../components/LiveTracking';

// Loaded only when Tariq opens it; contains no data (prices come from the locked database).
const PriceList = lazy(() => import('./PriceList'));
const FinancialTracker = lazy(() => import('./FinancialTracker'));

/* ── Main Export ────────────────────────────────── */
export default function TariqView({ user, onLogout }) {
  const [selected, setSelected]         = useState(null);
  const [tick, setTick]                 = useState(0);
  const [filter, setFilter]             = useState('all');
  const [unreadCount, setUnreadCount]   = useState(0);
  const [newReqMode, setNewReqMode]     = useState(false);
  const refresh = () => setTick(n => n + 1);

  // Shown after the database confirms a delete.
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Financial Tracker: hidden until the database confirms this is the owner's account.
  const [financeOk, setFinanceOk] = useState(false);
  useEffect(() => {
    let alive = true;
    if (canAccessFinance(user)) isFinanceOwner().then(ok => alive && setFinanceOk(ok)).catch(() => {});
    return () => { alive = false; };
  }, [user]);

  const openNewRequest = () => { setNewReqMode(true); setSelected(null); };
  const closeNewRequest = (created) => {
    setNewReqMode(false);
    if (created) { setSelected(created); refresh(); }
  };

  const handleFilter = (f) => {
    setFilter(f);
    setSelected(null);
    setNewReqMode(false);
    window.scrollTo(0, 0);
  };

  // Topbar title based on current view
  const TITLES = {
    all: 'الرئيسية', updates: 'التحديثات', unassigned: 'غير مسندة', scheduled: 'مجدولة', in_progress: 'قيد التنفيذ',
    completed: 'مكتملة', pricelist: 'قائمة الأسعار', finance: 'المتابعة المالية', tracking: 'متوجه للفرع',
  };
  const topbarTitle = newReqMode ? 'طلب جديد'
    : selected ? <>{branchLabel(selected.branchNumber, 'ar')} <bdi className="topbar-id">{selected.id}</bdi></>
    : TITLES[filter] || 'الرئيسية';

  const showBack = !!(selected || newReqMode);
  // Only the home page is Arabic right-to-left; the other pages keep their own direction.
  const isHome = !showBack && !['tracking', 'pricelist', 'finance'].includes(filter);

  return (
    <div className="tariq-layout" dir="rtl">
      <AppSidebar
        user={user}
        showFinance={financeOk}
        onLogout={onLogout}
        activeFilter={newReqMode ? 'new' : selected ? '' : filter}
        onFilter={handleFilter}
        onNewRequest={openNewRequest}
        unreadCount={unreadCount}
      />
      {!newReqMode && (
        <MobileTabs user={user} showFinance={financeOk} activeFilter={selected ? '' : filter} onFilter={handleFilter} unreadCount={unreadCount} />
      )}

      {/* ── Main content area (beside the icon rail) ── */}
      <div className="tariq-main sidebar-collapsed">

        <AppHeader
          title={topbarTitle}
          user={user}
          onLogout={onLogout}
          onNewRequest={openNewRequest}
          showBack={showBack}
          onBack={() => { setSelected(null); setNewReqMode(false); refresh(); }}
        />

        {/* Page content */}
        <div className={`page ${filter === 'finance' && !showBack ? 'ft-page' : ''} ${isHome ? 'home' : ''}`} dir={isHome ? 'rtl' : 'ltr'}>
          {notice && (
            <div role="status" style={{ marginBottom: 14, padding: '12px 16px', background: '#F0FDF4', border: '1.5px solid #BBF7D0', borderRadius: 10, fontSize: 14, fontWeight: 700, color: '#15803D' }}>
              ✅ {notice}
            </div>
          )}
          {newReqMode ? (
            <TariqNewRequestForm onClose={closeNewRequest} />
          ) : selected ? (
            <TariqRequestDetail
              req={selected}
              user={user}
              showFinance={financeOk && canAccessFinance(user)}
              onClose={() => { setSelected(null); refresh(); }}
              onDeleted={(r) => {
                setNotice(`Request deleted / تم حذف الطلب: ${branchLabel(r.branchNumber)} · ${r.id}`);
                setSelected(null);
                refresh();
                window.scrollTo(0, 0);
              }}
            />
          ) : filter === 'tracking' ? (
            <LiveTrackingPage onOpenRequest={async (id) => { const r = await getRequestById(id); if (r) setSelected(r); }} />
          ) : filter === 'pricelist' && canAccessPriceList(user) ? (
            <Suspense fallback={<div className="empty-state"><div className="empty-icon">⏳</div><div className="empty-title">Loading...</div></div>}>
              <PriceList user={user} onLogout={onLogout} />
            </Suspense>
          ) : filter === 'finance' && financeOk && canAccessFinance(user) ? (
            <Suspense fallback={<div className="empty-state"><div className="empty-icon">⏳</div><div className="empty-title">Loading...</div></div>}>
              <FinancialTracker user={user} onOpenRequest={async (id) => { const r = await getRequestById(id); if (r) setSelected(r); }} />
            </Suspense>
          ) : (
            <HomeDashboard
              onSelect={setSelected}
              tick={tick}
              filter={filter}
              onFilter={setFilter}
              onUnreadCount={setUnreadCount}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/* ── New Request Form ───────────────────────────── */
function TariqNewRequestForm({ onClose }) {
  const [branch, setBranch]   = useState('');
  const [desc, setDesc]       = useState('');
  const [location, setLoc]    = useState('');
  const [photos, setPhotos]   = useState([]);
  const [status, setStatus]   = useState('received');
  const [assignedTo, setAssign] = useState('');
  const [submitting, setSub]  = useState(false);
  const [error, setError]     = useState('');
  const fileRef               = useRef();

  const handlePhotos = async (e) => {
    const files = Array.from(e.target.files);
    const compressed = await Promise.all(files.map(compressImage));
    setPhotos(prev => [...prev, ...compressed]);
    e.target.value = '';
  };

  const removePhoto = (i) => setPhotos(prev => prev.filter((_, idx) => idx !== i));

  const handleSubmit = async () => {
    if (!branch.trim()) { setError('رقم الفرع مطلوب / Branch number is required'); return; }
    if (!desc.trim())   { setError('وصف المشكلة مطلوب / Problem description is required'); return; }
    setSub(true);
    const created = await createRequest({
      branchNumber:       branch.trim(),
      problemDescription: desc.trim(),
      locationLink:       location.trim(),
      problemPhotos:      photos,
      status,
      assignedTo:         assignedTo || null,
      createdBy:          'tariq',
    });
    setSub(false);
    if (!created) { setError('فشل الحفظ / Save failed'); return; }
    logActivity({ requestId: created.id, action: 'request_created', actor: 'Tariq', actorRole: 'tariq' });
    onClose(created);
  };

  return (
    <div style={{ maxWidth: 640, margin: '0 auto' }}>
      <div className="card">
        <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 18, color: 'var(--gray-800)' }}>
          ➕ طلب صيانة جديد / New Maintenance Request
        </div>

        <div className="form-group">
          <label className="label">رقم هرفي / Branch Number *</label>
          <select className="select" value={branch} onChange={e => setBranch(e.target.value)}>
            <option value="">— اختر الفرع / Select Branch —</option>
            {BRANCHES.map(b => (
              <option key={b.num} value={b.num}>
                {b.label}{b.area ? ` — ${b.area}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="label">وصف المشكلة / Problem Description *</label>
          <textarea className="textarea" rows={4} placeholder="اكتب وصف المشكلة..." value={desc} onChange={e => setDesc(e.target.value)} />
        </div>

        <div className="form-group">
          <label className="label">رابط الموقع / Location Link</label>
          <input className="input" type="url" placeholder="https://maps.google.com/..." value={location} onChange={e => setLoc(e.target.value)} />
        </div>

        <div className="form-group">
          <label className="label">الحالة / Status</label>
          <select className="select" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="received">Request Received / تم استلام الطلب</option>
            <option value="scheduled">Scheduled / مجدول</option>
            <option value="in_progress">In Progress / قيد التنفيذ</option>
          </select>
        </div>

        <div className="form-group">
          <label className="label">إسناد إلى / Assign To</label>
          <select className="select" value={assignedTo} onChange={e => setAssign(e.target.value)}>
            <option value="">— غير مسند / Unassigned —</option>
            <option value="majed">Workshop Team / فريق الورشة</option>
          </select>
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label className="label">صور المشكلة / Problem Photos</label>
          <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={handlePhotos} />
          {photos.length > 0 && (
            <div className="photo-grid" style={{ marginBottom: 10 }}>
              {photos.map((src, i) => (
                <div key={i} className="photo-thumb" style={{ position: 'relative' }}>
                  <img src={src} alt="" decoding="async" />
                  <button className="photo-remove" onClick={() => removePhoto(i)}>✕</button>
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 16px', border: '1.5px dashed #CBD5E1', borderRadius: 10, background: '#F8FAFC', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#64748B', width: '100%', justifyContent: 'center' }}>
            📷 إضافة صور / Add Photos
          </button>
        </div>

        {error && (
          <div style={{ marginTop: 12, padding: '10px 14px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, color: '#DC2626', fontSize: 13 }}>
            {error}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
        <button
          className="btn btn-primary-tariq"
          style={{ flex: 1 }}
          onClick={handleSubmit}
          disabled={submitting}>
          {submitting ? '⏳ جاري الحفظ...' : '💾 حفظ الطلب / Save Request'}
        </button>
        <button className="btn btn-outline" onClick={() => onClose(null)} style={{ flex: 0 }}>
          إلغاء
        </button>
      </div>
    </div>
  );
}
