import { useState } from 'react';
import { branchLabel, BRANCHES } from '../branchData';
import { Modal, SignSelect, StatusSelect } from '../views/FinancialTracker';
import { STATUS } from '../storage';
import { fromRequest, money, sar, known, parseMoney, addDays, VAT } from './calc';

// Everything about one invoice (or one job not invoiced yet). Each field saves on leaving it.
export default function InvoiceEditor({ row: openRow, pickStatus, onOpenRequest, setAmount, setOnRow, requests, onClose, update, insert, remove, setInvoiceNo, inline, top }) {
  const row = openRow.group;                 // the whole invoice, whichever of its rows was opened
  const inv = row.invoice, shared = row.jobs.length > 1;
  const saveInv = (patch) => update('invoice', inv.id, patch);
  return (
    <Frame inline={inline} title={inv ? `Invoice ${inv.invoice_no}` : `${row.branches.map(b => branchLabel(b)).join(', ')}: not invoiced`} onClose={onClose}>
      <div className="ft-ed-top"><StatusSelect r={openRow} onPick={pickStatus} />{top}{inv && <span>Outstanding <b>{sar(row.outstanding)}</b></span>}</div>

      <section>
        <h3>Invoice</h3>
        <div className="ft-grid">
          <Field label="Invoice number" value={inv?.invoice_no} onSave={v => shared ? (v ? saveInv({ invoice_no: v }) : false) : setInvoiceNo(openRow, v || '')} />
          {inv && <>
            {shared ? <div className="ft-field"><span>Total incl. VAT (sum of its jobs)</span><b className="ft-ro">{money(row.amount)}</b></div>
              : <Field label="Amount incl. VAT (SAR)" type="money" value={row.amount} onSave={v => setAmount(openRow, v)} />}
            <Field label="PR number" value={inv.pr_number} onSave={v => saveInv({ pr_number: v })} />
            <Field label="PO number" value={inv.po_number} onSave={v => saveInv({ po_number: v })} />
            <Field label={shared ? `Due date, row #${openRow.job.seq ?? ''}` : 'Due date'} type="date" value={openRow.dueDate} onSave={v => setOnRow(openRow, { due_date: v })} />
            <label className="ft-check ft-redtoggle"><input type="checkbox" checked={openRow.red} onChange={e => setOnRow(openRow, { red_flag: e.target.checked })} /> Red highlight</label>
          </>}
        </div>
        {inv && !openRow.dueDate && openRow.completionDate && <button className="ft-link" onClick={() => setOnRow(openRow, { due_date: addDays(openRow.completionDate, 30) })}>Set due date to completion + 30 days ({addDays(openRow.completionDate, 30)})</button>}
        {!inv && <p className="ft-hint">Enter a number to create the invoice. Using an existing number links this job to that invoice.</p>}
        {inv && <Field label="Notes" value={inv.notes} onSave={v => saveInv({ notes: v })} />}
      </section>

      {inv && <Payments row={row} update={update} insert={insert} remove={remove} />}

      <section>
        <h3>{row.jobs.length > 1 ? `Jobs on this invoice (${row.jobs.length})` : 'Job'}</h3>
        {row.jobs.map(j => <Job key={j.id} j={j} onOpenRequest={onOpenRequest} multi={shared} saveAmount={v => setAmount({ ...openRow, job: j }, v)} requests={requests} update={update} remove={remove} hasInvoice={!!inv} />)}
        {!row.jobs.length && <p className="ft-hint">No job is linked to this invoice.</p>}
      </section>

      {inv && known(row.profit) && (
        <section><h3>Gross profit, excluding VAT</h3>
          <div className="ft-sum">
            <span>Invoice {money(row.amount)} ÷ {1 + Number(inv.vat_rate ?? VAT)}</span><b>{money(row.amount / (1 + Number(inv.vat_rate ?? VAT)))}</b>
            <span>Vendor cost without VAT</span><b>− {money(row.amount / (1 + Number(inv.vat_rate ?? VAT)) - row.profit)}</b>
            <span>Gross profit</span><b className={row.profit < 0 ? 'neg' : ''}>{money(row.profit)}</b>
          </div></section>
      )}
      {inv && !known(row.profit) && <p className="ft-hint">Gross profit needs both the invoice amount and every vendor cost.</p>}
      {inv && !row.payments.length && <Danger label="Remove invoice" text="The job stays and goes back to Not Invoiced." onYes={async () => { if (await remove('invoice', inv.id)) onClose(); }} />}
    </Frame>
  );
}

