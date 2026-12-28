// ── Financial Tracker: every calculation in one place (pure functions) ──
// Rules:
//  • A missing amount is `null` and stays unknown; it is never counted as 0.
//  • Invoice amounts include VAT, as in the HF Projects workbook.
//  • Gross profit is worked out WITHOUT VAT on both sides. A vendor cost is
//    VAT-inclusive unless the job says the vendor charged no VAT.
//  • One row per job. Jobs sharing an invoice number keep their own amounts and
//    the invoice total is the sum, so nothing is counted twice.

export const VAT = 0.15;

export const FIN_STATUS = {
  not_invoiced:     { en: 'Not Invoiced',     cls: 'st-none' },
  awaiting_pr:      { en: 'Awaiting PR',      cls: 'st-pr' },
  awaiting_po:      { en: 'Awaiting PO',      cls: 'st-po' },
  awaiting_payment: { en: 'Awaiting Payment', cls: 'st-pay' },
  partially_paid:   { en: 'Partially Paid',   cls: 'st-part' },
  paid:             { en: 'Paid',             cls: 'st-paid' },
};

export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const known = (v) => v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));
const sum = (arr) => r2(arr.reduce((s, n) => s + Number(n), 0));
const has = (v) => String(v ?? '').trim() !== '';

export const money = (n) => known(n)
  ? Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : '—';
export const sar = (n) => known(n) ? 'SAR ' + money(n) : '—';

// '' / null → null, "1,234.50" → 1234.5, anything else → undefined (invalid)
export const parseMoney = (text) => {
  const t = String(text ?? '').replace(/sar|,|\s/gi, '');
  if (t === '') return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  return r2(t);
};

export const addDays = (iso, days) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const netCost = (job) => {
  if (!known(job.vendor_cost)) return null;
  return job.vendor_cost_vat === 'none' ? Number(job.vendor_cost) : Number(job.vendor_cost) / (1 + VAT);
};

export function invoiceStatus(invoice, received, amount) {
  if (!invoice) return 'not_invoiced';
  if (received > 0 && known(amount) && received >= Number(amount)) return 'paid';
  if (received > 0) return 'partially_paid';
  if (!has(invoice.pr_number)) return 'awaiting_pr';
  if (!has(invoice.po_number)) return 'awaiting_po';
  return 'awaiting_payment';
}

const uniq = (a) => [...new Set(a.filter(has))];
const minOf = (a) => a.filter(Boolean).sort()[0] || null;
const maxOf = (a) => a.filter(Boolean).sort().at(-1) || null;

// One row per job, exactly like the workbook's Project sheet. Jobs that share an
// invoice number each keep their own amount; the invoice total is their sum.
function invoiceRows(invoice, jobs, payments) {
  const priced = jobs.some(j => known(j.amount));
  const total = priced ? sum(jobs.filter(j => known(j.amount)).map(j => j.amount)) : known(invoice.amount) ? Number(invoice.amount) : null;
  const received = sum(payments.map(p => p.amount));
  const costMissing = !jobs.length || jobs.some(j => !known(j.vendor_cost));
  const vat = known(invoice.vat_rate) ? Number(invoice.vat_rate) : VAT;
  const group = {
    invoice, jobs, payments, amount: total, received,
    outstanding: total === null ? null : r2(total - received),
    status: invoiceStatus(invoice, received, total),
    completionDate: maxOf(jobs.map(j => j.completion_date)),
    branches: uniq(jobs.map(j => j.branch_number)),
    profit: total === null || costMissing ? null : r2(total / (1 + vat) - jobs.reduce((s, j) => s + netCost(j), 0)),
  };
  const share = (j) => known(j.amount) ? Number(j.amount) : !priced && jobs.length === 1 ? total : null;
  // A payment made for one row counts there; the rest settle the invoice's rows in list order.
  const list = jobs.length ? jobs : [null];
  const own = (j) => j ? sum(payments.filter(p => p.job_id === j.id).map(p => p.amount)) : 0;
  const payable = list.filter(j => !j || !(share(j) === 0));
  let left = r2(received - sum(jobs.map(own)));
  const paid = new Map(list.map(j => [j, own(j)]));
  payable.forEach((j, i) => {
    const amt = j ? share(j) : total;
    const take = i === payable.length - 1 || amt === null ? left : Math.min(left, Math.max(0, r2(amt - own(j))));
    paid.set(j, r2(own(j) + take)); left = r2(left - take);
  });
  return list.map(j => makeRow(j, group, j ? share(j) : total, paid.get(j), vat));
}

