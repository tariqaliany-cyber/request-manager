// ── HF Projects workbook: read → plan (preview) → payload, and export ──
// Nothing here writes to the database. readProject() reads the file in the
// browser, planImport() compares it with what exists and lists questions, and
// buildPayload() turns the answered plan into rows for fin_import().

import { known, r2, VAT } from './calc.js';

const loadExcel = async () => { const m = await import('exceljs'); return m.default?.Workbook ? m.default : m; };
const norm = (s) => String(s ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

const HEADERS = {
  'branch number': 'branch', 'request date': 'requestDate', 'vendor': 'vendor', 'report number': 'report', 'invoice #': 'invoiceNo',
  'vednor invoice': 'cost', 'vendor invoice': 'cost', 'company invoice': 'amount', 'invoice receipt': 'receipt', 'job status': 'jobStatus',
  'completion date': 'completion', 'work receving': 'receiving', 'due': 'due', 'signed': 'signed', '#': 'seq',
};

const raw = (cell) => {
  const v = cell.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if (v.richText) return v.richText.map(t => t.text).join('');
    if ('result' in v || 'formula' in v || 'sharedFormula' in v) return v.result ?? null;
    if ('text' in v) return v.text;
    if ('error' in v) return null;
  }
  return v ?? null;
};
const isoDate = (v) => {
  if (v instanceof Date && !Number.isNaN(+v)) return v.toISOString().slice(0, 10);
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\d(T|$)/.test(v)) return v.slice(0, 10);
  return null;
};
const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && /^[\d,]+(\.\d+)?$/.test(v.trim()) ? Number(v.replace(/,/g, '')) : null);

export async function readProject(arrayBuffer) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(arrayBuffer);
  const ws = wb.getWorksheet('Project');
  if (!ws) throw new Error('This file has no "Project" sheet.');
  let head = 0; const col = {};
  for (let r = 1; r <= 20 && !head; r++) {
    const found = {};
    ws.getRow(r).eachCell((c, i) => { const k = HEADERS[norm(raw(c)).toLowerCase()]; if (k && !found[k]) found[k] = i; });
    if (found.branch && found.invoiceNo && found.amount) { head = r; Object.assign(col, found); }
  }
  if (!head) throw new Error('Could not find the column headings on the "Project" sheet.');
  const missing = ['requestDate', 'cost', 'receipt', 'jobStatus', 'completion', 'seq'].filter(k => !col[k]);
  if (missing.length) throw new Error('The "Project" sheet is missing columns: ' + missing.join(', '));

  const rows = [];
  for (let r = head + 1; r <= ws.rowCount; r++) {
    const cell = (k) => col[k] ? ws.getCell(r, col[k]) : null;
    const val = (k) => cell(k) ? raw(cell(k)) : null;
    const branch = norm(val('branch'));
    if (!branch) continue;
    const text = (k) => norm(val(k) instanceof Date ? isoDate(val(k)) : val(k));
    const fill = cell('invoiceNo').fill;
    const costCell = cell('cost').value;
    const row = {
      excelRow: r, seq: num(val('seq')), branch, vendor: text('vendor'), report: text('report'), invoiceRaw: text('invoiceNo'),
      cost: num(val('cost')), amount: num(val('amount')), receipt: text('receipt'), jobStatus: text('jobStatus'),
      requestDate: isoDate(val('requestDate')), completion: isoDate(val('completion')), due: isoDate(val('due')), dueRaw: text('due'),
      signed: text('signed'), receiving: text('receiving'),
      red: fill?.type === 'pattern' && fill.pattern === 'solid' && fill.fgColor?.argb === 'FFFF0000',
      yellow: fill?.type === 'pattern' && fill.pattern === 'solid' && fill.fgColor?.argb === 'FFFFFF00',
      costFormula: costCell && typeof costCell === 'object' ? (costCell.formula || costCell.sharedFormula || null) : null,
    };
    row.empty = /^herfy$/i.test(branch) && !row.requestDate && !row.invoiceRaw && row.amount === null && row.cost === null;
    rows.push(row);
  }
  return rows;
}

