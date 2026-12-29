import { useState, useEffect } from 'react';

// iPhone, iPad and Android only. An iPad says it is a Mac, but a Mac has no touch screen.
export const isTouchDevice = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const fileName = (base) => `${String(base || 'Document').replace(/[^A-Za-z0-9 ._()-]+/g, '-')}.pdf`;

/* Phones and tablets have no "Save as PDF" print window, so this makes the PDF
 * file itself, then offers the device's own share sheet (Save to Files,
 * WhatsApp, Mail, Print). Sharing needs a fresh tap, hence the button. */
export default function MobilePdf({ src, fillName, data, title, onClose }) {
  const [made, setMade] = useState(null);      // { file, url }
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true, url = '';
    setMade(null); setError('');
    import('../renderPdfFile')
      .then(m => m.renderTemplatePdf({ src, fillName, data, mobile: true, maxBytes: 20 * 1024 * 1024 }))
      .then(blob => {
        if (!alive) return;
        const file = new File([blob], fileName(data.fileName), { type: 'application/pdf' });
        url = URL.createObjectURL(file);
        setMade({ file, url });
      })
      .catch(e => { console.error('MobilePdf:', e); if (alive) setError(e?.message || 'Unknown error'); });
    return () => { alive = false; if (url) setTimeout(() => URL.revokeObjectURL(url), 60000); };
  }, [src, fillName, data, attempt]);

  const canShare = !!made && !!navigator.canShare?.({ files: [made.file] });
  const share = async () => {
    try { await navigator.share({ files: [made.file] }); }
    catch (e) { if (e.name !== 'AbortError') setError('Sharing did not work. Use Download instead. / لم تنجح المشاركة، استخدم زر التنزيل.'); }
  };

  return (
    <div className="dn-preview-overlay" onClick={onClose}>
      <div className="mpdf" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="mpdf-title">{title}</div>
        {!made && !error && <p role="status">⏳ Preparing the PDF… / جاري تجهيز الملف…</p>}
        {error && <p role="alert" className="mpdf-error">❌ {error}</p>}
        {made && <>
          <p className="mpdf-name">{made.file.name}<br />{Math.max(1, Math.round(made.file.size / 1024))} KB</p>
          {canShare && <button type="button" className="btn btn-primary-tariq" onClick={share}>📤 Save or share / حفظ أو مشاركة</button>}
          <a className={`btn ${canShare ? 'btn-outline' : 'btn-primary-tariq'}`} href={made.url} download={made.file.name}>⬇️ Download / تنزيل</a>
        </>}
        {!made && error && <button type="button" className="btn btn-primary-tariq" onClick={() => setAttempt(n => n + 1)}>Try again / حاول مرة أخرى</button>}
        <button type="button" className="btn btn-outline" onClick={onClose}>Close / إغلاق</button>
      </div>
    </div>
  );
}
