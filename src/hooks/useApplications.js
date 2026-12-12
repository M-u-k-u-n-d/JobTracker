import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'

export const STATUSES = [
  { id: 'applied', label: 'Applied' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'selected', label: 'Selected' },
  { id: 'rejected', label: 'Rejected' },
]

export function useApplications(userId) {
  const [applications, setApplications] = useState([])
  const [loading, setLoading] = useState(Boolean(userId))
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (!userId) {
      setApplications([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    const { data, error: queryError } = await supabase
      .from('applications')
      .select('id, company, role, status, source_snippet, email_thread_id, created_at, last_updated')
      .eq('user_id', userId)
      .order('last_updated', { ascending: false })
    if (queryError) setError(queryError.message)
    else setApplications(data ?? [])
    setLoading(false)
  }, [userId])

  useEffect(() => {
    const timer = setTimeout(refresh, 0)
    return () => clearTimeout(timer)
  }, [refresh])

  const update = async (id, fields) => {
    const { error: updateError } = await supabase
      .from('applications')
      .update({ ...fields, last_updated: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', userId)
    if (updateError) throw updateError
    await refresh()
  }

  const remove = async (id) => {
    const { error: deleteError } = await supabase
      .from('applications')
      .delete()
      .eq('id', id)
      .eq('user_id', userId)
    if (deleteError) throw deleteError
    await refresh()
  }

  const add = async ({ company, role, status }) => {
    const { error: insertError } = await supabase.from('applications').insert({
      user_id: userId,
      company: company.trim(),
      role: role.trim(),
      status,
      last_updated: new Date().toISOString(),
    })
    if (insertError) throw insertError
    await refresh()
  }

  return { applications, loading, error, refresh, update, remove, add }
}