// A side panel in the tracker, or part of the page inside a maintenance request.
function Frame({ inline, title, onClose, children }) {
  if (!inline) return <Modal side title={title} onClose={onClose}>{children}</Modal>;
  return <div className="ft-modal ft-inline" role="group" aria-label={title}><div className="ft-modal-b">{children}</div></div>;
}

function Payments({ row, update, insert, remove }) {
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [reference, setRef] = useState('');
  const [err, setErr] = useState('');
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState(false);
  const add = async () => {
    if (adding) return;
    const n = parseMoney(amount);
    if (!n) return setErr('Enter the amount received.');
    if (known(row.outstanding) && n > row.outstanding && !over) { setOver(true); return setErr(`That is more than the ${money(row.outstanding)} outstanding. Press Add again to record it anyway.`); }
    setAdding(true);
    const ok = await insert('payment', { invoice_id: row.invoice.id, amount: n, paid_on: paidOn || null, reference: reference.trim() || null });
    setAdding(false);
    if (ok) { setAmount(''); setRef(''); setErr(''); setOver(false); }
  };
  return (
    <section>
      <h3>Payments <span>{money(row.received)} of {money(row.amount)}</span></h3>
      {row.payments.map(p => (
        <div key={p.id} className="ft-pay">
          <div><b>{money(p.amount)}</b> <input type="date" className="ft-paydate" aria-label="Date received" value={p.paid_on || ''} onChange={e => update('payment', p.id, { paid_on: e.target.value || null })} />{!p.paid_on && <span> Date not recorded</span>}{p.reference && <span> · {p.reference}</span>}{p.job_id && row.jobs.length > 1 && <span> · row #{row.jobs.find(j => j.id === p.job_id)?.seq}</span>}{p.notes && <small>{p.notes}</small>}</div>
          <Danger label="Remove" text="Remove this payment?" onYes={() => remove('payment', p.id)} mini />
        </div>
      ))}
      {row.outstanding !== 0 && <>
        <div className="ft-grid ft-payadd">
          <label className="ft-field"><span>Amount received</span><input inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setErr(''); setOver(false); }} /></label>
          <label className="ft-field"><span>Date received</span><input type="date" value={paidOn} onChange={e => setPaidOn(e.target.value)} /></label>
          <label className="ft-field"><span>Reference (optional)</span><input value={reference} onChange={e => setRef(e.target.value)} /></label>
          <button className="ft-btn ft-primary" onClick={add} disabled={adding}>{adding ? 'Saving…' : 'Add payment'}</button>
        </div>
        {row.outstanding > 0 && <button className="ft-link" onClick={() => setAmount(String(row.outstanding))}>Use full balance ({money(row.outstanding)})</button>}
      </>}
      {err && <p className="ft-warn">{err}</p>}
    </section>
  );
}

