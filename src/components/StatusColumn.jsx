import ApplicationCard from './ApplicationCard'

export default function StatusColumn({ status, applications, onUpdate, onDelete }) {
  return (
    <section className="min-w-0 rounded-2xl bg-slate-100 p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-slate-800">{status.label}</h2><span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-600">{applications.length}</span></div>
      <div className="space-y-3">
        {applications.length ? applications.map(app => <ApplicationCard key={app.id} application={app} onUpdate={onUpdate} onDelete={onDelete} />) : <p className="rounded-xl border border-dashed border-slate-300 px-3 py-5 text-center text-sm text-slate-400">No applications</p>}
      </div>
    </section>
  )
}
