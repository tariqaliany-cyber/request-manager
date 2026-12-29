import { useEffect, useRef, useState } from 'react';
import { isTouchDevice } from './MobilePdf';

const SHEET_W = 826;   // the A4 page plus a little margin

/* Generalizes the old DeliveryNotePreviewModal — renders a document
 * template in an in-app iframe, never window.open. It loads `src` and
 * fills it through the page's own window[fillName](data) (delivery note:
 * setDeliveryData, maintenance report: setMaintenanceReportData),
 * re-filling whenever data changes so edits show up live. onLayout gets
 * window[layoutName]() after each fill. */
export default function PDFPreview({ src, data, onLayout, onClose, onSave,
  fillName = 'setDeliveryData', layoutName = 'getDeliveryLayout' }) {
  const frameRef = useRef(null);
  const boxRef = useRef(null);
  const open = !!src;

  // Phones and tablets: shrink the whole page to the screen's width instead of cutting it off.
  const [box, setBox] = useState(null);
  useEffect(() => {
    if (!open || !isTouchDevice()) return;
    const measure = () => { const el = boxRef.current; if (el) setBox({ w: el.clientWidth, h: el.clientHeight }); };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);
  const k = box && box.w < SHEET_W ? box.w / SHEET_W : null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const fill = async () => {
    const win = frameRef.current?.contentWindow;
    if (!src || !win || typeof win[fillName] !== 'function') return;
    await win[fillName](data);
    if (onLayout && typeof win[layoutName] === 'function') onLayout(win[layoutName]());
  };

  useEffect(() => { fill(); }, [data]);

  if (!open) return null;

  return (
    <div className="dn-preview-overlay" onClick={onClose}>
      <div className="dn-preview-sheet" onClick={e => e.stopPropagation()}>
        <div className="dn-preview-bar">
          <span>Preview / معاينة</span>
          {onSave && <button type="button" className="btn btn-outline btn-sm" style={{ marginInlineStart: 'auto', marginInlineEnd: 10, width: 'auto' }} onClick={onSave}>📄 Save PDF / حفظ</button>}
          <button type="button" className="dn-icon-btn" onClick={onClose}>✕</button>
        </div>
        <div ref={boxRef} style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden', direction: 'ltr' }}>
          <iframe ref={frameRef} title="Document Preview" src={src} onLoad={fill} className="dn-preview-iframe"
            style={k ? { flex: 'none', width: SHEET_W, height: box.h / k, transform: `scale(${k})`, transformOrigin: '0 0' } : undefined} />
        </div>
      </div>
    </div>
  );
}
