import { useEffect, useState } from 'react';
import { branchLabel } from '../branchData';
import { canSelect, isPending, sar, money, soaTotal } from './calc';
import { soaPages, PAGE_W, PAGE_H } from './soaLayout';

// Live statement: the same drawing list the PDF uses, shown as SVG.
export default function Statement({ rows, sel, toggle, lines, onPending, onClear, onPdf }) {
  const [logo, setLogo] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { import('./soaAssets.js').then(a => setLogo(a.SOA_LOGO)); }, []);
  const open = rows.filter(canSelect);
  const notDone = open.filter(r => sel.has(r.invoice.id) && !isPending(r));
  return (
    <div className="ft-soa">
      <div className="ft-soa-side">
        <div className="ft-soa-h">
          <button className="ft-btn" onClick={onPending}>Select all pending</button>
          <button className="ft-btn" onClick={onClear}>Clear</button>
        </div>
        <div className="ft-soa-list">
          {open.map(r => (
            <label key={r.key}>
              <input type="checkbox" checked={sel.has(r.invoice.id)} onChange={() => toggle(r.invoice.id)} />
              <span><b className={r.invoice.red_flag ? 'ft-redno' : ''}>{r.invoice.invoice_no}</b> {r.soaBranches.map(b => branchLabel(b)).join(', ')}{r.status === 'partially_paid' && <small>part paid</small>}{!r.complete && <small>job not complete</small>}</span>
              <span>{money(r.outstanding)}</span>
            </label>
          ))}
          {!open.length && <p>No open invoices.</p>}
        </div>
        {notDone.length > 0 && <p className="ft-warn">The statement says every listed job is complete, but invoice {notDone.map(r => r.invoice.invoice_no).join(', ')} is not marked complete.</p>}
        <div className="ft-soa-total"><span>{lines.length} invoices</span><b>{sar(soaTotal(lines))}</b></div>
        <button className="ft-btn ft-primary ft-wide" disabled={!lines.length || busy} onClick={async () => { setBusy(true); await onPdf(); setBusy(false); }}>{busy ? 'Preparing…' : 'Generate SOA PDF'}</button>
        <p className="ft-hint">Ticking an invoice only puts it on the statement. It never changes its payment status.</p>
      </div>
      <div className="ft-soa-pages">
        {soaPages(lines).map((page, i) => (
          <svg key={i} viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} role="img" aria-label={`Statement preview, page ${i + 1}`} fontFamily="Arial, 'Liberation Sans', Helvetica, sans-serif" direction="ltr">
            <rect width={PAGE_W} height={PAGE_H} fill="#fff" />
            {page.map((e, k) => e.t === 'rect' ? <rect key={k} x={e.x} y={e.y} width={e.w} height={e.h} fill={e.color} />
              : e.t === 'logo' ? (logo && <image key={k} href={logo} x={e.x} y={e.y} width={e.w} height={e.h} preserveAspectRatio="none" />)
              : <text key={k} x={e.x} y={e.y} fontSize={e.size} fontWeight={e.bold ? 700 : 400} fill={e.color} textAnchor={{ left: 'start', center: 'middle', right: 'end' }[e.align]}
                  {...(e.max && e.text.length > 20 ? { textLength: e.max, lengthAdjust: 'spacingAndGlyphs' } : {})}>{e.text}</text>)}
          </svg>
        ))}
      </div>
    </div>
  );
}
