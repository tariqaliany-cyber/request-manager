import { useMemo, useState } from 'react';
import { branchLabel, BRANCHES } from '../branchData';
import { Modal } from '../views/FinancialTracker';
import { matchRow, known, money, sar, parseMoney, r2 } from './calc';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const sum = (list) => r2(list.reduce((s, x) => s + Number(x.amount), 0));
const branchNo = (t) => t.replace(/^\s*herfy\s*/i, '').trim();

// What each vendor is still to be paid: one line per branch, ticked off when transferred.
export default function VendorDues({ items, rows, insert, update, remove, say }) {
  const [vendor, setVendor] = useState('');
  const [branch, setBranch] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [pick, setPick] = useState(new Set());       // entries ticked for transfer
  const [dialog, setDialog] = useState(null);        // {pull: vendor} | {transfer: vendor, list} | {edit: item}
  const [busy, setBusy] = useState(false);

  const names = useMemo(() => {
    const m = new Map();
    for (const n of [...items.map(i => i.vendor), ...rows.map(r => r.vendor)]) if (n && !m.has(n.toLowerCase())) m.set(n.toLowerCase(), n);
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  }, [items, rows]);
  const sameName = (t) => names.find(n => n.toLowerCase() === t.trim().toLowerCase()) || t.trim();
  const groups = useMemo(() => {
    const m = new Map();
    for (const i of items) m.set(i.vendor, [...(m.get(i.vendor) || []), i]);
    return [...m].map(([name, list]) => ({ name, owed: list.filter(i => !i.transferred), done: list.filter(i => i.transferred) }))
      .sort((a, b) => sum(b.owed) - sum(a.owed) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  }, [items]);
  const used = new Set(items.map(i => i.job_id).filter(Boolean));
  const rowOf = new Map(rows.filter(r => r.job).map(r => [r.job.id, r]));

  const add = async () => {
    const n = parseMoney(amount);
    if (!vendor.trim()) return say('Choose or type the vendor.', true);
    if (!branchNo(branch)) return say('Enter the branch number.', true);
    if (!n) return say('Enter the amount, for example 1250.50', true);
    setBusy(true);
    const name = sameName(vendor);
    const item = { vendor: name, branch_number: branchNo(branch), amount: n, notes: note.trim() || null };
    const match = matchRow(item, rows);               // the one list row this stands for turns red
    if (await insert('vendor_item', { ...item, job_id: match?.job.id || null })) { setVendor(name); setBranch(''); setAmount(''); setNote(''); document.getElementById('ft-v-branch')?.focus(); }
    setBusy(false);
  };
  const toggle = (id) => setPick(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const transfer = async (list, date) => {
    setBusy(true);
    let ok = true;
    for (const i of list) if (!await update('vendor_item', i.id, { transferred: true, transferred_on: date || null })) { ok = false; break; }
    setBusy(false);
    if (ok) { setPick(new Set()); setDialog(null); say(`${money(sum(list))} marked as transferred`); }
  };
  const visit = (i) => { const r = i.job_id && rowOf.get(i.job_id); return r ? r.visit : ''; };

  return (
    <div className="ft-vend">
      <form className="ft-vadd" onSubmit={e => { e.preventDefault(); add(); }}>
        <label className="ft-field"><span>Vendor</span><input list="ft-v-names" value={vendor} onChange={e => setVendor(e.target.value)} /></label>
        <label className="ft-field"><span>Branch number</span><input id="ft-v-branch" list="ft-v-branches" value={branch} onChange={e => setBranch(e.target.value)} /></label>
        <label className="ft-field"><span>Amount owed (SAR)</span><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="ft-field"><span>Note (optional)</span><input value={note} onChange={e => setNote(e.target.value)} /></label>
        <button className="ft-btn ft-primary" disabled={busy}>Add</button>
        <datalist id="ft-v-names">{names.map(n => <option key={n} value={n} />)}</datalist>
        <datalist id="ft-v-branches">{BRANCHES.map(b => <option key={b.num} value={b.num}>{b.label}</option>)}</datalist>
      </form>
      <div className="ft-vtop"><span>Total to transfer <b>{sar(sum(items.filter(i => !i.transferred)))}</b></span>
        <button className="ft-btn" onClick={() => setDialog({ pull: vendor.trim() ? sameName(vendor) : '' })}>Add from the invoice list</button></div>

      {!groups.length && <div className="ft-empty"><b>No vendor amounts yet</b><p>Add a vendor, the branch number and what he is owed. You can also bring vendor costs in from the invoice list.</p></div>}
      <div className="ft-vgrid">
        {groups.map(g => {
          const ticked = g.owed.filter(i => pick.has(i.id)), list = ticked.length ? ticked : g.owed;
          return (
            <section key={g.name} className="ft-vcard" aria-label={g.name}>
              <header><h3>{g.name}</h3><div><em>To transfer</em><b>{sar(sum(g.owed))}</b></div></header>
              {g.owed.map(i => (
                <div key={i.id} className="ft-vrow">
                  <input type="checkbox" checked={pick.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select ${branchLabel(i.branch_number)} ${money(i.amount)}`} />
                  <button onClick={() => setDialog({ edit: i })} aria-label={`Edit ${branchLabel(i.branch_number)}`}><span><b>{branchLabel(i.branch_number)}</b>{visit(i) && <small>Visit {visit(i)}</small>}{i.notes && <small dir="auto">{i.notes}</small>}</span><span>{money(i.amount)}</span></button>
                </div>
              ))}
              {g.owed.length > 0
                ? <button className="ft-btn ft-primary ft-wide" onClick={() => setDialog({ transfer: g.name, list })}>{ticked.length ? `Mark ${ticked.length} transferred · ${money(sum(ticked))}` : `Mark all transferred · ${money(sum(g.owed))}`}</button>
                : <p className="ft-hint">Nothing left to transfer.</p>}
              {g.done.length > 0 && (
                <details><summary>Transferred: {money(sum(g.done))}</summary>
                  {[...g.done].sort((a, b) => (b.transferred_on || '').localeCompare(a.transferred_on || '')).map(i => (
                    <div key={i.id} className="ft-vdone"><span>{branchLabel(i.branch_number)}<small>{i.transferred_on || 'No date'}</small></span><span>{money(i.amount)}</span>
                      <button className="ft-link" onClick={() => update('vendor_item', i.id, { transferred: false, transferred_on: null })}>Undo</button></div>
                  ))}</details>)}
            </section>
          );
        })}
      </div>

      {dialog?.edit && <EditItem item={dialog.edit} names={names} sameName={sameName} onClose={() => setDialog(null)} say={say}
        onSave={async p => { if (await update('vendor_item', dialog.edit.id, p)) setDialog(null); }} onRemove={async () => { if (await remove('vendor_item', dialog.edit.id)) setDialog(null); }} />}
      {dialog?.list && <Transfer name={dialog.transfer} list={dialog.list} busy={busy} onClose={() => setDialog(null)} onYes={d => transfer(dialog.list, d)} />}
      {dialog && 'pull' in dialog && <Pull start={dialog.pull} names={names} busy={busy} onClose={() => setDialog(null)}
        rows={rows.filter(r => r.job && r.vendor && known(r.cost) && r.cost > 0 && !used.has(r.job.id))}
        onAdd={async list => {
          setBusy(true); let n = 0;
          for (const r of list) { if (!await insert('vendor_item', { vendor: sameName(r.vendor), branch_number: r.branch, amount: r.cost, job_id: r.job.id })) break; n++; }
          setBusy(false); if (n === list.length) { setDialog(null); say(`Added ${n}`); }
        }} />}
    </div>
  );
}

function Transfer({ name, list, busy, onClose, onYes }) {
  const [date, setDate] = useState(today());
  return (
    <Modal title={`${name}: ${sar(sum(list))}`} onClose={onClose} small>
      <p>{list.map(i => `${branchLabel(i.branch_number)} (${money(i.amount)})`).join(', ')}</p>
      <label className="ft-field"><span>Transfer date</span><input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <p className="ft-hint">This only records a transfer you made. It does not send money.</p>
      <div className="ft-foot"><button className="ft-btn" onClick={onClose}>Cancel</button><button className="ft-btn ft-primary" disabled={busy} onClick={() => onYes(date)}>{busy ? 'Saving…' : 'Mark transferred'}</button></div>
    </Modal>
  );
}

function EditItem({ item, sameName, onClose, onSave, onRemove, say }) {
  const [v, setV] = useState(item.vendor), [b, setB] = useState(item.branch_number), [a, setA] = useState(String(item.amount)), [n, setN] = useState(item.notes || '');
  const [ask, setAsk] = useState(false);
  const save = () => {
    const amt = parseMoney(a);
    if (!v.trim() || !branchNo(b) || !amt) return say('Vendor, branch and amount are needed.', true);
    onSave({ vendor: sameName(v), branch_number: branchNo(b), amount: amt, notes: n.trim() || null });
  };
  return (
    <Modal title="Edit amount owed" onClose={onClose} small>
      <div className="ft-grid">
        <label className="ft-field"><span>Vendor</span><input list="ft-v-names" value={v} onChange={e => setV(e.target.value)} /></label>
        <label className="ft-field"><span>Branch number</span><input list="ft-v-branches" value={b} onChange={e => setB(e.target.value)} /></label>
        <label className="ft-field"><span>Amount owed (SAR)</span><input inputMode="decimal" value={a} onChange={e => setA(e.target.value)} /></label>
        <label className="ft-field"><span>Note</span><input value={n} onChange={e => setN(e.target.value)} /></label>
      </div>
      <div className="ft-foot">{ask ? <button className="ft-btn ft-red" onClick={onRemove}>Yes, remove it</button> : <button className="ft-btn" onClick={() => setAsk(true)}>Remove</button>}
        <button className="ft-btn ft-primary" onClick={save}>Save</button></div>
    </Modal>
  );
}

function Pull({ rows, names, start, busy, onClose, onAdd }) {
  const [vendor, setVendor] = useState(start);
  const [pick, setPick] = useState(new Set());
  const shown = rows.filter(r => !vendor || r.vendor.toLowerCase() === vendor.toLowerCase());
  const list = shown.filter(r => pick.has(r.key)), all = shown.length > 0 && list.length === shown.length;
  return (
    <Modal title="Add from the invoice list" onClose={onClose}>
      <p className="ft-hint">Tick only what you have not paid the vendor yet. Amounts are the vendor costs in the list.</p>
      <div className="ft-filters"><select value={vendor} onChange={e => { setVendor(e.target.value); setPick(new Set()); }} aria-label="Vendor"><option value="">All vendors</option>{names.map(n => <option key={n}>{n}</option>)}</select>
        <label className="ft-check"><input type="checkbox" checked={all} onChange={() => setPick(all ? new Set() : new Set(shown.map(r => r.key)))} /> Select all ({shown.length})</label></div>
      <div className="ft-reqs">
        {shown.map(r => <label key={r.key}><input type="checkbox" checked={pick.has(r.key)} onChange={() => setPick(s => { const n = new Set(s); n.has(r.key) ? n.delete(r.key) : n.add(r.key); return n; })} />
          <span style={{ flex: 1 }}><b>{branchLabel(r.branch)}</b><em>{r.vendor}</em><small>Visit {r.visit}{r.invoice ? ` · Invoice ${r.invoice.invoice_no}` : ''}{r.completionDate ? ` · ${r.completionDate}` : ''}</small></span><b>{money(r.cost)}</b></label>)}
        {!shown.length && <p className="ft-hint">Nothing left to add.</p>}
      </div>
      <div className="ft-foot"><button className="ft-btn" onClick={onClose}>Cancel</button><button className="ft-btn ft-primary" disabled={!list.length || busy} onClick={() => onAdd(list)}>{busy ? 'Adding…' : list.length ? `Add ${list.length} · ${money(r2(list.reduce((s, r) => s + r.cost, 0)))}` : 'Add'}</button></div>
    </Modal>
  );
}
