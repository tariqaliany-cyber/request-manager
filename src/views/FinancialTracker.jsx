import { Fragment, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { canAccessFinance, STATUS as REQUEST_STATUS } from '../storage';
import { BRANCHES, branchLabel, getBranchInfo } from '../branchData';
import { supabaseStore } from '../finance/store';
import { buildRows, totals, FIN_STATUS, money, sar, known, parseMoney, isPending, canSelect, soaLines, soaTotal, r2, planStatus, matchItem } from '../finance/calc';
import InvoiceEditor from '../finance/InvoiceEditor';
import ImportDialog from '../finance/ImportDialog';
import AddRequests from '../finance/AddRequests';
import Statement from '../finance/Statement';
import VendorDues from '../finance/VendorDues';
import '../finance/finance.css';

export const download = (blob, name) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const statusName = (k) => FIN_STATUS[k].en;

// Same columns, names and order as the workbook's Project sheet, including the ones it
// keeps hidden. The app's own columns are Visit # and those after "Due"; its Signed column is left out.
const COLUMNS = [
  { k: 'seq',         label: '#',              sort: r => r.job?.seq },
  { k: 'branch',      label: 'Branch Number',  sort: r => r.branch.padStart(8, '0') },
  { k: 'visit',       label: 'Visit #', app: true, sort: r => r.visit ? r.visit.replace(/\d+/g, d => d.padStart(6, '0')) : null },
  { k: 'requestDate', label: 'Request Date',   sort: r => r.requestDate },
  { k: 'vendor',      label: 'Vendor',         sort: r => r.vendor.toLowerCase() || null },
  { k: 'location',    label: 'Location' },
  { k: 'report',      label: 'Report number',  sort: r => r.report || null },
  { k: 'invoiceNo',   label: 'Invoice #',      sort: r => r.invoice?.invoice_no.padStart(10, '0') },
  { k: 'cost',        label: 'Vendor invoice', num: true, sort: r => r.cost },
  { k: 'amount',      label: 'Company Invoice', num: true, sort: r => r.amount },
  { k: 'status',      label: 'Invoice receipt', sort: r => Object.keys(FIN_STATUS).indexOf(r.status) },
  { k: 'jobStatus',   label: 'Job Status',     sort: r => (r.complete ? 0 : 1) },
  { k: 'completion',  label: 'Completion Date', sort: r => r.completionDate },
  { k: 'profitX',     label: 'Profit',         num: true, title: 'Company invoice minus vendor invoice, as in Excel', sort: r => r.profitAsEntered },
  { k: 'p30',         label: '30%',            num: true, sort: r => r.profitAsEntered },
  { k: 'p70',         label: '70%',            num: true, sort: r => r.profitAsEntered },
  { k: 'receiving',   label: 'Work Receiving', sort: r => r.job?.work_receiving || null },
  { k: 'due',         label: 'Due',            sort: r => r.dueDate },
  { k: 'pr',          label: 'PR number', app: true, sort: r => r.invoice?.pr_number },
  { k: 'po',          label: 'PO number', app: true, sort: r => r.invoice?.po_number },
  { k: 'received',    label: 'Received', app: true, num: true, sort: r => r.invoice ? r.received : null },
  { k: 'outstanding', label: 'Outstanding', app: true, num: true, sort: r => r.outstanding },
  { k: 'profit',      label: 'Profit excl. VAT', app: true, num: true, sort: r => r.profit },
];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The workbook's date formats: 23-Apr, 28-Apr-26
const dayMonth = (d) => d ? `${Number(d.slice(8, 10))}-${MON[Number(d.slice(5, 7)) - 1]}` : null;
const dayMonthYear = (d, pad) => d ? `${pad ? d.slice(8, 10) : Number(d.slice(8, 10))}-${MON[Number(d.slice(5, 7)) - 1]}-${d.slice(2, 4)}` : null;

export default function FinancialTracker({ user, onOpenRequest, store = supabaseStore, request, onRows }) {
  // Defence in depth: the parent already gates this, and the database refuses anyone else.
  if (!canAccessFinance(user)) return null;
  return <Tracker store={store} onOpenRequest={onOpenRequest} request={request} onRows={onRows} />;
}

// With `request`, shows only that maintenance request's rows, for the Financial tab inside it.
// Same records, same saving; nothing is copied.
function Tracker({ store, onOpenRequest, request, onRows }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [tab, setTab] = useState('invoices');
  const [open, setOpen] = useState(null);           // row key shown in the editor
  const [dialog, setDialog] = useState(null);       // 'import' | 'requests' | {link}
  const [selected, setSelected] = useState(null);   // row keys on the statement; never saved, never touches status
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
  const pendingIds = useMemo(() => new Set(rows.filter(isPending).map(r => r.key)), [rows]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (data && onRows) onRows(rows); }, [data, rows, onRows]);
  useEffect(() => { if (data && selected === null) setSelected(pendingIds); }, [data, selected, pendingIds]);
  const sel = selected || pendingIds;

  // ── Saving ──
  const put = (kind, row) => setData(d => {
    const key = kind + 's', list = d[key], i = list.findIndex(x => x.id === row.id);
    return { ...d, [key]: i < 0 ? [...list, row] : list.map(x => x.id === row.id ? row : x) };
  });
  const run = async (fn, ok = 'Saved') => { try { const r = await fn(); if (ok) say(ok); return r ?? true; } catch (e) { say(e.message, true); return false; } };
  const update = (kind, id, patch) => run(async () => {
    const r = await store.update(kind, id, patch); put(kind, r);
    // The vendor's unpaid entry follows its row (done in the database), so read it back
    if (kind === 'job' && ['vendor', 'vendor_cost', 'branch_number'].some(k => k in patch)) setData(await store.load());
    return r;
  });
  const insert = (kind, row) => run(async () => { const r = await store.insert(kind, row); put(kind, r); return r; });
  const remove = (kind, id) => run(async () => {
    await store.remove(kind, id);
    setData(d => ({ ...d, [kind + 's']: d[kind + 's'].filter(x => x.id !== id), ...(kind === 'invoice' ? { jobs: d.jobs.map(j => j.invoice_id === id ? { ...j, invoice_id: null } : j) } : {}) }));
  }, 'Removed');

  const setInvoiceNo = async (row, text) => {
    const no = text.trim();
    const shared = row.group.jobs.length > 1;      // changing the number on a shared invoice moves only this job
    if (row.invoice) {
      if (!no) { say('To remove an invoice number, open the row.', true); return false; }
      if (no === row.invoice.invoice_no) return true;
    }
    if (!no) return true;
    const existing = data.invoices.find(i => i.invoice_no === no);
    if (row.invoice && !shared) {
      if (!existing) return update('invoice', row.invoice.id, { invoice_no: no });
      if (row.group.payments.length) { say(`Invoice ${no} already exists. Remove the payments on invoice ${row.invoice.invoice_no} first, then try again.`, true); return false; }
    }
    if (existing) { setDialog({ link: existing, job: row.job }); return true; }
    return run(async () => {
      const inv = await store.insert('invoice', { invoice_no: no, amount: row.amount, due_date: row.dueDate, red_flag: shared && row.red });
      put('invoice', inv);
      put('job', await store.update('job', row.job.id, { invoice_id: inv.id, due_date: null, red_flag: null }));
    }, shared && row.group.payments.length ? `Moved to invoice ${no}. Payments stay on invoice ${row.invoice.invoice_no}; please check them.` : 'Saved');
  };
  const linkJob = async (job, inv) => {
    // Give the job already on that invoice its own amount first, so both rows keep a value.
    const there = data.jobs.filter(j => j.invoice_id === inv.id);
    if (there.length === 1 && !known(there[0].amount) && known(inv.amount) && !await update('job', there[0].id, { amount: inv.amount })) return;
    const old = job.invoice_id, was = rows.find(r => r.job?.id === job.id);
    if (!await update('job', job.id, { invoice_id: inv.id, ...(old && was ? { amount: was.amount, due_date: was.dueDate, red_flag: was.red } : {}) })) return;
    // The number it came from is dropped if nothing else uses it.
    if (old && !data.jobs.some(j => j.invoice_id === old && j.id !== job.id) && !data.payments.some(p => p.invoice_id === old)) await remove('invoice', old);
    setDialog(null);
  };
  // A row's amount is its job's own amount; the invoice total follows.
  const setAmount = (row, v) => run(async () => {
    const others = row.group.jobs.filter(j => j.id !== row.job?.id && known(j.amount)).map(j => Number(j.amount));
    const total = v === null && !others.length ? null : r2([...others, v ?? 0].reduce((a, b) => a + b, 0));
    put('invoice', await store.update('invoice', row.invoice.id, { amount: total }));
    if (row.job) put('job', await store.update('job', row.job.id, { amount: v }));
  });
  // Due date and red mark: on a shared invoice they belong to the row.
  const setOnRow = (row, patch) => (row.group.jobs.length > 1 || !row.invoice) && row.job ? update('job', row.job.id, patch) : update('invoice', row.invoice.id, patch);

  // Payment status chosen from the list
  // One at a time, and always worked out from what the database holds now: on a slow
  // connection the list still shows the old status, and choosing again used to add a second payment.
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const applyStatus = async (shown, status, total) => {
    if (saving.current) return say('Still saving the last change. Please wait.', true);
    saving.current = true; setBusy(true);
    let text = 'Saved';
    const ok = await run(async () => {
      const now = await store.load(), all = buildRows(now), row = all.find(r => r.key === shown.key);
      if (!row?.invoice || row.received !== shown.received || row.amount !== shown.amount || row.invoice.id !== shown.invoice.id) {
        setData(now); setDialog(null);
        throw new Error('This row had already changed. It now shows the latest figures; nothing was added.');
      }
      if (status === 'paid' && row.outstanding > 0) text = `Paid: ${money(row.outstanding)} recorded as received`;
      await store.setStatus(planStatus(row, all.filter(r => r.group === row.group), status, total));
      setData(await store.load());
    }, null);
    saving.current = false; setBusy(false);
    if (ok) { say(text); setDialog(null); }
  };
  const pickStatus = (row, status) => {
    if (saving.current) return say('Still saving the last change. Please wait.', true);
    if (status === row.status) return;
    if (['paid', 'partially_paid'].includes(status) && row.amount === null) return say('Enter the invoice amount first.', true);
    if (status === 'partially_paid') return row.amount === 0 ? say('This row has no amount to pay.', true) : setDialog({ partial: row });
    if (status !== 'paid' && row.received > 0) return setDialog({ unpay: row, status });
    applyStatus(row, status);
  };

  // The circle beside the vendor amount: empty → red (not paid, goes on the Vendors tab) → green (paid)
  const vendorTap = async (r) => {
    if (r.vendorItem) return setDialog({ vend: r });
    if (!r.vendor) return say('Enter the vendor first.', true);
    const typed = matchItem(r, data.vendor_items);      // already typed on the Vendors tab: link it, don't add it twice
    if (typed) return update('vendor_item', typed.id, { job_id: r.job.id });
    if (await insert('vendor_item', { vendor: r.vendor, branch_number: r.branch, amount: r.cost, job_id: r.job.id })) say(`Not paid: ${r.vendor}, ${money(r.cost)}`);
  };

  // ── View ──
  const visible = useMemo(() => {
    const phrase = q.toLowerCase().trim().replace(/\s+/g, ' ');
    const words = phrase.split(' ').filter(Boolean);
    const hay = (r) => [branchLabel(r.branch), r.visit, r.vendor, r.report, r.job?.request_id, r.invoice?.invoice_no, r.invoice?.pr_number, r.invoice?.po_number, r.invoice?.notes,
      r.job?.notes, known(r.amount) ? money(r.amount) + ' ' + r.amount : '', r.requestDate, r.completionDate].join(' ').toLowerCase() + ' ';
    let v = rows.filter(r => (status === 'vdue' ? r.vendorDue : status === 'open' ? r.open : status === 'pending' ? isPending(r) : !status || r.status === status) && (!redOnly || r.red));
    if (words.length) {
      // "Herfy 34" typed in full means that branch, not every row with a 34 somewhere in it
      const branch = v.filter(r => branchLabel(r.branch).toLowerCase() === phrase || r.visit.toLowerCase() === phrase || (/^\d+$/.test(phrase) && r.invoice?.invoice_no === phrase));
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
    download(await exportWorkbook(rows, branchLabel, statusName, b => getBranchInfo(b)?.mapsUrl), `Financial-Tracker-${today()}.xlsx`);
  }, 'Excel file ready');
  const makePdf = () => run(async () => {
    const { soaPdf } = await import('../finance/soaLayout');
    download(await soaPdf(lines), `SOA-Herfy-${today()}.pdf`);
  }, 'Statement PDF ready');
  const allPending = pendingIds.size > 0 && sel.size >= pendingIds.size && [...pendingIds].every(i => sel.has(i));

  const dialogs = (
    <>
      {busy && <div className="ft-toast" role="status">Saving…</div>}
      {dialog?.vend && <VendorDialog row={dialog.vend} update={update} remove={remove} onClose={() => setDialog(null)} />}
      {dialog?.partial && <PartialDialog row={dialog.partial} onClose={() => setDialog(null)} onSave={v => applyStatus(dialog.partial, 'partially_paid', v)} />}
      {dialog?.unpay && (
        <Modal title={`Change to ${statusName(dialog.status)}?`} onClose={() => setDialog(null)} small>
          <p>{branchLabel(dialog.unpay.branch)}, invoice {dialog.unpay.invoice.invoice_no} has {sar(dialog.unpay.received)} recorded as received. This change removes that payment from the row, and the amount goes back to outstanding.</p>
          <div className="ft-foot"><button className="ft-btn" onClick={() => setDialog(null)}>Cancel</button><button className="ft-btn ft-red" onClick={() => applyStatus(dialog.unpay, dialog.status)}>Remove payment and change</button></div>
        </Modal>
      )}
      {dialog?.job && (
        <Modal title={`Invoice ${dialog.link.invoice_no} already exists`} onClose={() => setDialog(null)} small>
          <p>Link this job ({branchLabel(dialog.job.branch_number)}) to it? Each job keeps its own row and amount, and the invoice total is their sum.</p>
          <div className="ft-foot"><button className="ft-btn" onClick={() => setDialog(null)}>Cancel</button><button className="ft-btn ft-primary" onClick={() => linkJob(dialog.job, dialog.link)}>Link job</button></div>
        </Modal>
      )}
      {toast && <div className={`ft-toast ${toast.bad ? 'bad' : ''}`} role="status">{toast.text}</div>}
    </>
  );

  if (request) {
    const mine = rows.filter(r => r.job?.request_id === request.id);
    const row = mine.find(r => r.key === open) || mine[0];
    const spare = data.jobs.filter(j => !j.request_id && j.branch_number === String(request.branchNumber));
    const add = () => insert('job', {
      seq: Math.max(0, ...data.jobs.map(j => j.seq || 0)) + 1, request_id: request.id, branch_number: String(request.branchNumber),
      request_date: new Date(new Date(request.createdAt).getTime() + 3 * 36e5).toISOString().slice(0, 10),
    });
    return (
      <div className="ft-root ft-inreq">
        {!row ? (
          <div className="ft-empty">
            <b>Not in the Financial Tracker yet / غير مضاف في المتابعة المالية</b>
            <button className="ft-btn ft-primary" onClick={e => { e.currentTarget.disabled = true; const b = e.currentTarget; add().then(ok => { if (!ok) b.disabled = false; }); }}>Add this request / إضافة الطلب</button>
            {spare.length > 0 && <p>Or link a row already in the tracker for this branch: / أو اربطه بصف موجود لنفس الفرع:</p>}
            {spare.map(j => { const x = rows.find(r => r.job?.id === j.id); return (
              <button key={j.id} className="ft-btn" onClick={() => update('job', j.id, { request_id: request.id })}>#{j.seq} · Visit {j.visit_no}{x?.invoice ? ` · Invoice ${x.invoice.invoice_no}` : ''}{known(x?.amount) ? ` · ${sar(x.amount)}` : ''}</button>); })}
          </div>
        ) : (
          <>
            {mine.length > 1 && <div className="ft-tabs" role="tablist" aria-label="Rows of this request">
              {mine.map(r => <button key={r.key} role="tab" aria-selected={r === row} onClick={() => setOpen(r.key)}>Visit {r.visit}{r.invoice ? ` · ${r.invoice.invoice_no}` : ''}</button>)}
            </div>}
            <InvoiceEditor key={row.key} inline top={<VendorDot r={row} onTap={vendorTap} text />} pickStatus={pickStatus} row={row} setAmount={setAmount} setOnRow={setOnRow} requests={data.requests}
              onClose={() => {}} update={update} insert={insert} remove={remove} setInvoiceNo={setInvoiceNo} />
          </>
        )}
        {dialogs}
      </div>
    );
  }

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
          <button role="tab" aria-selected={tab === 'vendors'} onClick={() => setTab('vendors')}>Vendors</button>
        </div>
        <div className="ft-actions">
          <button className="ft-btn" onClick={() => setDialog('requests')}>Add from requests{notTracked ? ` (${notTracked})` : ''}</button>
          <button className="ft-btn" onClick={() => setDialog('import')}>Import Excel</button>
          <button className="ft-btn" onClick={exportXlsx} disabled={!rows.length}>Export Excel</button>
        </div>
      </div>

      {tab === 'vendors' ? (
        <VendorDues items={data.vendor_items} rows={rows} insert={insert} update={update} remove={remove} say={say} />
      ) : tab === 'soa' ? (
        <Statement rows={rows} sel={sel} toggle={toggle} lines={lines} onPending={() => setSelected(pendingIds)} onClear={() => setSelected(new Set())} onPdf={makePdf} />
      ) : !rows.length ? (
        <div className="ft-empty"><b>No financial records yet</b><p>Import the HF Projects workbook, or add completed maintenance requests.</p>
          <button className="ft-btn ft-primary" onClick={() => setDialog('import')}>Import Excel</button></div>
      ) : (
        <>
          <div className="ft-filters">
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search branch, visit, invoice, vendor, PR, amount…" aria-label="Search" />
            <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Payment status">
              <option value="">All statuses</option>
              <option value="open">Work not done yet ({rows.filter(r => r.open).length})</option>
              <option value="vdue">Vendor not paid ({rows.filter(r => r.vendorDue).length})</option>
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
                  <th key={c.k} className={`${c.num ? 'num' : ''} ${c.app ? 'app' : ''} ft-c-${c.k}`} title={c.title} aria-sort={sort.k === c.k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                    <button disabled={!c.sort} onClick={() => setSort(s => s.k !== c.k ? { k: c.k, dir: 1 } : s.dir > 0 ? { k: c.k, dir: -1 } : { k: null, dir: 1 })}>{c.label}<i>{sort.k === c.k ? (sort.dir > 0 ? '▲' : '▼') : ''}</i></button>
                  </th>
                ))}
              </tr></thead>
              <tbody>
                {visible.map(r => <Row key={r.key} vendorTap={vendorTap} pickStatus={pickStatus} r={r} checked={sel.has(r.key)} toggle={toggle} open={() => setOpen(r.key)} update={update} setAmount={setAmount} setOnRow={setOnRow} setInvoiceNo={setInvoiceNo} say={say} />)}
              </tbody>
            </table>
          </div>

          <div className="ft-list">
            {visible.map(r => <MobileCard key={r.key} vendorTap={vendorTap} pickStatus={pickStatus} r={r} checked={sel.has(r.key)} toggle={toggle} open={() => setOpen(r.key)} />)}
          </div>
          {!visible.length && <div className="ft-empty">Nothing matches these filters.</div>}

          {lines.length > 0 && (
            <div className="ft-selbar">
              <span><b>{lines.length}</b> selected<span className="ft-dotsep"> · </span><b>{sar(soaTotal(lines))}</b></span>
              <span className="ft-selbar-b">
                <button className="ft-btn" onClick={() => setTab('soa')}>Preview<span className="ft-long"> statement</span></button>
                <button className="ft-btn ft-primary" onClick={makePdf}><span className="ft-long">Generate </span>SOA PDF</button>
              </span>
            </div>
          )}
        </>
      )}

      {openRow && <InvoiceEditor key={openRow.key} pickStatus={pickStatus} row={openRow} onOpenRequest={onOpenRequest} setAmount={setAmount} setOnRow={setOnRow} requests={data.requests} onClose={() => setOpen(null)} update={update} insert={insert} remove={remove} setInvoiceNo={setInvoiceNo} />}
      {dialog === 'import' && <ImportDialog data={data} branchExists={b => BRANCHES.some(x => x.num === b)} store={store} onClose={() => setDialog(null)}
        onDone={async (n) => { const d = await load(); setDialog(null); if (d) setSelected(new Set(buildRows(d).filter(isPending).map(r => r.key))); say(`Imported ${n.jobs} jobs and ${n.invoices} invoices`); }} />}
      {dialog === 'requests' && <AddRequests data={data} onClose={() => setDialog(null)} onAdd={async (list) => {
        let n = 0;
        for (const x of list) { if (!await insert('job', x)) break; n++; }
        if (n === list.length) { setDialog(null); say(`Added ${n}`); }
      }} />}
      {dialogs}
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

// Where the maintenance request stands, on jobs still to be done.
const Todo = ({ r }) => r.open ? <small className="ft-todo">{r.request ? REQUEST_STATUS[r.request.status]?.en || r.request.status : 'No request'}</small> : null;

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
  return <button className={`ft-cell ${className}`} onClick={() => setEdit(true)} aria-label={`Edit ${label}`}>{show ?? (value || <i>&nbsp;</i>)}</button>;
}

// The status as a list. Rows without an invoice number stay Not Invoiced until one is entered.
export function StatusSelect({ r, onPick }) {
  if (!r.job) return <Status r={r} />;
  return (
    <select className={`ft-status ft-stsel ${FIN_STATUS[r.status].cls}`} value={r.status} onChange={e => onPick(r, e.target.value)} aria-label={`Payment status, ${branchLabel(r.branch)} ${r.visit}`}>
      {r.invoice
        ? Object.entries(FIN_STATUS).filter(([k]) => k !== 'not_invoiced').map(([k, s]) => <option key={k} value={k}>{s.en}</option>)
        : <><option value="not_invoiced">Not Invoiced</option><option disabled>Enter an invoice number first</option></>}
    </select>
  );
}

// Signed / Not Signed as a list. Any other text already there stays available.
export function SignSelect({ value, label, extra = [], onSave, plain }) {
  const options = [...new Set(['Signed', 'Not Signed', ...extra, ...(value ? [value] : [])])];
  const cls = plain ? '' : `ft-status ft-stsel ft-sign ${value === 'Signed' ? 'st-paid' : value === 'Not Signed' ? 'st-pay' : value ? 'st-none' : 'blank'}`;
  return <select className={cls} value={value || ''} aria-label={label} onChange={e => onSave(e.target.value || null)}><option value="">{plain ? 'Not set' : '\u00a0'}</option>{options.map(o => <option key={o}>{o}</option>)}</select>;
}

// Red = this vendor amount is still to be paid, green = paid, empty = not marked.
function VendorDot({ r, onTap, text }) {
  if (!r.job || !(r.cost > 0)) return null;
  const st = !r.vendorItem ? 'none' : r.vendorDue ? 'due' : 'paid';
  const name = { none: 'Vendor not marked', due: 'Vendor not paid', paid: 'Vendor paid' }[st];
  return <button type="button" className={`ft-vdot ${st} ${text ? 'text' : ''}`} title={name} aria-label={`${name}: ${branchLabel(r.branch)} ${r.visit}`} onClick={() => onTap(r)}><i aria-hidden="true">{st === 'paid' ? '✓' : ''}</i>{text && <span>{name}</span>}</button>;
}

function VendorDialog({ row, onClose, update, remove }) {
  const v = row.vendorItem;
  const [date, setDate] = useState(v.transferred_on || today());
  const done = (ok) => ok && onClose();
  return (
    <Modal title={`${v.vendor}: ${sar(v.amount)}`} onClose={onClose} small>
      <p>{branchLabel(row.branch)}, visit {row.visit}. {v.transferred ? `Paid${v.transferred_on ? ` on ${v.transferred_on}` : ''}.` : 'Not paid yet.'}</p>
      {Number(v.amount) !== row.cost && <p className="ft-warn">The Vendors tab has {money(v.amount)}, and this row has {money(row.cost)}.</p>}
      {!v.transferred && <label className="ft-field"><span>Payment date</span><input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>}
      <div className="ft-foot">
        <button className="ft-btn" onClick={async () => done(await remove('vendor_item', v.id))}>Clear the mark</button>
        {v.transferred ? <button className="ft-btn ft-red" onClick={async () => done(await update('vendor_item', v.id, { transferred: false, transferred_on: null }))}>Not paid yet</button>
          : <button className="ft-btn ft-primary" onClick={async () => done(await update('vendor_item', v.id, { transferred: true, transferred_on: date || null }))}>Mark paid</button>}
      </div>
    </Modal>
  );
}

function PartialDialog({ row, onClose, onSave }) {
  const [text, setText] = useState(row.received > 0 && row.received < row.amount ? String(row.received) : '');
  const n = parseMoney(text), ok = n > 0 && n < row.amount;
  return (
    <Modal title="Partially Paid" onClose={onClose} small>
      <p>{branchLabel(row.branch)}, invoice {row.invoice.invoice_no}: {sar(row.amount)}</p>
      <label className="ft-field"><span>Total received so far (SAR)</span><input autoFocus inputMode="decimal" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && ok && onSave(n)} /></label>
      {ok ? <p className="ft-hint">Outstanding will be {sar(r2(row.amount - n))}.</p> : text && <p className="ft-warn">Enter an amount above 0 and below {money(row.amount)}.</p>}
      {row.received > 0 && ok && n < row.received && <p className="ft-warn">This replaces the {money(row.received)} recorded now.</p>}
      <div className="ft-foot"><button className="ft-btn" onClick={onClose}>Cancel</button><button className="ft-btn ft-primary" disabled={!ok} onClick={() => onSave(n)}>Save</button></div>
    </Modal>
  );
}

function Row({ vendorTap, pickStatus, r, checked, toggle, open, update, setInvoiceNo, setAmount, setOnRow, say }) {
  const j = r.job, inv = r.invoice;
  const cell = (value, type, label, onSave, show) => <Cell value={value} type={type} show={show} label={label} say={say} onSave={v => onSave(v === '' ? null : v)} />;
  const job = (field, type, label, show, value = j?.[field]) => j ? cell(value, type, label, v => update('job', j.id, { [field]: v }), show) : <span className="ft-na" />;
  const invc = (value, type, label, onSave, show) => inv ? cell(value, type, label, onSave, show) : <span className="ft-na" title="Enter an invoice number first">{show}</span>;
  const m = (v) => known(v) ? sar(v) : null;
  const plain = (v) => <span className={`ft-na ${v < 0 ? 'neg' : 'has'}`}>{m(v)}</span>;
  const px = r.profitAsEntered, map = getBranchInfo(r.branch)?.mapsUrl;
  const td = {
    seq: () => <td className="ft-c-seq">{j?.seq ?? ''}</td>,
    branch: () => <td className="ft-c-branch"><button className="ft-cell ft-open" onClick={open}>{branchLabel(r.branch) || '—'}</button></td>,
    requestDate: () => <td>{job('request_date', 'date', 'request date', dayMonth(r.requestDate))}</td>,
    vendor: () => <td>{job('vendor', 'text', 'vendor')}</td>,
    location: () => <td>{map && <a className="ft-map" href={map} target="_blank" rel="noopener noreferrer">Open Map</a>}</td>,
    report: () => <td className="ft-c-report">{job('report_number', 'text', 'report number', r.report || (j?.source?.report === '-' ? '-' : undefined))}</td>,
    invoiceNo: () => <td className={`ft-c-invoiceNo ${r.red ? 'red' : ''}`}>
      <Cell value={inv?.invoice_no} show={inv ? undefined : j?.source?.invoice || undefined} label="invoice number" say={say} onSave={v => setInvoiceNo(r, v)} />
      {inv && <button className="ft-flag" title={r.red ? 'Remove red highlight' : 'Highlight in red'} aria-label="Toggle red highlight" aria-pressed={r.red} onClick={() => setOnRow(r, { red_flag: !r.red })} />}</td>,
    cost: () => <td className="num ft-c-cost">{job('vendor_cost', 'money', 'vendor invoice', m(r.cost))}<VendorDot r={r} onTap={vendorTap} /></td>,
    amount: () => <td className="num">{invc(r.amount, 'money', 'company invoice', v => setAmount(r, v), m(r.amount))}</td>,
    status: () => <td><StatusSelect r={r} onPick={pickStatus} /></td>,
    jobStatus: () => <td>{j && (r.open ? <button className="ft-cell" onClick={open} title={r.request ? 'Status of the maintenance request' : 'No request linked'}><Todo r={r} /></button>
      : <button className="ft-cell" onClick={open}>Complete</button>)}</td>,
    completion: () => <td>{job('completion_date', 'date', 'completion date', dayMonthYear(r.completionDate, true), r.completionDate)}</td>,
    profitX: () => <td className="num">{plain(px)}</td>,
    p30: () => <td className="num">{plain(known(px) ? r2(px * 3 / 10) : null)}</td>,
    p70: () => <td className="num">{plain(known(px) ? r2(px * 7 / 10) : null)}</td>,
    receiving: () => <td>{j && <SignSelect value={j.work_receiving} label="Work receiving" onSave={v => update('job', j.id, { work_receiving: v })} />}</td>,
    due: () => <td>{j || inv ? cell(r.dueDate, 'date', 'due date', v => setOnRow(r, { due_date: v }), dayMonthYear(r.dueDate)) : null}</td>,
    visit: () => <td>{job('visit_no', 'text', 'visit number')}</td>,
    pr: () => <td>{invc(inv?.pr_number, 'text', 'PR number', v => update('invoice', inv.id, { pr_number: v }))}</td>,
    po: () => <td>{invc(inv?.po_number, 'text', 'PO number', v => update('invoice', inv.id, { po_number: v }))}</td>,
    received: () => <td className="num">{inv && <button className="ft-cell" onClick={open} title="Payments">{sar(r.received)}</button>}</td>,
    outstanding: () => <td className="num ft-strong">{plain(r.outstanding)}</td>,
    profit: () => <td className="num">{plain(r.profit)}</td>,
  };
  return (
    <tr className={`${checked && canSelect(r) ? 'on' : ''} ${r.open ? 'todo' : ''}`}>
      <td className="ft-c-check"><input type="checkbox" checked={checked && canSelect(r)} disabled={!canSelect(r)} onChange={() => toggle(r.key)} aria-label={`Include invoice ${inv?.invoice_no || ''} in statement`} /></td>
      {COLUMNS.map(c => <Fragment key={c.k}>{td[c.k]()}</Fragment>)}
    </tr>
  );
}

function MobileCard({ vendorTap, pickStatus, r, checked, toggle, open }) {
  const inv = r.invoice, j = r.job;
  return (
    <div className={`ft-mcard ${checked && canSelect(r) ? 'on' : ''} ${r.open ? 'todo' : ''}`}>
      <label className="ft-mcheck"><input type="checkbox" checked={checked && canSelect(r)} disabled={!canSelect(r)} onChange={() => toggle(r.key)} aria-label={`Include invoice ${inv?.invoice_no || ''} in statement`} /></label>
      <span className="ft-mstat"><StatusSelect r={r} onPick={pickStatus} /></span>
      <span className="ft-mvend"><VendorDot r={r} onTap={vendorTap} text /></span>
      <button className="ft-mbody" onClick={open}>
        <span className="ft-mtop"><b>{j?.seq ? <small>#{j.seq}</small> : null} {branchLabel(r.branch)}{r.visit && <small> · Visit {r.visit}</small>}</b></span>
        <span className="ft-mmeta">
          {inv ? <span className={r.red ? 'ft-redno' : ''}>Invoice {inv.invoice_no}</span> : <span>{r.noCharge ? 'No charge' : 'No invoice'}</span>}<Todo r={r} />
          {r.open && r.report && <span>{r.report}</span>}{r.vendor && <span>{r.vendor}</span>}
          {r.completionDate ? <span>Done {r.completionDate}</span> : r.requestDate && <span>Requested {r.requestDate}</span>}
        </span>
        {inv && <span className="ft-mnums">
          <span><em>Invoice</em>{money(r.amount)}</span><span><em>Received</em>{money(r.received)}</span><span className="out"><em>Outstanding</em>{money(r.outstanding)}</span>
          <span><em>Vendor invoice</em>{money(r.cost)}</span><span className={r.profitAsEntered < 0 ? 'neg' : ''}><em>Profit</em>{money(r.profitAsEntered)}</span>
        </span>}
      </button>
    </div>
  );
}
