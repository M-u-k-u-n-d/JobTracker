-- Run after the existing public.applications table has been created.
-- If this unique index fails, remove duplicate rows for the same user/thread first.
create unique index if not exists applications_user_thread_unique
  on public.applications (user_id, email_thread_id);

drop policy if exists "Users can update own applications" on public.applications;
create policy "Users can update own applications"
  on public.applications for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own applications" on public.applications;
create policy "Users can delete own applications"
  on public.applications for delete
  using (auth.uid() = user_id);

-- Provider refresh tokens are encrypted by the Edge Function before insertion.
-- This table intentionally has RLS enabled and no client-facing policies.
create table if not exists public.google_provider_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_refresh_token text not null,
  updated_at timestamptz not null default now()
);
alter table public.google_provider_tokens enable row level security;
revoke all on public.google_provider_tokens from anon, authenticated;