// Jobs not marked complete in the tracker follow their maintenance request: 
// closing the request completes the job here and gives its completion date.
export function fromRequest(job) {
  const q = job && job.job_status !== 'complete' ? job.request : null;
  const closed = q?.status === 'completed';
  return {
    request: job?.request || null,
    complete: job?.job_status === 'complete' || closed,
    closedByRequest: closed,
    report: job?.report_number || '',      // only what was entered or imported, never the request's own id
    completionDate: job?.completion_date || (closed ? q.closed_on || null : null),
  };
}

function makeRow(job, group, amount, received, vat = VAT) {
  const invoice = group.invoice, live = fromRequest(job);
  const cost = job && known(job.vendor_cost) ? Number(job.vendor_cost) : null;
  const canProfit = !!invoice && amount !== null && cost !== null;
  return {
    key: job ? 'j:' + job.id : 'i:' + invoice.id,
    job, invoice, group, amount, received, cost,
    outstanding: !invoice || amount === null ? null : r2(amount - received),
    profit: canProfit ? r2(amount / (1 + vat) - netCost(job)) : null,
    profitAsEntered: canProfit ? r2(amount - cost) : null,      // the workbook's own "Profit" column
    status: !invoice ? 'not_invoiced' : received > 0 ? invoiceStatus(invoice, received, amount)
      : (job?.status_manual && (job.status_manual !== 'paid' || amount === 0)) ? job.status_manual
      : amount === 0 ? group.status : invoiceStatus(invoice, received, amount),
    noCharge: !invoice && amount === 0,
    ...live,
    open: !!job && !live.complete,                              // work still to be done
    seq: job?.seq ?? Infinity,
    branch: job?.branch_number || '',
    // Vendor amount: null = not marked, otherwise its entry on the Vendors tab
    vendorItem: job?.vendorItem || null,
    vendorDue: !!job?.vendorItem && !job.vendorItem.transferred,
    visit: job?.visit_no || '',
    vendor: job?.vendor || '',
    requestDate: job?.request_date || null,
    // A job on a shared invoice may have its own due date and red mark
    dueDate: job?.due_date || invoice?.due_date || null,
    red: !!invoice && (job?.red_flag ?? invoice.red_flag),
  };
}

// What choosing a status from the list has to change. `rows` are all rows of the
// same invoice; `total` is the amount received so far, for Partially Paid.
// Returns payments to remove and add, and the "Awaiting" step to remember.
export function planStatus(row, rows, status, total) {
  const { invoice, payments } = row.group;
  const target = status === 'paid' ? row.amount : status === 'partially_paid' ? total : 0;
  const plan = { job_id: row.job.id, remove: [], add: [], manual: null };
  if (status.startsWith('awaiting')) plan.manual = invoiceStatus(invoice, 0, row.amount) === status && row.amount !== 0 ? null : status;
  if (status === 'paid' && row.amount === 0) plan.manual = 'paid';
  if (target === row.received) return plan;

  const piece = (p, job, amount) => ({ invoice_id: invoice.id, job_id: job.id, amount, paid_on: p.paid_on, reference: p.reference, notes: p.notes, import_key: null });
  let mine = payments;                                  // payments standing behind this row
  if (rows.length > 1) {
    // Pin payments shared by several rows to the rows they already settle, so the other rows don't move.
    const loose = payments.filter(p => !p.job_id).map(p => ({ p, left: Number(p.amount) }));
    mine = payments.filter(p => p.job_id === row.job.id);
    if (loose.length) {
      plan.remove.push(...loose.map(l => l.p.id));
      for (const r of rows) {
        let need = r2(r.received - sum(payments.filter(p => p.job_id === r.job.id).map(p => p.amount)));
        for (const l of loose) {
          const take = r2(Math.min(need, l.left));
          if (take <= 0) continue;
          plan.add.push(piece(l.p, r.job, take)); l.left = r2(l.left - take); need = r2(need - take);
        }
      }
    }
  }
  if (target > row.received) {
    plan.add.push({ invoice_id: invoice.id, job_id: rows.length > 1 ? row.job.id : null, amount: r2(target - row.received), paid_on: null, reference: null,
      notes: status === 'paid' ? 'Marked Paid from the status list' : 'Entered from the status list', import_key: null });
  } else {
    plan.remove.push(...mine.map(p => p.id).filter(id => !plan.remove.includes(id)));
    plan.add = plan.add.filter(p => p.job_id !== row.job.id);
    if (target > 0) plan.add.push({ invoice_id: invoice.id, job_id: rows.length > 1 ? row.job.id : null, amount: target, paid_on: null, reference: null, notes: 'Entered from the status list', import_key: null });
  }
  return plan;
}

