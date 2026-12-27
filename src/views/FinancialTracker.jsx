import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { canAccessFinance } from '../storage';
import { BRANCHES, branchLabel } from '../branchData';
import { supabaseStore } from '../finance/store';
import { buildRows, totals, FIN_STATUS, money, sar, known, parseMoney, isPending, canSelect, soaLines, soaTotal } from '../finance/calc';
import InvoiceEditor from '../finance/InvoiceEditor';
import ImportDialog from '../finance/ImportDialog';
import AddRequests from '../finance/AddRequests';
import Statement from '../finance/Statement';
import '../finance/finance.css';

export const download = (blob, name) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const statusName = (k) => FIN_STATUS[k].en;

const COLUMNS = [
  { k: 'branch',      label: 'Branch',         sort: r => r.branches[0]?.padStart(8, '0') },
  { k: 'requestDate', label: 'Request date',   sort: r => r.requestDate },
  { k: 'vendor',      label: 'Vendor',         sort: r => r.vendors[0]?.toLowerCase() },
  { k: 'report',      label: 'Service report', sort: r => r.reports[0] },
  { k: 'invoiceNo',   label: 'Invoice #',      sort: r => r.invoice?.invoice_no.padStart(10, '0') },
  { k: 'cost',        label: 'Vendor cost',    num: true, sort: r => r.cost },
  { k: 'amount',      label: 'Invoice amount', num: true, sort: r => r.amount },
  { k: 'pr',          label: 'PR number',      sort: r => r.invoice?.pr_number },
  { k: 'po',          label: 'PO number',      sort: r => r.invoice?.po_number },
  { k: 'status',      label: 'Payment status', sort: r => Object.keys(FIN_STATUS).indexOf(r.status) },
  { k: 'received',    label: 'Received',       num: true, sort: r => r.invoice ? r.received : null },
  { k: 'outstanding', label: 'Outstanding',    num: true, sort: r => r.outstanding },
  { k: 'profit',      label: 'Gross profit',   num: true, sort: r => r.profit },
  { k: 'completion',  label: 'Completed',      sort: r => r.completionDate },
  { k: 'due',         label: 'Due date',       sort: r => r.dueDate },
];

export default function FinancialTracker({ user, store = supabaseStore }) {
  // Defence in depth: the parent already gates this, and the database refuses anyone else.
  if (!canAccessFinance(user)) return null;
  return <Tracker store={store} />;
}