function Job({ j, onOpenRequest, multi, saveAmount, requests, update, remove, hasInvoice }) {
  const save = (patch) => update('job', j.id, patch);
  const live = fromRequest(j), q = j.request;
  const branch = branchLabel(j.branch_number);
  const options = requests.filter(q => q.branch_number === j.branch_number || q.id === j.request_id);
  return (
    <div className="ft-job">
      {multi && <div className="ft-job-h"><b>{j.seq ? `#${j.seq} ` : ''}{branch}</b>{known(j.amount) && Number(j.amount) === 0 && <span>No charge</span>}</div>}
      <div className="ft-grid">
        <Field label="Branch" value={j.branch_number} list="ft-branches" onSave={v => v ? save({ branch_number: v.replace(/^herfy\s*/i, '') }) : false} />
        <label className="ft-field"><span>Work receiving</span><SignSelect plain value={j.work_receiving} label="Work receiving" onSave={v => save({ work_receiving: v })} /></label>
        <Field label="Visit number" value={j.visit_no} onSave={v => save({ visit_no: v })} />
        <Field label="Vendor" value={j.vendor} onSave={v => save({ vendor: v })} />
        <Field label="Request date" type="date" value={j.request_date} onSave={v => save({ request_date: v })} />
        <Field label="Completion date" type="date" value={live.completionDate} onSave={v => save({ completion_date: v })} />
        <Field label="Service report number" value={j.report_number} onSave={v => save({ report_number: v })} />
        {multi && <Field label="Amount incl. VAT (SAR)" type="money" value={j.amount} onSave={saveAmount} />}
        <Field label="Vendor cost (SAR)" type="money" value={j.vendor_cost} onSave={v => save({ vendor_cost: v })} />
        <label className="ft-field"><span>VAT in vendor cost</span>
          <select value={j.vendor_cost_vat} onChange={e => save({ vendor_cost_vat: e.target.value })}><option value="included">15% included</option><option value="none">Vendor charged no VAT</option></select></label>
        <label className="ft-field"><span>Maintenance request</span>
          <select value={j.request_id || ''} onChange={e => save({ request_id: e.target.value || null })}>
            <option value="">Not linked</option>
            {options.map(q => <option key={q.id} value={q.id}>{q.created_at.slice(0, 10)} · {(q.problem_description || q.id).slice(0, 40)}</option>)}
          </select></label>
      </div>
      <label className="ft-check"><input type="checkbox" checked={live.complete} disabled={live.closedByRequest} onChange={e => save({ job_status: e.target.checked ? 'complete' : null })} /> Job complete{live.closedByRequest ? ' (its request is closed)' : ''}</label>
      {q && <div className="ft-reqline"><span>Request: <b>{STATUS[q.status]?.en || q.status}</b>{q.closed_on ? `, closed ${q.closed_on}` : ''}</span>{onOpenRequest && <button className="ft-btn" onClick={() => onOpenRequest(q.id)}>Open request</button>}</div>}
      {!q && !live.complete && <p className="ft-hint">Choose the maintenance request above. Its closing date will then fill in by itself.</p>}
      {j.notes && <p className="ft-hint">{j.notes}</p>}
      <div className="ft-job-a">
        {hasInvoice && multi && <button className="ft-link" onClick={() => save({ invoice_id: null })}>Unlink from invoice</button>}
        {!hasInvoice && <Danger label="Remove job" text="Removes it from the tracker only. The maintenance request is not affected." onYes={() => remove('job', j.id)} />}
      </div>
      <datalist id="ft-branches">{BRANCHES.map(b => <option key={b.num} value={b.num}>{b.label}</option>)}</datalist>
    </div>
  );
}

function Field({ label, value, type = 'text', onSave, list }) {
  const [text, setText] = useState(null);     // null = showing the saved value
  const [bad, setBad] = useState(false);
  const commit = async () => {
    if (text === null || text === String(value ?? '')) return setText(null);
    let v = type === 'text' ? text.trim() || null : text || null;
    if (type === 'money') { v = parseMoney(text); if (v === undefined) return setBad(true); }
    setBad(false); await onSave(v); setText(null);
  };
  return (
    <label className="ft-field"><span>{label}</span>
      <input type={type === 'date' ? 'date' : 'text'} inputMode={type === 'money' ? 'decimal' : undefined} list={list} className={bad ? 'bad' : ''} aria-invalid={bad}
        value={text ?? value ?? ''} onChange={e => { setText(e.target.value); setBad(false); }} onBlur={commit} onKeyDown={e => e.key === 'Enter' && e.target.blur()} />
      {bad && <small>Enter a number, for example 1250.50</small>}
    </label>
  );
}

function Danger({ label, text, onYes, mini }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button className={`ft-link danger ${mini ? 'mini' : ''}`} onClick={() => setAsk(true)}>{label}</button>;
  return <div className="ft-danger"><span>{text}</span><button className="ft-btn" onClick={() => setAsk(false)}>Cancel</button><button className="ft-btn ft-red" onClick={onYes}>{label}</button></div>;
}