export function buildRows({ invoices, jobs: stored, payments, requests = [], vendor_items = [] }) {
  const dueByJob = new Map(vendor_items.filter(v => v.job_id).map(v => [v.job_id, v]));
  const reqById = new Map(requests.map(q => [q.id, q]));
  const jobs = stored.map(j => ({ ...j, request: reqById.get(j.request_id) || null, vendorItem: dueByJob.get(j.id) || null }));
  const jobsBy = new Map(), paysBy = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  const loose = [];
  for (const j of jobs) j.invoice_id ? push(jobsBy, j.invoice_id, j) : loose.push(j);
  for (const p of payments) push(paysBy, p.invoice_id, p);
  const bySeq = (a, b) => (a.seq ?? 1e9) - (b.seq ?? 1e9);
  return [
    ...invoices.flatMap(i => invoiceRows(i, (jobsBy.get(i.id) || []).sort(bySeq), paysBy.get(i.id) || [])),
    ...loose.map(j => makeRow(j, { invoice: null, jobs: [j], payments: [], amount: null, received: 0, outstanding: null, status: 'not_invoiced', branches: [j.branch_number], completionDate: j.completion_date, profit: null },
      known(j.amount) ? Number(j.amount) : null, 0)),
  ].sort((a, b) => (a.seq === b.seq ? 0 : a.seq - b.seq));
}

// What the request list and page show for a request: the sum of its invoiced rows.
export function requestMoney(rows) {
  const by = new Map();
  for (const r of rows) {
    const id = r.job?.request_id;
    if (!id || !r.invoice || r.amount === null) continue;
    const m = by.get(id) || { amount: 0, received: 0 };
    by.set(id, { amount: r2(m.amount + r.amount), received: r2(m.received + r.received) });
  }
  for (const m of by.values()) m.paymentStatus = m.received >= m.amount ? 'paid' : m.received > 0 ? 'partial' : 'unpaid';
  return by;
}

export function totals(rows) {
  const inv = rows.filter(r => r.invoice);
  const groups = [...new Set(inv.map(r => r.group))];
  const withAmount = groups.filter(g => g.amount !== null);
  const withProfit = inv.filter(r => r.profit !== null);
  return {
    invoiced: sum(withAmount.map(g => g.amount)),
    received: sum(groups.map(g => g.received)),
    outstanding: sum(withAmount.map(g => g.outstanding)),
    profit: sum(withProfit.map(r => r.profit)),
    profitAsEntered: sum(withProfit.map(r => r.profitAsEntered)),
    invoiceCount: groups.length,
    openCount: withAmount.filter(g => g.outstanding > 0).length,
    amountMissing: groups.length - withAmount.length,
    profitExcluded: inv.length - withProfit.length,
  };
}

// ── Statement of Account ──
// Workbook rule: Invoice receipt = Pending, Job Status = Complete, Company
// Invoice > 0. "Pending" here means money is still owed, so part-paid counts.
export const canSelect = (r) => !!r.invoice && r.amount !== null && r.outstanding > 0;
export const isPending = (r) => canSelect(r) && r.complete;

export function soaLines(rows, selected, label) {
  return rows.filter(r => canSelect(r) && selected.has(r.key)).map((r, i) => ({
    n: i + 1,
    branch: label(r.branch),
    amount: r.outstanding,           // full amount, or what is left after part payments
    invoiceNo: r.invoice.invoice_no,
    date: r.completionDate || '',
  }));
}
export const soaTotal = (lines) => sum(lines.map(l => l.amount));

// An entry typed on the Vendors tab and the list row it stands for (same vendor, branch and amount).
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
export const matchItem = (row, items) => items.find(v => !v.job_id && same(v.vendor, row.vendor) && same(v.branch_number, row.branch) && Number(v.amount) === row.cost) || null;
export const matchRow = (item, rows) => {
  const m = rows.filter(r => r.job && !r.vendorItem && r.cost > 0 && same(item.vendor, r.vendor) && same(item.branch_number, r.branch) && Number(item.amount) === r.cost);
  return m.length === 1 ? m[0] : null;
};
