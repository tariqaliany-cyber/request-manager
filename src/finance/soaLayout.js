// ── Statement of Account: one layout, two outputs ──
// Geometry (pt, Letter portrait) was measured from the "SOA" sheet of the HF
// Projects workbook printed at its own 85% scale. The live preview (SVG) and
// the PDF both draw this same list, so they cannot drift apart.
// Wording, colours, column order and sizes belong to the sheet: don't restyle.

import { soaTotal } from './calc.js';

export const PAGE_W = 612, PAGE_H = 792;
export const PER_COLUMN = 25, PER_PAGE = 50;

const BLACK = '#000000', GREY = '#666666', HEAD = '#D9EAD3';
const LEFT = 51.2, ROW0 = 258.29, ROW_H = 13.541;
// Centres / edges of # | Branch | Amount | Inv# | Date for each half
const COLS = [
  { x: 50.36,  w: 244.85, n: 59.89,  branchHead: 107.14, branch: 70.23,  amountHead: 173.16, amount: 200.48, inv: 220.1,  date: 267.06, branchMax: 80 },
  { x: 304.7,  w: 244.94, n: 314.34, branchHead: 361.58, branch: 324.67, amountHead: 427.6,  amount: 454.91, inv: 474.53, date: 521.5,  branchMax: 80 },
];

const sar = (n) => 'SAR ' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const T = (text, x, y, size, opt = {}) => ({ t: 'text', text, x, y, size, bold: false, align: 'left', color: BLACK, ...opt });

export function soaPages(lines) {
  const chunks = [];
  for (let i = 0; i < Math.max(lines.length, 1); i += PER_PAGE) chunks.push(lines.slice(i, i + PER_PAGE));
  return chunks.map((chunk, p) => {
    const d = [
      { t: 'logo', x: 370.1, y: 57.22, w: 169.1, h: 50.88 },
      T('AUTO SOA - Outstanding Invoices', LEFT, 85.49, 6.8, { bold: true, color: GREY }),
      T('STATEMENT OF ACCOUNTS (SOA)', 252.88, 117.05, 13.6, { bold: true, align: 'center' }),
      T('Client: Herfy Food Services Co.', LEFT, 147.07, 8.5, { bold: true }),
      T('Subject: Statement of accounts (SOA)', LEFT, 159.82, 8.5, { bold: true }),
      T('Dear Sir,', LEFT, 172.57, 8.5),
      T('We would like to confirm that Altasis Alistratiji Establishment has completed the required works for the', LEFT, 186.01, 8.5),
      T('Herfy branches listed below.', LEFT, 195.53, 8.5),
      T('Kindly find below the summary of completed branches and the related outstanding company invoice', LEFT, 211.5, 8.5),
      T('amounts.', LEFT, 221.02, 8.5),
    ];
    COLS.forEach((c, half) => {
      d.push({ t: 'rect', x: c.x, y: 236.3, w: c.w, h: 12.77, color: HEAD });
      const head = { bold: true, align: 'center' };
      d.push(T('#', c.n, 245.48, 7.71, head), T('Branch', c.branchHead, 245.48, 7.71, head), T('Amount', c.amountHead, 245.48, 7.71, head),
        T('Inv#', c.inv, 245.48, 7.71, head), T('Date', c.date, 245.48, 7.71, head));
      chunk.slice(half * PER_COLUMN, (half + 1) * PER_COLUMN).forEach((l, i) => {
        const y = ROW0 + i * ROW_H;
        d.push(
          T(String(l.n), c.n, y, 6.8, { align: 'center' }),
          T(l.branch, c.branch, y, 6.8, { max: c.branchMax }),
          T(sar(l.amount), c.amount, y, 6.8, { align: 'right' }),
          T(String(l.invoiceNo), c.inv, y, 6.8, { align: 'center' }),
          T(l.date, c.date, y, 6.8, { align: 'center' }),
        );
      });
    });
    if (p === chunks.length - 1) d.push(
      T('Total Company Invoice Amount: ' + sar(soaTotal(lines)), LEFT, 616.41, 8.5, { bold: true }),
      T('The jobs have been executed as required, and the job status for each listed branch is complete.', LEFT, 642.12, 7.71),
      T('We appreciate your cooperation and kindly request your support in proceeding with the required review and related', LEFT, 659.08, 7.71),
      T('documentation.', LEFT, 667.59, 7.71),
    );
    return d;
  });
}

export async function soaPdf(lines) {
  const [{ jsPDF }, A] = await Promise.all([import('jspdf'), import('./soaAssets.js')]);
  const pdf = new jsPDF({ unit: 'pt', format: [PAGE_W, PAGE_H], orientation: 'portrait', compress: true });
  pdf.addFileToVFS('soa-r.ttf', A.FONT_REGULAR); pdf.addFont('soa-r.ttf', 'SOA', 'normal');
  pdf.addFileToVFS('soa-b.ttf', A.FONT_BOLD);    pdf.addFont('soa-b.ttf', 'SOA', 'bold');
  pdf.setProperties({ title: 'Statement of Accounts (SOA)', author: 'Altasis Alistratiji Establishment' });
  soaPages(lines).forEach((page, i) => {
    if (i) pdf.addPage([PAGE_W, PAGE_H], 'portrait');
    for (const e of page) {
      if (e.t === 'logo') pdf.addImage(A.SOA_LOGO, 'PNG', e.x, e.y, e.w, e.h, 'logo', 'FAST');
      else if (e.t === 'rect') { pdf.setFillColor(e.color); pdf.rect(e.x, e.y, e.w, e.h, 'F'); }
      else {
        pdf.setFont('SOA', e.bold ? 'bold' : 'normal'); pdf.setTextColor(e.color);
        let size = e.size; pdf.setFontSize(size);
        const w = pdf.getTextWidth(e.text);
        if (e.max && w > e.max) pdf.setFontSize(size *= e.max / w);   // several branches on one invoice
        pdf.text(e.text, e.x, e.y, { align: e.align });
      }
    }
  });
  return pdf.output('blob');
}