function Tracker({ store }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [tab, setTab] = useState('invoices');
  const [open, setOpen] = useState(null);           // row key shown in the editor
  const [dialog, setDialog] = useState(null);       // 'import' | 'requests' | {link}
  const [selected, setSelected] = useState(null);   // invoice ids on the statement; never saved, never touches status
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [redOnly, setRedOnly] = useState(false);
  const [sort, setSort] = useState({ k: null, dir: 1 });
  const timer = useRef();

  const say = useCallback((text, bad) => { clearTimeout(timer.current); setToast({ text, bad }); timer.current = setTimeout(() => setToast(null), bad ? 6000 : 2200); }, []);
  const load = useCallback(async () => {
    try { setError(''); const d = await store.load(); setData(d); return d; }
    catch (e) { setError(e.message); return null; }
  }, [store]);

  const rows = useMemo(() => data ? buildRows(data) : [], [data]);
  const pendingIds = useMemo(() => new Set(rows.filter(isPending).map(r => r.invoice.id)), [rows]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (data && selected === null) setSelected(pendingIds); }, [data, selected, pendingIds]);
  const sel = selected || pendingIds;

  // ── Saving ──
  const put = (kind, row) => setData(d => {
    const key = kind + 's', list = d[key], i = list.findIndex(x => x.id === row.id);
    return { ...d, [key]: i < 0 ? [...list, row] : list.map(x => x.id === row.id ? row : x) };
  });
  const run = async (fn, ok = 'Saved') => { try { const r = await fn(); if (ok) say(ok); return r ?? true; } catch (e) { say(e.message, true); return false; } };
  const update = (kind, id, patch) => run(async () => { const r = await store.update(kind, id, patch); put(kind, r); return r; });
  const insert = (kind, row) => run(async () => { const r = await store.insert(kind, row); put(kind, r); return r; });
  const remove = (kind, id) => run(async () => {
    await store.remove(kind, id);
    setData(d => ({ ...d, [kind + 's']: d[kind + 's'].filter(x => x.id !== id), ...(kind === 'invoice' ? { jobs: d.jobs.map(j => j.invoice_id === id ? { ...j, invoice_id: null } : j) } : {}) }));
  }, 'Removed');

  const setInvoiceNo = async (row, text) => {
    const no = text.trim();
    if (row.invoice) {
      if (!no) { say('To remove an invoice, open it and choose Remove invoice.', true); return false; }
      return no === row.invoice.invoice_no || update('invoice', row.invoice.id, { invoice_no: no });
    }
    if (!no) return true;
    const existing = data.invoices.find(i => i.invoice_no === no);
    if (existing) { setDialog({ link: existing, job: row.jobs[0] }); return true; }
    return run(async () => {
      const inv = await store.insert('invoice', { invoice_no: no });
      put('invoice', inv);
      put('job', await store.update('job', row.jobs[0].id, { invoice_id: inv.id }));
      setOpen(o => o === row.key ? 'i:' + inv.id : o);
    });
  };
  const linkJob = async (job, inv) => { if (await update('job', job.id, { invoice_id: inv.id })) { setDialog(null); setOpen('i:' + inv.id); } };

  // ── View ──
  const visible = useMemo(() => {
    const phrase = q.toLowerCase().trim().replace(/\s+/g, ' ');
    const words = phrase.split(' ').filter(Boolean);
    const hay = (r) => [...r.branches.map(b => branchLabel(b)), ...r.vendors, ...r.reports, r.invoice?.invoice_no, r.invoice?.pr_number, r.invoice?.po_number, r.invoice?.notes,
      ...r.jobs.map(j => j.notes), known(r.amount) ? money(r.amount) + ' ' + r.amount : '', r.requestDate, r.completionDate].join(' ').toLowerCase() + ' ';
    let v = rows.filter(r => (status === 'pending' ? isPending(r) : !status || r.status === status) && (!redOnly || r.invoice?.red_flag));
    if (words.length) {
      // "Herfy 34" typed in full means that branch, not every row with a 34 somewhere in it
      const branch = v.filter(r => r.branches.some(b => branchLabel(b).toLowerCase() === phrase || (/^\d+$/.test(phrase) && r.invoice?.invoice_no === phrase)));
      v = branch.length ? branch : v.filter(r => { const h = hay(r); return words.every(w => h.includes(w)); });
    }
    const col = COLUMNS.find(c => c.k === sort.k);
    if (col) v = [...v].sort((a, b) => {
      const x = col.sort(a) ?? null, y = col.sort(b) ?? null;
      if (x === null || y === null) return (x === null) - (y === null);      // blanks always last
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
    return v;
  }, [rows, q, status, redOnly, sort]);

  const t = useMemo(() => totals(rows), [rows]);
  const lines = useMemo(() => soaLines(rows, sel, branchLabel), [rows, sel]);
  const toggle = (id) => setSelected(s => { const n = new Set(s || pendingIds); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const openRow = rows.find(r => r.key === open);
  const notTracked = data ? data.requests.filter(x => x.status === 'completed' && !data.jobs.some(j => j.request_id === x.id)).length : 0;

  if (error) return <div className="ft-root"><div className="ft-empty"><b>Could not open the Financial Tracker</b><p>{error}</p><button className="ft-btn" onClick={load}>Try again</button></div></div>;
  if (!data) return <div className="ft-root"><div className="ft-empty">Loading…</div></div>;

  const exportXlsx = () => run(async () => {
    const { exportWorkbook } = await import('../finance/workbook');
    download(await exportWorkbook(rows, branchLabel, statusName), `Financial-Tracker-${today()}.xlsx`);
  }, 'Excel file ready');
  const makePdf = () => run(async () => {
    const { soaPdf } = await import('../finance/soaLayout');
    download(await soaPdf(lines), `SOA-Herfy-${today()}.pdf`);
  }, 'Statement PDF ready');
  const allPending = pendingIds.size > 0 && sel.size >= pendingIds.size && [...pendingIds].every(i => sel.has(i));

  return (
    <div className="ft-root">
      <div className="ft-cards">
        <Card label="Total Invoiced" value={t.invoiced} sub={t.amountMissing ? `${t.amountMissing} invoice(s) without an amount not counted` : `${t.invoiceCount} invoices, incl. VAT`} />
        <Card label="Total Received" value={t.received} sub={t.invoiced ? `${Math.round(t.received / t.invoiced * 100)}% of invoiced` : ' '} />
        <Card label="Outstanding Balance" value={t.outstanding} sub={`${t.openCount} open invoices, incl. VAT`} strong />
        <Card label="Gross Profit" value={t.profit} sub={t.profitExcluded ? `Excl. VAT · ${t.profitExcluded} without full figures not counted` : `Excl. VAT · Excel method: ${money(t.profitAsEntered)}`} />
      </div>

      <div className="ft-bar">
        <div className="ft-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'invoices'} onClick={() => setTab('invoices')}>Invoices</button>
          <button role="tab" aria-selected={tab === 'soa'} onClick={() => setTab('soa')}>Statement ({lines.length})</button>
        </div>
        <div className="ft-actions">
          <button className="ft-btn" onClick={() => setDialog('requests')}>Add from requests{notTracked ? ` (${notTracked})` : ''}</button>
          <button className="ft-btn" onClick={() => setDialog('import')}>Import Excel</button>
          <button className="ft-btn" onClick={exportXlsx} disabled={!rows.length}>Export Excel</button>
        </div>
      </div>

      {tab === 'soa' ? (
        <Statement rows={rows} sel={sel} toggle={toggle} lines={lines} onPending={() => setSelected(pendingIds)} onClear={() => setSelected(new Set())} onPdf={makePdf} />
      ) : !rows.length ? (
        <div className="ft-empty"><b>No financial records yet</b><p>Import the HF Projects workbook, or add completed maintenance requests.</p>
          <button className="ft-btn ft-primary" onClick={() => setDialog('import')}>Import Excel</button></div>
      ) : (
        <>
          <div className="ft-filters">
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search branch, invoice, vendor, PR, amount…" aria-label="Search" />
            <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Payment status">
              <option value="">All statuses</option>
              <option value="pending">Pending for statement</option>
              {Object.entries(FIN_STATUS).map(([k, s]) => <option key={k} value={k}>{s.en} ({rows.filter(r => r.status === k).length})</option>)}
            </select>
            <label className="ft-check"><input type="checkbox" checked={redOnly} onChange={e => setRedOnly(e.target.checked)} /> Red only</label>
            <label className="ft-check"><input type="checkbox" checked={allPending} onChange={() => setSelected(allPending ? new Set() : pendingIds)} /> Select all pending ({pendingIds.size})</label>
            <select className="ft-sort-m" aria-label="Sort" value={sort.k ? `${sort.k}:${sort.dir}` : ''} onChange={e => { const [k, d] = e.target.value.split(':'); setSort({ k: k || null, dir: Number(d) || 1 }); }}>
              <option value="">Workbook order</option>
              <option value="requestDate:-1">Newest first</option><option value="outstanding:-1">Largest outstanding</option><option value="due:1">Due soonest</option><option value="branch:1">Branch</option>
            </select>
            <span className="ft-count">{visible.length} of {rows.length}</span>
          </div>

          <div className="ft-table-wrap">
            <table className="ft-table">
              <thead><tr>
                <th className="ft-c-check" aria-label="Include in statement">SOA</th>
                {COLUMNS.map(c => (
                  <th key={c.k} className={`${c.num ? 'num' : ''} ft-c-${c.k}`} aria-sort={sort.k === c.k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                    <button onClick={() => setSort(s => s.k !== c.k ? { k: c.k, dir: 1 } : s.dir > 0 ? { k: c.k, dir: -1 } : { k: null, dir: 1 })}>{c.label}<i>{sort.k === c.k ? (sort.dir > 0 ? '▲' : '▼') : ''}</i></button>
                  </th>
                ))}
              </tr></thead>
              <tbody>
                {visible.map(r => <Row key={r.key} r={r} checked={!!r.invoice && sel.has(r.invoice.id)} toggle={toggle} open={() => setOpen(r.key)} update={update} setInvoiceNo={setInvoiceNo} say={say} />)}
              </tbody>
            </table>
          </div>

          <div className="ft-list">
            {visible.map(r => <MobileCard key={r.key} r={r} checked={!!r.invoice && sel.has(r.invoice.id)} toggle={toggle} open={() => setOpen(r.key)} />)}
          </div>
          {!visible.length && <div className="ft-empty">Nothing matches these filters.</div>}

          {lines.length > 0 && (
            <div className="ft-selbar">
              <span><b>{lines.length}</b> selected · <b>{sar(soaTotal(lines))}</b></span>
              <span className="ft-selbar-b">
                <button className="ft-btn" onClick={() => setTab('soa')}>Preview statement</button>
                <button className="ft-btn ft-primary" onClick={makePdf}>Generate SOA PDF</button>
              </span>
            </div>
          )}
        </>
      )}

      {openRow && <InvoiceEditor key={openRow.key} row={openRow} requests={data.requests} onClose={() => setOpen(null)} update={update} insert={insert} remove={remove} setInvoiceNo={setInvoiceNo} />}
      {dialog === 'import' && <ImportDialog data={data} branchExists={b => BRANCHES.some(x => x.num === b)} store={store} onClose={() => setDialog(null)}
        onDone={async (n) => { const d = await load(); setDialog(null); if (d) setSelected(new Set(buildRows(d).filter(isPending).map(r => r.invoice.id))); say(`Imported ${n.jobs} jobs and ${n.invoices} invoices`); }} />}
      {dialog === 'requests' && <AddRequests data={data} onClose={() => setDialog(null)} onAdd={async (list) => {
        let n = 0;
        for (const x of list) { if (!await insert('job', x)) break; n++; }
        if (n === list.length) { setDialog(null); say(`Added ${n}`); }
      }} />}
      {typeof dialog === 'object' && dialog && (
        <Modal title={`Invoice ${dialog.link.invoice_no} already exists`} onClose={() => setDialog(null)} small>
          <p>Link this job ({branchLabel(dialog.job.branch_number)}) to it? The invoice total stays {sar(dialog.link.amount)} and is counted once.</p>
          <div className="ft-foot"><button className="ft-btn" onClick={() => setDialog(null)}>Cancel</button><button className="ft-btn ft-primary" onClick={() => linkJob(dialog.job, dialog.link)}>Link job</button></div>
        </Modal>
      )}
      {toast && <div className={`ft-toast ${toast.bad ? 'bad' : ''}`} role="status">{toast.text}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children, small, side }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className={`ft-scrim ${side ? 'side' : ''}`} onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`ft-modal ${small ? 'small' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="ft-modal-h"><h2>{title}</h2><button onClick={onClose} aria-label="Close">✕</button></div>
        <div className="ft-modal-b">{children}</div>
      </div>
    </div>
  );
}

function Card({ label, value, sub, strong }) {
  return <div className={`ft-card ${strong ? 'strong' : ''}`}><span>{label}</span><b><small>SAR</small> {money(value)}</b><em>{sub}</em></div>;
}

export const Status = ({ r }) => <span className={`ft-status ${FIN_STATUS[r.status].cls}`}>{FIN_STATUS[r.status].en}</span>;

// Click a cell, type, Enter or click away to save, Esc to cancel.
function Cell({ value, show, type = 'text', onSave, say, label, className = '' }) {
  const [edit, setEdit] = useState(false);
  const cancelled = useRef(false);
  const commit = async (e) => {
    setEdit(false);
    if (cancelled.current) { cancelled.current = false; return; }
    const text = e.target.value;
    if (text === String(value ?? '')) return;
    if (type === 'money') { const n = parseMoney(text); if (n === undefined) return say('Enter a number, for example 1250.50', true); if (n !== (value ?? null)) onSave(n); }
    else onSave(type === 'date' ? (text || null) : text.trim());
  };
  if (edit) return <input className={`ft-in ${className}`} autoFocus type={type === 'date' ? 'date' : 'text'} inputMode={type === 'money' ? 'decimal' : undefined} defaultValue={value ?? ''} aria-label={label}
    onFocus={e => type !== 'date' && e.target.select()} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { cancelled.current = true; e.target.blur(); } }} />;
  return <button className={`ft-cell ${className}`} onClick={() => setEdit(true)} aria-label={`Edit ${label}`}>{show ?? (value || <i>—</i>)}</button>;
}

function Row({ r, checked, toggle, open, update, setInvoiceNo, say }) {
  const j = r.jobs.length === 1 ? r.jobs[0] : null, inv = r.invoice;
  const job = (field, type, show, label) => j
    ? <Cell value={j[field]} type={type} show={show} label={label} say={say} onSave={v => update('job', j.id, { [field]: v === '' ? null : v })} />
    : <button className="ft-cell" onClick={open} title="Several jobs: open to edit">{show || <i>—</i>}</button>;
  const invc = (field, type, show, label) => inv
    ? <Cell value={inv[field]} type={type} show={show} label={label} say={say} onSave={v => update('invoice', inv.id, { [field]: v === '' ? null : v })} />
    : <span className="ft-na" title="Enter an invoice number first">—</span>;
  const m = (v) => known(v) ? money(v) : null;
  return (
    <tr className={checked ? 'on' : ''}>
      <td className="ft-c-check"><input type="checkbox" checked={checked && canSelect(r)} disabled={!canSelect(r)} onChange={() => toggle(inv.id)} aria-label={`Include invoice ${inv?.invoice_no || ''} in statement`} /></td>
      <td className="ft-c-branch"><button className="ft-cell ft-open" onClick={open}>{r.branches.map(b => branchLabel(b)).join(', ') || '—'}{r.jobs.length > 1 && <small>{r.jobs.length} jobs</small>}</button></td>
      <td>{job('request_date', 'date', r.requestDate, 'request date')}</td>
      <td>{job('vendor', 'text', r.vendors.join(', '), 'vendor')}</td>
      <td className="ft-c-report">{job('report_number', 'text', r.reports.join(', '), 'service report number')}</td>
      <td className={`ft-c-invoiceNo ${inv?.red_flag ? 'red' : ''}`}>
        <Cell value={inv?.invoice_no} label="invoice number" say={say} onSave={v => setInvoiceNo(r, v)} />
        {inv && <button className="ft-flag" title={inv.red_flag ? 'Remove red highlight' : 'Highlight in red'} aria-label="Toggle red highlight" aria-pressed={inv.red_flag} onClick={() => update('invoice', inv.id, { red_flag: !inv.red_flag })} />}
      </td>
      <td className="num">{job('vendor_cost', 'money', m(r.cost), 'vendor cost')}</td>
      <td className="num">{invc('amount', 'money', m(r.amount), 'invoice amount')}</td>
      <td>{invc('pr_number', 'text', inv?.pr_number, 'PR number')}</td>
      <td>{invc('po_number', 'text', inv?.po_number, 'PO number')}</td>
      <td><Status r={r} />{r.noCharge && <small className="ft-nc">No charge</small>}</td>
      <td className="num">{inv ? <button className="ft-cell" onClick={open} title="Payments">{money(r.received)}</button> : <span className="ft-na">—</span>}</td>
      <td className="num ft-strong">{m(r.outstanding) || <span className="ft-na">—</span>}</td>
      <td className={`num ${r.profit < 0 ? 'neg' : ''}`}>{m(r.profit) || <span className="ft-na" title={inv ? 'Needs both amounts' : ''}>—</span>}</td>
      <td>{job('completion_date', 'date', r.completionDate, 'completion date')}</td>
      <td>{invc('due_date', 'date', r.dueDate, 'due date')}</td>
    </tr>
  );
}

function MobileCard({ r, checked, toggle, open }) {
  const inv = r.invoice;
  return (
    <div className={`ft-mcard ${checked && canSelect(r) ? 'on' : ''}`}>
      <label className="ft-mcheck"><input type="checkbox" checked={checked && canSelect(r)} disabled={!canSelect(r)} onChange={() => toggle(inv.id)} aria-label={`Include invoice ${inv?.invoice_no || ''} in statement`} /></label>
      <button className="ft-mbody" onClick={open}>
        <span className="ft-mtop"><b>{r.branches.map(b => branchLabel(b)).join(', ')}</b><Status r={r} /></span>
        <span className="ft-mmeta">
          {inv ? <span className={inv.red_flag ? 'ft-redno' : ''}>Invoice {inv.invoice_no}</span> : <span>{r.noCharge ? 'No charge' : 'No invoice'}</span>}
          {r.vendors[0] && <span>{r.vendors.join(', ')}</span>}
          {r.completionDate ? <span>Done {r.completionDate}</span> : r.requestDate && <span>Requested {r.requestDate}</span>}
        </span>
        {inv && <span className="ft-mnums">
          <span><em>Invoice</em>{money(r.amount)}</span><span><em>Received</em>{money(r.received)}</span><span className="out"><em>Outstanding</em>{money(r.outstanding)}</span>
        </span>}
      </button>
    </div>
  );
}
