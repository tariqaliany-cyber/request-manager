import { canAccessPriceList, canAccessFinance } from '../storage';
import Icon from './Icon';

/*
 * Real, working nav only: an entry with no screen behind it would be a fake button.
 * Desktop: a narrow icon rail on the right; each item's name shows beside it on
 * hover (data-tip, styled in home.css). Phone: hidden; see MobileTabs.
 */
export default function AppSidebar({ user, showFinance, onLogout, activeFilter, onFilter, onNewRequest, unreadCount }) {
  const item = (key, icon, label, onClick = () => onFilter(key)) => (
    <button key={key} className="rail-item" data-tip={label} aria-label={label}
      aria-current={activeFilter === key ? 'page' : undefined} onClick={onClick}>
      <Icon name={icon} />
      {key === 'updates' && unreadCount > 0 && <span className="rail-badge">{unreadCount}</span>}
    </button>
  );
  return (
    <aside className="rail">
      <div className="rail-brand" data-tip="ALTASES · مدير الصيانة"><AltasesMark size={28} /></div>
      <nav aria-label="القائمة الرئيسية">
        {item('all', 'home', 'الرئيسية')}
        {item('updates', 'bell', 'التحديثات')}
        {item('tracking', 'truck', 'متوجه للفرع')}
        <hr />
        {item('unassigned', 'unassigned', 'غير مسندة')}
        {item('scheduled', 'calendar', 'مجدولة')}
        {item('in_progress', 'wrench', 'قيد التنفيذ')}
        {item('completed', 'done', 'مكتملة')}
        <hr />
        {item('new', 'plus', 'طلب جديد', onNewRequest)}
        {/* Tariq-only. Rendered for no one else (Issa/Essa, Majed, Abdullah never see it). */}
        {canAccessPriceList(user) && item('pricelist', 'tags', 'قائمة الأسعار')}
        {showFinance && canAccessFinance(user) && item('finance', 'ledger', 'المتابعة المالية')}
      </nav>
      <button className="rail-item rail-out" data-tip="خروج" aria-label="خروج" onClick={onLogout}><Icon name="logout" /></button>
    </aside>
  );
}

// ALTASES (التأسيس الاستراتيجي) logo mark, drawn inline so it stays crisp at any size.
export function AltasesMark({ size = 32, color = 'currentColor', style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill={color} style={{ display: 'block', ...style }} role="img" aria-label="ALTASES">
      <path d="M0 0H49V30L0 61Z" /><path d="M51 0H100V34Z" /><path d="M51 31L100 63V96L51 64Z" /><path d="M49 64V100H0V95Z" />
    </svg>
  );
}
