import { useEffect, useRef } from 'react';
import Icon from './Icon';
import { canAccessPriceList, canAccessFinance } from '../storage';

// Admin navigation on the phone: one row of tabs at the bottom, swiped sideways.
// Desktop keeps the icon rail (AppSidebar). New request and Logout are in the header.
export default function MobileTabs({ user, showFinance, activeFilter, onFilter, unreadCount }) {
  const bar = useRef(null);
  const tabs = [
    ['all',         'home', 'الرئيسية'],
    showFinance && canAccessFinance(user) && ['finance', 'ledger', 'المالية'],
    ['updates',     'bell', 'التحديثات'],
    ['tracking',    'truck', 'متوجه للفرع'],
    ['unassigned',  'unassigned', 'غير مسندة'],
    ['scheduled',   'calendar', 'مجدولة'],
    ['in_progress', 'wrench', 'قيد التنفيذ'],
    ['completed',   'done', 'مكتملة'],
    canAccessPriceList(user) && ['pricelist', 'tags', 'الأسعار'],
  ].filter(Boolean);

  // Bring the open tab into view without moving the page itself
  useEffect(() => {
    const box = bar.current, el = box?.querySelector('[aria-current]');
    if (!el) return;
    const b = box.getBoundingClientRect(), e = el.getBoundingClientRect();
    box.scrollBy({ left: e.left + e.width / 2 - (b.left + b.width / 2), behavior: 'smooth' });
  }, [activeFilter, showFinance]);

  return (
    <nav className="tariq-tabs" ref={bar} dir="rtl" aria-label="التنقل">
      {tabs.map(([key, icon, label]) => (
        <button key={key} aria-current={activeFilter === key ? 'page' : undefined} onClick={() => onFilter(key)}>
          <span className="tt-icon" aria-hidden="true"><Icon name={icon} size={20} />{key === 'updates' && unreadCount > 0 && <b>{unreadCount}</b>}</span>
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
