import { useMemo, useState } from 'react';
import { branchLabel } from '../branchData';
import { Modal } from '../views/FinancialTracker';

// Brings existing maintenance requests in as jobs. Reads them only; the requests themselves are never changed.
export default function AddRequests({ data, onClose, onAdd }) {
  const [pick, setPick] = useState(new Set());
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = useMemo(() => {
    const used = new Set(data.jobs.map(j => j.request_id).filter(Boolean));
    return data.requests.filter(r => !used.has(r.id) && (open || r.status === 'completed')).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [data, open]);
  const shown = list.filter(r => `${branchLabel(r.branch_number)} ${r.problem_description} ${r.ticket_number} ${r.id}`.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id) => setPick(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  let seq = Math.max(0, ...data.jobs.map(j => j.seq || 0));
  const add = async () => {
    setBusy(true);
    await onAdd(list.filter(r => pick.has(r.id)).reverse().map(r => ({
      seq: ++seq, request_id: r.id, branch_number: r.branch_number, report_number: r.id,
      request_date: new Date(new Date(r.created_at).getTime() + 3 * 36e5).toISOString().slice(0, 10),
      job_status: r.status === 'completed' ? 'complete' : null,
    })));
    setBusy(false);
  };
  return (
    <Modal title="Add from maintenance requests" onClose={onClose}>
      <div className="ft-filters"><input type="search" placeholder="Search requests" value={q} onChange={e => setQ(e.target.value)} />
        <label className="ft-check"><input type="checkbox" checked={open} onChange={e => setOpen(e.target.checked)} /> Include requests still open</label></div>
      <div className="ft-reqs">
        {shown.map(r => (
          <label key={r.id}><input type="checkbox" checked={pick.has(r.id)} onChange={() => toggle(r.id)} />
            <span><b>{branchLabel(r.branch_number)}</b> <em>{r.created_at.slice(0, 10)}</em><small dir="auto">{r.problem_description}</small></span></label>
        ))}
        {!shown.length && <p className="ft-hint">Every {open ? '' : 'completed '}request is already in the tracker.</p>}
      </div>
      <p className="ft-hint">Costs, amounts and completion dates stay blank for you to fill in.</p>
      <div className="ft-foot"><button className="ft-btn" onClick={onClose}>Cancel</button><button className="ft-btn ft-primary" disabled={!pick.size || busy} onClick={add}>Add {pick.size || ''}</button></div>
    </Modal>
  );
}