const branchKey = (b) => { const m = norm(b).match(/^herfy\s*(\d+)$/i); return m ? m[1] : norm(b); };
const dayDiff = (a, b) => Math.abs((new Date(a) - new Date(b)) / 864e5);
const riyadhDay = (iso) => new Date(new Date(iso).getTime() + 3 * 36e5).toISOString().slice(0, 10);
// Requests raised from Herfy tickets carry the ticket date in their text ("… | 31-08-2026").
const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';
const ticketDay = (q) => {
  const m = String(q.problem_description || '').match(/ticket\s*#\d+\s*\|\s*(\d\d)-(\d\d|[a-z]{3})-(\d{4})/i);
  if (!m) return null;
  const mm = /^\d/.test(m[2]) ? m[2] : String(MONTHS.indexOf(m[2].toLowerCase()) / 3 + 1).padStart(2, '0');
  return `${m[3]}-${mm}-${m[1]}`;
};
// True when a formula multiplies its WHOLE result by 1.15, e.g. "=(200+500)*1.15".
// "=1500+3000*1.15" is only partly with VAT, so it is not.
const wholeVat = (f) => {
  const m = String(f || '').match(/^(.*)\*1\.15$/);
  if (!m) return false;
  let depth = 0;
  for (const c of m[1]) { if (c === '(') depth++; else if (c === ')') depth--; else if ('+-'.includes(c) && depth === 0) return false; }
  return true;
};
const REQ = /REQ-[A-Z0-9-]+/i;

export function planImport(rows, { invoices, jobs, requests }, branchExists) {
  const reqById = new Map(requests.map(q => [q.id, q]));
  const doneKeys = new Set(jobs.map(j => j.import_key).filter(Boolean));
  const invByNo = new Map(invoices.map(i => [i.invoice_no, i]));
  const reqUsed = new Set(jobs.map(j => j.request_id).filter(Boolean));
  const items = [], questions = [];

  for (const r of rows.filter(x => !x.empty)) {
    const branch = branchKey(r.branch);
    const invoiceNo = /^\d+$/.test(r.invoiceRaw) && Number(r.invoiceRaw) > 0 ? r.invoiceRaw : null;
    const it = { ...r, branch, branchText: r.branch, invoiceNo, key: 'hf-project:' + (r.seq ?? 'row' + r.excelRow), notes: [], requestId: null, candidates: [], skip: false };
    it.already = doneKeys.has(it.key);

    const m = r.report.match(REQ);
    if (m) {
      const q = reqById.get(m[0]);
      if (!q) it.notes.push({ review: true, text: `${m[0]} is not in the app; imported without a link.` });
      else {
        it.requestId = q.id;
        if (branchKey(q.branch_number) !== branch) it.notes.push({ review: true, text: `The app has ${q.id} under branch ${q.branch_number}.` });
      }
    } else if (!it.already) {
      it.candidates = requests.filter(q => branchKey(q.branch_number) === branch && !reqUsed.has(q.id)).map(q => {
        const why = [];
        if (known(q.invoice_amount) && r.amount > 0 && Number(q.invoice_amount) === r2(r.amount)) why.push('same amount');
        const day = ticketDay(q);
        if (day && day === r.requestDate) why.push('same ticket date');
        else if (r.requestDate && dayDiff(riyadhDay(q.created_at), r.requestDate) <= 14) why.push('close date');
        return { id: q.id, day: day || riyadhDay(q.created_at), why };
      }).filter(c => c.why.length).sort((a, b) => (b.why[0] !== 'close date') - (a.why[0] !== 'close date'));
      if (it.candidates.length) it.notes.push({ review: true, text: 'No request number in the workbook. Possible match below; confirm it or leave it unlinked.' });
    }
    items.push(it);
  }

  // A row that names a request elsewhere in the sheet wins over a guess.
  const named = new Set(items.map(i => i.requestId).filter(Boolean));
  for (const it of items) {
    it.candidates = it.candidates.filter(c => !named.has(c.id));
    if (!it.candidates.length) it.notes = it.notes.filter(n => !n.text.startsWith('No request number'));
  }

  const fresh = items.filter(i => !i.already);
  for (const it of fresh) {
    const note = (text, review = false) => it.notes.push({ text, review });
    const paid = /^completed/i.test(it.receipt);
    if (it.yellow) note('The invoice number is yellow in the workbook. Only red is carried over.', true);
    if (it.invoiceNo) {
      if (it.amount === null) note('Invoice amount is blank; kept as unknown.', true);
      if (it.cost === null) note('Vendor cost is blank; profit is not calculated.', true);
      if (it.cost === 0) note('Vendor cost is written as 0.', true);
      if (paid && it.amount > 0) note('Marked Completed: recorded as fully received, payment date not in the workbook.');
      if (it.cost > 0 && it.amount > 0 && it.cost > it.amount) note('Vendor cost is higher than the invoice.', true);
      if (it.cost > 0 && !wholeVat(it.costFormula) && (/1\.15/.test(it.costFormula || '') || Math.abs(it.cost / (1 + VAT) - Math.round(it.cost / (1 + VAT))) > 0.005)) note('Vendor cost may not include VAT; treated as VAT-inclusive until you change it.', true);
      if (it.dueRaw && !it.due) note(`Due date "${it.dueRaw}" is not a date; left blank.`, true);
      else if (!it.due) note('No due date in the workbook.');
      const q = reqById.get(it.requestId);
      if (q && known(q.invoice_amount) && Number(q.invoice_amount) > 0 && it.amount > 0
        && !items.some(o => o.requestId === it.requestId && r2(o.amount) === Number(q.invoice_amount))) note(`The app shows ${q.invoice_amount} on this request.`, true);
    } else if (it.amount === 0) note('No invoice and amount 0: kept as a no-charge job.');
    if (it.requestDate && it.completion && it.completion < it.requestDate) note('Completion date is before the request date.', true);
    if (/^free$/i.test(it.signed)) note('Marked FREE in the workbook.');
    if (/^\d+$/.test(it.branch) && !branchExists(it.branch)) note('Branch is not in the app’s branch list.', true);

    // Same branch and date as another row, but nothing filled in: a duplicate?
    if (!it.invoiceNo && it.amount === null && !it.report) {
      const twin = items.find(o => o !== it && o.branch === it.branch && o.requestDate === it.requestDate && (o.invoiceNo || o.report));
      if (twin) questions.push({
        id: 'dup:' + it.key, title: `Row #${it.seq}: ${it.branchText}, ${it.requestDate}`,
        text: `Same branch and date as row #${twin.seq} (invoice ${twin.invoiceNo || '—'}), but empty. Is it a separate job?`,
        options: [{ v: 'skip', label: 'Duplicate, leave it out' }, { v: 'keep', label: 'Separate job, import it' }], items: [it],
      });
    }
  }

  // The same invoice number on several rows
  const groups = new Map();
  for (const it of fresh) if (it.invoiceNo) groups.set(it.invoiceNo, [...(groups.get(it.invoiceNo) || []), it]);
  for (const [no, g] of groups) {
    const exists = invByNo.get(no);
    const priced = g.filter(i => i.amount > 0);
    if (exists) g.forEach(i => i.notes.push({ review: true, text: `Invoice ${no} is already in the tracker; the job is linked to it and its total is not changed.` }));
    else if (g.length > 1 && priced.length <= 1) g.forEach(i => i.notes.push({ text: `Invoice ${no} covers rows ${g.map(x => '#' + x.seq).join(' and ')}; its total is counted once.` }));
    else if (priced.length > 1 && !priced.every(i => r2(i.amount) === r2(priced[0].amount)))
      g.forEach(i => i.notes.push({ text: `Invoice ${no} is on rows ${g.map(x => '#' + x.seq).join(' and ')}; each row keeps its own amount.` }));
    else if (priced.length > 1) {
      const total = r2(priced.reduce((s, i) => s + i.amount, 0));
      const f = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2 });
      questions.push({
        id: 'inv:' + no, title: `Invoice ${no} is on ${g.length} rows`,
        text: g.map(i => `#${i.seq} ${i.branchText}: ${f(r2(i.amount ?? 0))}`).join(' · '),
        options: [
          { v: 'once', label: `The total is repeated: ${f(r2(priced[0].amount))}` },
          { v: 'sum', label: `Each row is its own amount: ${f(total)}` },
          { v: 'skip', label: 'Not sure, leave these rows out for now' },
        ], items: g,
      });
    }
  }
  return { items, questions, ignored: rows.filter(r => r.empty).length };
}

