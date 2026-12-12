import { useState } from 'react'
import { STATUSES } from '../hooks/useApplications'

export default function ApplicationCard({ application, onUpdate, onDelete }) {
  const [editing, setEditing] = useState(false)
  const [company, setCompany] = useState(application.company ?? '')
  const [role, setRole] = useState(application.role ?? '')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    try {
      await onUpdate(application.id, { company: company.trim(), role: role.trim() })
      setEditing(false)
    } finally { setBusy(false) }
  }

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      {editing ? (
        <div className="space-y-2">
          <input aria-label="Company" value={company} onChange={e => setCompany(e.target.value)} className="field" />
          <input aria-label="Role" value={role} onChange={e => setRole(e.target.value)} className="field" />
          <div className="flex gap-2"><button className="button-primary" disabled={busy} onClick={save}>Save</button><button className="button-muted" onClick={() => setEditing(false)}>Cancel</button></div>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><h3 className="truncate font-semibold text-slate-900">{application.company || 'Unknown company'}</h3><p className="mt-1 text-sm text-slate-600">{application.role || 'Role not specified'}</p></div>
            <button aria-label="Edit application" title="Edit" className="icon-button" onClick={() => setEditing(true)}>✎</button>
          </div>
          {application.source_snippet && <p className="mt-3 line-clamp-3 text-xs leading-5 text-slate-500">{application.source_snippet}</p>}
          <div className="mt-4 flex items-center justify-between gap-2">
            <select aria-label="Application status" className="status-select" value={application.status} onChange={e => onUpdate(application.id, { status: e.target.value }).catch(() => {})}>
              {STATUSES.map(status => <option key={status.id} value={status.id}>{status.label}</option>)}
            </select>
            <button className="text-xs text-rose-600 hover:text-rose-800" onClick={() => onDelete(application.id)}>Delete</button>
          </div>
        </>
      )}
    </article>
  )
}
