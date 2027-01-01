import { useState, useEffect, lazy, Suspense } from 'react';
import { getRequestListItems, getRecentNotifications, getLastRead, setLastRead, ACTION_LABELS_MAP, STATUS, PRIORITY, PAYMENT_STATUS } from '../storage';
import { getBranchInfo, branchLabel } from '../branchData';
import { AREA_AR } from '../branchDataAr';
import Icon from '../components/Icon';
import { loadRequestMoney } from '../finance/store';
import { OnTheWayCard, useActiveTrips } from '../components/LiveTracking';

// Region map (boundaries + branch areas) in its own chunk; it fades in once loaded.
const RegionMap = lazy(() => import('../components/RegionMap'));

const PAGE_SIZE = 20;
const FILTERS = [['all', 'الكل'], ['unassigned', 'غير مسندة'], ['scheduled', 'مجدولة'], ['in_progress', 'قيد التنفيذ'], ['completed', 'مكتملة']];
const LIST_TITLE = { all: 'كل الطلبات', unassigned: 'الطلبات غير المسندة', scheduled: 'الطلبات المجدولة', in_progress: 'طلبات قيد التنفيذ', completed: 'الطلبات المكتملة' };

/* ── Formatting ─────────────────────────────────── */
const DAY = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'long' });
const DAY_YEAR = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const day = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return (d.getFullYear() === new Date().getFullYear() ? DAY : DAY_YEAR).format(d);
};
// Arabic counting: 1 and 2 have their own words, 3–10 take the plural, 11+ the singular.
const count = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : `${n} ${n >= 3 && n <= 10 ? few : many}`);
const ago = (iso) => {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 6e4));
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${count(m, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
  const h = Math.floor(m / 60);
  if (h < 24) return `قبل ${count(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`;
  return day(iso);
};
const money = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Days past the due date for a request that is still open (0 = not late).
const lateDays = (r) => {
  if (r.status === 'completed' || !r.dueDate) return 0;
  const today = new Date().toISOString().substring(0, 10);
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(String(r.dueDate).substring(0, 10))) / 864e5));
};
const area = (r) => { const a = getBranchInfo(r.branchNumber)?.area; return a ? (AREA_AR[a] || a) : 'موقع غير محدد'; };

// The activity log stores status changes in English ("Scheduled → In Progress").
const STATUS_AR = Object.fromEntries(Object.values(STATUS).map(s => [s.en, s.ar]));
const detailAr = (detail) => {
  const [from, to, rest] = String(detail).split(' → ');
  return rest === undefined && STATUS_AR[from] && STATUS_AR[to] ? `من ${STATUS_AR[from]} إلى ${STATUS_AR[to]}` : detail;
};

/* ── Small parts ────────────────────────────────── */
const Branch = ({ num }) => <span className="btag">{branchLabel(num, 'ar') || '—'}</span>;
const Status = ({ status }) => <span className={`hstat ${status}`}><i />{STATUS[status]?.ar || status}</span>;
const Late = ({ req }) => {
  const d = lateDays(req);
  return d > 0 && <span className="late"> · متأخر {count(d, 'يوم', 'يومين', 'أيام', 'يوم')}</span>;
};
const Progress = ({ req }) => {
  const v = Math.min(100, Math.max(0, Number(req.progressPercentage) || 0));
  if (!v) return <span className="mut">{req.status === 'completed' ? '—' : 'لم يبدأ'}</span>;
  return <span className="hprog">{v < 100 && <i style={{ '--v': `${v}%` }} />}<bdi dir="ltr">{v}%</bdi></span>;
};

