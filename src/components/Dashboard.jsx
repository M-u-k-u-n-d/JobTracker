import { useMemo, useState } from 'react'
import StatusColumn from './StatusColumn'
import { STATUSES } from '../hooks/useApplications'

export default function Dashboard({ applications, onUpdate, onDelete }) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const filtered = useMemo(() => applications.filter(app => {
    const matchesText = `${app.company} ${app.role}`.toLowerCase().includes(search.toLowerCase())
    return matchesText && (statusFilter === 'all' || app.status === statusFilter)
  }), [applications, search, statusFilter])

  return (
    <>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row">
        <input className="field flex-1" placeholder="Search company or role" aria-label="Search applications" value={search} onChange={e => setSearch(e.target.value)} />
        <select className="field sm:w-52" aria-label="Filter by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="all">All statuses</option>{STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {STATUSES.map(status => <StatusColumn key={status.id} status={status} applications={filtered.filter(app => app.status === status.id)} onUpdate={onUpdate} onDelete={onDelete} />)}
      </div>
    </>
  )
}