// Applies the answers. Unanswered questions block the import.
export function resolvePlan(plan, answers) {
  const skip = new Set();
  for (const q of plan.questions) if (answers[q.id] === 'skip') q.items.forEach(i => skip.add(i.key));
  return {
    open: plan.questions.filter(q => !answers[q.id]),
    take: plan.items.filter(i => !i.already && !skip.has(i.key)),
    left: plan.items.filter(i => !i.already && skip.has(i.key)),
  };
}

export function buildPayload(plan, answers, links, existingInvoices, uuid = () => crypto.randomUUID()) {
  const { take } = resolvePlan(plan, answers);
  const ids = new Map(existingInvoices.map(i => [i.invoice_no, i.id]));
  const out = { invoices: [], jobs: [], payments: [] };
  const groups = new Map();
  for (const it of take) if (it.invoiceNo && !ids.has(it.invoiceNo)) groups.set(it.invoiceNo, [...(groups.get(it.invoiceNo) || []), it]);
  for (const [no, g] of groups) {
    const id = uuid(); ids.set(no, id);
    const amounts = g.map(i => i.amount).filter(a => a !== null);
    const amount = !amounts.length ? null : answers['inv:' + no] === 'once' ? r2(Math.max(...amounts)) : r2(amounts.reduce((s, a) => s + a, 0));
    const main = g.find(i => i.amount > 0) || g[0];
    out.invoices.push({ id, invoice_no: no, amount, due_date: main.due, red_flag: g.some(i => i.red), notes: null });
    const paidRows = g.filter(i => /^completed/i.test(i.receipt) && i.amount > 0);
    const paid = answers['inv:' + no] === 'once' && paidRows.length ? amount : r2(paidRows.reduce((s, i) => s + r2(i.amount), 0));
    if (paid > 0) out.payments.push({
      id: uuid(), invoice_id: id, amount: paid, paid_on: null,
      notes: 'Marked "Completed" in the workbook; payment date not recorded.', import_key: main.key + ':payment',
    });
  }
  const mainOf = (it) => { const g = groups.get(it.invoiceNo); return g && (g.find(i => i.amount > 0) || g[0]); };
  const shared = (it) => (groups.get(it.invoiceNo)?.length || 0) > 1;
  for (const it of take) out.jobs.push({
    id: uuid(), seq: it.seq, invoice_id: it.invoiceNo ? ids.get(it.invoiceNo) : null,
    request_id: it.requestId || links[it.key] || null,
    branch_number: it.branch, request_date: it.requestDate, completion_date: it.completion,
    job_status: /^complete/i.test(it.jobStatus) ? 'complete' : null,
    vendor: it.vendor || null, report_number: it.report && it.report !== '-' ? it.report : null,
    vendor_cost: it.cost === null ? null : r2(it.cost), vendor_cost_vat: 'included',
    // Total repeated on every row: only the first row carries it
    amount: it.amount === null || (answers['inv:' + it.invoiceNo] === 'once' && mainOf(it) !== it) ? null : r2(it.amount),
    work_receiving: it.receiving || null, signed: it.signed || null,
    due_date: shared(it) || !it.invoiceNo ? it.due : null, red_flag: shared(it) ? it.red : null,
    notes: null, import_key: it.key,
    source: { row: it.excelRow, seq: it.seq, branch: it.branchText, request_date: it.requestDate, vendor: it.vendor, report: it.report, invoice: it.invoiceRaw,
      vendor_cost: it.cost, vendor_cost_formula: it.costFormula, amount: it.amount, receipt: it.receipt, job_status: it.jobStatus, completion: it.completion,
      due: it.dueRaw, signed: it.signed, work_receiving: it.receiving, red: it.red },
  });
  return out;
}

