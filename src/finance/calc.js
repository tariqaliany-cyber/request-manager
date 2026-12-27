// ── Financial Tracker: every calculation in one place (pure functions) ──
// Rules:
//  • A missing amount is `null` and stays unknown; it is never counted as 0.
//  • Invoice amounts include VAT, as in the HF Projects workbook.
//  • Gross profit is worked out WITHOUT VAT on both sides. A vendor cost is
//    VAT-inclusive unless the job says the vendor charged no VAT.
//  • One invoice = one total, however many jobs or requests it covers.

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

// Jobs marked 0 on an invoice (e.g. "FREE") don't set its statement date/branch.
const pricedJobs = (jobs) => {
  const p = jobs.filter(j => !(known(j.amount) && Number(j.amount) === 0));
  return p.length ? p : jobs;
};

function makeRow(invoice, jobs, payments) {
  const amount = invoice ? (known(invoice.amount) ? Number(invoice.amount) : null) : null;
  const received = sum(payments.map(p => p.amount));
  const outstanding = amount === null ? null : r2(amount - received);
  const costMissing = jobs.some(j => !known(j.vendor_cost));
  const cost = !jobs.length || costMissing ? null : sum(jobs.map(j => j.vendor_cost));
  const vat = invoice && known(invoice.vat_rate) ? Number(invoice.vat_rate) : VAT;
  const canProfit = amount !== null && cost !== null;
  const priced = pricedJobs(jobs);
  return {
    key: invoice ? 'i:' + invoice.id : 'j:' + jobs[0].id,
    invoice, jobs, payments, amount, received, outstanding, cost, costMissing,
    profit: canProfit ? r2(amount / (1 + vat) - jobs.reduce((s, j) => s + netCost(j), 0)) : null,
    profitAsEntered: canProfit ? r2(amount - cost) : null,      // the workbook's own "Profit" column
    status: invoiceStatus(invoice, received, amount),
    noCharge: !invoice && jobs.every(j => known(j.amount) && Number(j.amount) === 0),
    complete: jobs.length > 0 && priced.every(j => j.job_status === 'complete'),
    seq: Math.min(...(priced.length ? priced : [{ seq: Infinity }]).map(j => j.seq ?? Infinity)),
    branches: uniq(jobs.map(j => j.branch_number)),
    soaBranches: uniq(priced.map(j => j.branch_number)),
    vendors: uniq(jobs.map(j => j.vendor)),
    reports: uniq(jobs.map(j => j.report_number || j.request_id)),
    requestDate: minOf(jobs.map(j => j.request_date)),
    completionDate: maxOf(priced.map(j => j.completion_date)),
    dueDate: invoice?.due_date || null,
  };
}

export function buildRows({ invoices, jobs, payments }) {
  const jobsBy = new Map(), paysBy = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  const loose = [];
  for (const j of jobs) j.invoice_id ? push(jobsBy, j.invoice_id, j) : loose.push(j);
  for (const p of payments) push(paysBy, p.invoice_id, p);
  const bySeq = (a, b) => (a.seq ?? 1e9) - (b.seq ?? 1e9);
  return [
    ...invoices.map(i => makeRow(i, (jobsBy.get(i.id) || []).sort(bySeq), paysBy.get(i.id) || [])),
    ...loose.map(j => makeRow(null, [j], [])),
  ].sort((a, b) => (a.seq === b.seq ? 0 : a.seq - b.seq));
}

export function totals(rows) {
  const inv = rows.filter(r => r.invoice);
  const withAmount = inv.filter(r => r.amount !== null);
  const withProfit = inv.filter(r => r.profit !== null);
  return {
    invoiced: sum(withAmount.map(r => r.amount)),
    received: sum(inv.map(r => r.received)),
    outstanding: sum(withAmount.map(r => r.outstanding)),
    profit: sum(withProfit.map(r => r.profit)),
    profitAsEntered: sum(withProfit.map(r => r.profitAsEntered)),
    invoiceCount: inv.length,
    openCount: withAmount.filter(r => r.outstanding > 0).length,
    amountMissing: inv.length - withAmount.length,
    profitExcluded: inv.length - withProfit.length,
  };
}

// ── Statement of Account ──
// Workbook rule: Invoice receipt = Pending, Job Status = Complete, Company
// Invoice > 0. "Pending" here means money is still owed, so part-paid counts.
export const canSelect = (r) => !!r.invoice && r.amount !== null && r.outstanding > 0;
export const isPending = (r) => canSelect(r) && r.complete;

export function soaLines(rows, selected, label) {
  return rows.filter(r => canSelect(r) && selected.has(r.invoice.id)).map((r, i) => ({
    n: i + 1,
    branch: r.soaBranches.map(label).join(', '),
    amount: r.outstanding,           // full amount, or what is left after part payments
    invoiceNo: r.invoice.invoice_no,
    date: r.completionDate || '',
  }));
}
export const soaTotal = (lines) => sum(lines.map(l => l.amount));