/* ── Home page ──────────────────────────────────── */
export default function HomeDashboard({ onSelect, tick, filter, onFilter, onUnreadCount }) {
  // «متوجه للفرع»: technicians who accepted a job and haven't arrived yet (live).
  const { trips } = useActiveTrips();
  const [all, setAll]         = useState([]);
  const [notifs, setNotifs]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch]           = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [paymentFilter, setPaymentFilter]   = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setLoading(true);
    Promise.all([getRequestListItems(), getRecentNotifications(),
      loadRequestMoney().catch(e => { console.error('loadRequestMoney:', e); return new Map(); }),
    ]).then(([reqs, nfs, amounts]) => {
      // Invoice figures come from the owner-only Financial Tracker, not from the request itself.
      setAll(reqs.map(r => { const m = amounts.get(r.id); return { ...r, invoiceAmount: m?.amount ?? null, paymentStatus: m?.paymentStatus || 'unpaid' }; }));
      setNotifs(nfs);
      setLoading(false);
    });
  }, [tick]);

  // Debounce search input so filtering a large list doesn't re-run on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim().toLowerCase()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => { setPage(1); }, [filter, search, priorityFilter, paymentFilter]);

  const lastRead = getLastRead();
  const unreadCount = notifs.filter(n => !lastRead || n.created_at > lastRead).length;
  useEffect(() => { onUnreadCount(unreadCount); }, [unreadCount]);

  const openNotifications = () => { setLastRead(); onFilter('updates'); };

  if (loading) return <p className="home-empty">جاري التحميل…</p>;

  const reqMap = Object.fromEntries(all.map(r => [r.id, r]));
  if (filter === 'updates') return <Updates notifs={notifs} lastRead={lastRead} reqMap={reqMap} onSelect={onSelect} />;

  const counts = {
    all:         all.length,
    unassigned:  all.filter(r => !r.assignedTo && r.status !== 'completed').length,
    in_progress: all.filter(r => r.status === 'in_progress').length,
    scheduled:   all.filter(r => r.status === 'scheduled').length,
    completed:   all.filter(r => r.status === 'completed').length,
    overdue:     all.filter(r => lateDays(r) > 0).length,
    unpaid:      all.filter(r => r.invoiceAmount != null && (r.paymentStatus || 'unpaid') !== 'paid').length,
  };
  // [count, label, where it shows]: unassigned/overdue are already on the map
  // card on desktop, and scheduled is in the filters on the phone.
  const kpis = [
    [counts.all, 'الإجمالي'], [counts.unassigned, 'غير مسندة', 'only-m'], [counts.in_progress, 'قيد التنفيذ'],
    [counts.scheduled, 'مجدولة', 'only-d'], [counts.completed, 'مكتملة'], [counts.overdue, 'متأخرة', 'only-m', counts.overdue > 0],
    [counts.unpaid, 'غير مدفوعة'],
  ];

  const filtered = all.filter(r => {
    if (filter === 'unassigned') { if (r.assignedTo || r.status === 'completed') return false; }
    else if (filter !== 'all' && r.status !== filter) return false;
    if (search) {
      const haystack = `${r.id} ${r.branchNumber} ${branchLabel(r.branchNumber)} ${branchLabel(r.branchNumber, 'ar')} ${r.problemDescription || ''}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    if (priorityFilter && (r.priority || 'normal') !== priorityFilter) return false;
    if (paymentFilter && (r.paymentStatus || 'unpaid') !== paymentFilter) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageSafe = Math.min(page, totalPages);
  const paged = filtered.slice((pageSafe - 1) * PAGE_SIZE, pageSafe * PAGE_SIZE);

  // Active = in progress, or not given to anyone yet.
  const active = all.filter(r => r.status === 'in_progress' || (!r.assignedTo && r.status !== 'completed')).slice(0, 5);

  return (
    <div className="home-body">
      <section className="home-map">
        <Suspense fallback={null}>
          <RegionMap hero sideTop={<OnTheWayCard trips={trips} onOpen={() => onFilter('tracking')} />} requests={all} onSelect={onSelect} />
        </Suspense>
      </section>

      <section className="hcard kpis">
        {kpis.map(([n, label, where = '', late]) => <div key={label} className={where}><b className={late ? 'late' : undefined}>{n}</b>{label}</div>)}
      </section>

      <button className="hcard updates-link only-m" onClick={openNotifications}>
        <Icon name="bell" /><span>التحديثات</span><span className="mut">{unreadCount > 0 ? `${unreadCount} جديدة` : 'لا جديد'}</span>
      </button>

      <section className="panels only-d">
        <div className="hcard">
          <div className="hrow"><h2>الأعطال النشطة</h2></div>
          {active.length === 0 && <p className="mut">لا توجد أعطال نشطة</p>}
          {active.map(r => (
            <button key={r.id} className="hitem" onClick={() => onSelect(r)}>
              <span><Branch num={r.branchNumber} /></span>
              <span className="hitem-main"><bdi className="cut">{r.problemDescription || '—'}</bdi><small>{area(r)}<Late req={r} /></small></span>
              <Status status={r.status} />
            </button>
          ))}
        </div>
        <div className="hcard">
          <div className="hrow">
            <h2>تحديثات الورشة {unreadCount > 0 && <span className="mut">{unreadCount} جديدة</span>}</h2>
            <button className="hlink" onClick={openNotifications}>عرض الكل<Icon name="next" /></button>
          </div>
          {notifs.length === 0 && <p className="mut">لا توجد تحديثات</p>}
          {notifs.slice(0, 4).map((n, i) => (
            <div key={n.id || i} className="hitem">
              <span><Branch num={reqMap[n.request_id]?.branchNumber} /></span>
              <span className="hitem-main">
                <span className="cut">{ACTION_LABELS_MAP[n.action]?.ar || n.action}</span>
                {n.detail && <small className="cut"><bdi>{detailAr(n.detail)}</bdi></small>}
              </span>
              <small className={`nowrap${!lastRead || n.created_at > lastRead ? ' new' : ''}`}>{ago(n.created_at)}</small>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="hfilters">
          <label className="hsearch"><Icon name="search" />
            <input type="search" placeholder="ابحث برقم الطلب أو الفرع أو الوصف" aria-label="بحث"
              value={searchInput} onChange={e => setSearchInput(e.target.value)} />
          </label>
          <Pick label="الأولوية" all="كل الأولويات" options={PRIORITY} value={priorityFilter} onChange={setPriorityFilter} />
          <Pick label="حالة الدفع" all="كل حالات الدفع" options={PAYMENT_STATUS} value={paymentFilter} onChange={setPaymentFilter} />
        </div>

        <div className="hrow list-head">
          <h2>{LIST_TITLE[filter]} <span className="mut">{filtered.length}</span></h2>
          <div className="seg">
            {FILTERS.map(([key, label]) => (
              <button key={key} aria-pressed={filter === key} onClick={() => onFilter(key)}>{label}<em>{counts[key]}</em></button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? <p className="hcard home-empty">لا توجد طلبات مطابقة</p> : (
          <>
            <div className="hcard table-wrap only-d">
              <table className="htable">
                <thead><tr>{['الفرع', 'المشكلة', 'المدينة', 'الحالة', 'التقدم', 'الأولوية', 'الإسناد', 'الفاتورة', 'التاريخ', 'رقم الطلب'].map(h => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {paged.map(r => (
                    <tr key={r.id} onClick={() => onSelect(r)}>
                      <td><Branch num={r.branchNumber} /></td>
                      <td className="t-main"><button className="cut" title={r.problemDescription} onClick={e => { e.stopPropagation(); onSelect(r); }}><bdi>{r.problemDescription || '—'}</bdi></button></td>
                      <td>{area(r)}</td>
                      <td><Status status={r.status} /><Late req={r} /></td>
                      <td><Progress req={r} /></td>
                      <td className={['high', 'urgent'].includes(r.priority) ? 'strong' : undefined}>{PRIORITY[r.priority || 'normal']?.ar}</td>
                      <td>{r.assignedTo ? 'الورشة' : r.status === 'completed' ? '—' : <span className="unassigned">غير مسند</span>}</td>
                      <td>{r.invoiceAmount != null ? <><bdi>{money(r.invoiceAmount)}</bdi> ر.س</> : '—'}</td>
                      <td>{day(r.createdAt)}</td>
                      <td className="t-id"><bdi>{r.id}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="hcards only-m">
              {paged.map(r => (
                <button key={r.id} className="hcard req" onClick={() => onSelect(r)}>
                  <span className="hrow"><Branch num={r.branchNumber} /><Status status={r.status} /></span>
                  <bdi className="req-text">{r.problemDescription || '—'}</bdi>
                  <span className="hrow mut">
                    <span>{area(r)}<Late req={r} /></span>
                    <span>{r.assignedTo ? <Progress req={r} /> : r.status !== 'completed' && <span className="unassigned">غير مسند</span>}</span>
                  </span>
                  <span className="hrow mut req-foot">
                    <span>{day(r.createdAt)}{['high', 'urgent'].includes(r.priority) && <span className="strong"> · أولوية {PRIORITY[r.priority].ar}</span>}</span>
                    <span>{r.invoiceAmount != null ? <><bdi>{money(r.invoiceAmount)}</bdi> ر.س</> : 'بدون فاتورة'}</span>
                  </span>
                  <bdi className="req-id">{r.id}</bdi>
                </button>
              ))}
            </div>
          </>
        )}

        {totalPages > 1 && (
          <div className="hpages">
            <button className="hbtn" disabled={pageSafe <= 1} onClick={() => setPage(pageSafe - 1)}>السابق</button>
            <span className="mut">صفحة {pageSafe} من {totalPages}</span>
            <button className="hbtn" disabled={pageSafe >= totalPages} onClick={() => setPage(pageSafe + 1)}>التالي</button>
          </div>
        )}
      </section>
    </div>
  );
}

function Pick({ label, all, options, value, onChange }) {
  return (
    <span className="hpick">
      <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
        <option value="">{all}</option>
        {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v.ar}</option>)}
      </select>
      <Icon name="down" />
    </span>
  );
}

/* ── Updates from the workshop ──────────────────── */
function Updates({ notifs, lastRead, reqMap, onSelect }) {
  if (notifs.length === 0) return <p className="home-empty">لا توجد تحديثات من الورشة حتى الآن</p>;
  return (
    <div className="hcard updates">
      {notifs.map((n, i) => {
        const req = reqMap[n.request_id];
        return (
          <div key={n.id || i} className="update">
            <div className="hrow">
              <span className="update-head"><Branch num={req?.branchNumber} /><b>{ACTION_LABELS_MAP[n.action]?.ar || n.action}</b>{n.actor && <bdi className="mut">{n.actor}</bdi>}</span>
              <small className={`nowrap mut${!lastRead || n.created_at > lastRead ? ' new' : ''}`}>{ago(n.created_at)}</small>
            </div>
            {n.detail && <p><bdi>{detailAr(n.detail)}</bdi></p>}
            {req?.problemDescription && <p className="mut"><bdi>{req.problemDescription}</bdi></p>}
            <div className="hrow">
              <span className="mut"><bdi>{n.request_id}</bdi>{req?.invoiceAmount != null && <> · <bdi>{money(req.invoiceAmount)}</bdi> ر.س</>}</span>
              {req && <button className="hlink" onClick={() => onSelect(req)}>فتح الطلب<Icon name="next" /></button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