// ── Export ── (first 18 columns are the workbook's own, in its order)
export async function exportWorkbook(rows, label, statusName, mapUrl = () => null) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Project', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
  ws.columns = [
    ['#', 6], ['Branch Number', 18], ['Request Date', 14], ['Vendor', 14], ['Location', 11], ['Report number', 22], ['Invoice #', 11], ['Vendor invoice', 17],
    ['Company Invoice', 17], ['Invoice receipt', 18], ['Job Status', 13], ['Completion Date', 16], ['Profit', 16], ['30%', 15], ['70%', 15], ['Work Receiving', 15], ['Due', 13], ['Signed', 13],
    ['Visit #', 12], ['PR number', 14], ['PO number', 14], ['Received', 16], ['Outstanding', 16], ['Profit excl. VAT', 16], ['Vendor invoice VAT', 13], ['Request ID', 22], ['Notes', 24], ['Vendor paid', 13],
  ].map(([header, width]) => ({ header, width }));
  const date = (d) => d ? new Date(d + 'T00:00:00Z') : null;
  for (const r of rows) {
    const j = r.job || {}, no = r.invoice?.invoice_no, url = mapUrl(r.branch);
    const x = ws.addRow([
      j.seq, label(r.branch), date(r.requestDate), j.vendor, url ? { text: 'Open Map', hyperlink: url } : null, r.report || null, no && /^\d+$/.test(no) ? Number(no) : no,
      r.cost, r.amount, statusName(r.status), r.complete ? 'Complete' : null, date(r.completionDate), null, null, null, j.work_receiving, date(r.dueDate), j.signed,
      r.visit || null, r.invoice?.pr_number, r.invoice?.po_number, r.invoice ? r.received : null, null, r.profit,
      r.cost !== null ? (j.vendor_cost_vat === 'none' ? 'No VAT' : 'Included') : null, j.request_id, [j.notes, r.invoice?.notes].filter(Boolean).join(' · ') || null, !r.vendorItem ? null : r.vendorDue ? 'Not paid' : 'Paid',
    ]);
    const n = x.number;
    if (r.profitAsEntered !== null) {
      x.getCell(13).value = { formula: `I${n}-H${n}`, result: r.profitAsEntered };
      x.getCell(14).value = { formula: `M${n}*0.3`, result: r2(r.profitAsEntered * 3 / 10) };
      x.getCell(15).value = { formula: `M${n}*0.7`, result: r2(r.profitAsEntered * 7 / 10) };
    }
    if (r.invoice && r.amount !== null) x.getCell(23).value = { formula: `I${n}-V${n}`, result: r.outstanding };
    if (r.red) x.getCell(7).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } };
  }
  const last = ws.rowCount;
  const tot = ws.addRow([]); tot.getCell(2).value = 'Total';
  for (const [c, k] of [['I', 'amount'], ['V', 'received'], ['W', 'outstanding'], ['X', 'profit']])
    ws.getCell(`${c}${tot.number}`).value = { formula: `SUM(${c}2:${c}${last})`, result: r2(rows.filter(r => r.invoice).reduce((s, r) => s + (r[k] ?? 0), 0)) };
  tot.font = { bold: true };
  [8, 9, 13, 14, 15, 22, 23, 24].forEach(c => { ws.getColumn(c).numFmt = '"SAR" #,##0.00'; });
  ws.getColumn(3).numFmt = 'd-mmm'; ws.getColumn(12).numFmt = 'dd-mmm-yy'; ws.getColumn(17).numFmt = 'd-mmm-yy';
  ws.autoFilter = { from: 'A1', to: `AB${last}` };

  const wp = wb.addWorksheet('Payments', { views: [{ state: 'frozen', ySplit: 1 }] });
  wp.columns = [['Invoice #', 10], ['Amount', 14], ['Paid on', 13], ['Reference', 20], ['Notes', 50]].map(([header, width]) => ({ header, width }));
  for (const g of new Set(rows.map(r => r.group))) for (const p of g.payments) wp.addRow([g.invoice.invoice_no, Number(p.amount), date(p.paid_on), p.reference, p.notes]);
  wp.getColumn(2).numFmt = '#,##0.00'; wp.getColumn(3).numFmt = 'yyyy-mm-dd';
  for (const s of [ws, wp]) {
    s.getRow(1).font = { bold: true, color: { argb: 'FF3D3A35' } };
    s.getRow(1).alignment = { wrapText: true, vertical: 'middle' };
    s.getRow(1).eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3ECE1' } }; });
  }
  return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
