import Icon from './Icon';
import { AltasesMark } from './AppSidebar';

// One header for phone and desktop; home.css adjusts the spacing.
export default function AppHeader({ title, user, onLogout, onNewRequest, showBack, onBack }) {
  return (
    <header className="topbar">
      {showBack
        ? <button className="topbar-back" onClick={onBack}><Icon name="back" />الرئيسية</button>
        : <span className="topbar-mark"><AltasesMark size={24} /></span>}
      <h1>{title}</h1>
      <span className="topbar-user">{user.nameAr}</span>
      {!showBack && <button className="hbtn primary" onClick={onNewRequest}><Icon name="plus" />طلب جديد</button>}
      <button className="hbtn topbar-out" onClick={onLogout} aria-label="خروج"><Icon name="logout" /><span>خروج</span></button>
    </header>
  );
}
