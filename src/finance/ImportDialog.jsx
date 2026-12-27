import { useMemo, useState } from 'react';
import { Modal } from '../views/FinancialTracker';
import { readProject, planImport, resolvePlan, buildPayload } from './workbook';
import { buildRows, totals, money, r2 } from './calc';

// Choose file → review → import. Nothing is saved until the last button, and then all of it or none of it.
export default function ImportDialog({ data, branchExists, store, onClose, onDone }) {
  const [rows, setRows] = useState(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState({});
  const [links, setLinks] = useState({});
  const [view, setView] = useState('review');

  const plan = useMemo(() => rows && planImport(rows, data, branchExists), [rows, data, branchExists]);
  const res = useMemo(() => plan && resolvePlan(plan, answers), [plan, answers]);
  const payload = useMemo(() => plan && buildPayload(plan, answers, links, data.invoices), [plan, answers, links, data]);
  const t = useMemo(() => payload && totals(buildRows(payload)), [payload]);

  const choose = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    setErr(''); setBusy(true); setName(f.name);
    try { setRows(await readProject(await f.arrayBuffer())); } catch (x) { setErr(x.message || 'Could not read this file.'); }
    setBusy(false);
  };
  const commit = async () => {
    setBusy(true); setErr('');
    try { onDone(await store.importAll(payload)); } catch (x) { setErr(`Nothing was imported. ${x.message}`); setBusy(false); }
  };

  if (!plan) return (
    <Modal title="Import HF Projects workbook" onClose={onClose} small>
      <p>Choose the workbook. You will see every row before anything is saved.</p>
      <label className="ft-file"><input type="file" accept=".xlsm,.xlsx" onChange={choose} disabled={busy} />{busy ? `Reading ${name}…` : 'Choose Excel file'}</label>
      {err && <p className="ft-warn">{err}</p>}
    </Modal>
  );

  const already = plan.items.filter(i => i.already);
  const review = res.take.filter(i => i.notes.some(n => n.review));
  const clear = res.take.filter(i => !i.requestId && i.candidates.filter(c => c.why[0] !== 'close date').length === 1);
  const unaccepted = clear.filter(i => !links[i.key]);
  const sheetTotal = r2(plan.items.reduce((s, i) => s + (i.amount || 0), 0));
  const list = view === 'review' ? review : view === 'all' ? plan.items : already;

  return (
    <Modal title="Review before importing" onClose={onClose}>
      <div className="ft-imp-sum">
        <div><b>{payload.jobs.length}</b>jobs to add</div><div><b>{payload.invoices.length}</b>invoices to add</div><div><b>{payload.payments.length}</b>marked received</div><div><b>{already.length}</b>already here</div><div><b>{plan.ignored}</b>empty rows ignored</div>
      </div>
      <div className="ft-sum">
        <span>Invoiced, whole sheet</span><b>{money(sheetTotal)}</b>
        <span>Invoiced, this import</span><b>{money(t.invoiced)}</b>
        <span>Received, this import</span><b>{money(t.received)}</b>
        <span>Outstanding, this import</span><b>{money(t.outstanding)}</b>
      </div>

      {plan.questions.length > 0 && <section><h3>Your decision needed</h3>
        {plan.questions.map(q => (
          <fieldset key={q.id} className={`ft-q ${answers[q.id] ? 'done' : ''}`}><legend>{q.title}</legend><p>{q.text}</p>
            {q.options.map(o => <label key={o.v} className="ft-check"><input type="radio" name={q.id} checked={answers[q.id] === o.v} onChange={() => setAnswers(a => ({ ...a, [q.id]: o.v }))} /> {o.label}</label>)}
          </fieldset>
        ))}</section>}

      {clear.length > 0 && <section><h3>Rows without a request number</h3>
        <p className="ft-hint">{clear.length} rows have one request with the same amount or the same Herfy ticket date. Accept them together, or choose row by row below. Anything you leave stays unlinked.</p>
        <button className="ft-btn" disabled={!unaccepted.length} onClick={() => setLinks(l => ({ ...l, ...Object.fromEntries(unaccepted.map(i => [i.key, i.candidates[0].id])) }))}>{unaccepted.length ? `Accept ${unaccepted.length} matches` : 'Matches accepted'}</button>
      </section>}

      <section>
        <div className="ft-tabs"><button aria-selected={view === 'review'} onClick={() => setView('review')}>To check ({review.length})</button><button aria-selected={view === 'all'} onClick={() => setView('all')}>All rows ({plan.items.length})</button></div>
        <div className="ft-imp-rows">
          {list.map(i => (
            <div key={i.key} className="ft-imp-row">
              <div className="ft-imp-main"><b>#{i.seq} {i.branchText}</b><span>{i.invoiceNo ? `Invoice ${i.invoiceNo}` : 'No invoice'}</span><span>{i.amount === null ? 'Amount blank' : money(i.amount)}</span><span>{i.requestId || ''}</span>
                {i.already && <em>Already imported</em>}{res.left.includes(i) && <em>Left out</em>}</div>
              {i.notes.length > 0 && <ul>{i.notes.map((n, k) => <li key={k} className={n.review ? 'rev' : ''}>{n.text}</li>)}</ul>}
              {!i.already && !i.requestId && i.candidates.length > 0 && (
                <select value={links[i.key] || ''} onChange={e => setLinks(l => ({ ...l, [i.key]: e.target.value }))} aria-label={`Request for row ${i.seq}`}>
                  <option value="">Leave unlinked</option>{i.candidates.map(c => <option key={c.id} value={c.id}>{c.day} · {c.id} ({c.why.join(', ')})</option>)}
                </select>)}
            </div>
          ))}
        </div>
      </section>
      {err && <p className="ft-warn">{err}</p>}
      <div className="ft-foot">
        <button className="ft-btn" onClick={onClose}>Cancel</button>
        <button className="ft-btn ft-primary" disabled={busy || res.open.length > 0 || !payload.jobs.length} onClick={commit}>
          {busy ? 'Importing…' : res.open.length ? `Answer ${res.open.length} question${res.open.length > 1 ? 's' : ''} first` : payload.jobs.length ? `Import ${payload.jobs.length} jobs` : 'Nothing new to import'}</button>
      </div>
    </Modal>
  );
}
