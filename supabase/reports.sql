-- Problem reports from Fof Music (lib/report.js). Signed-in copies of the app add short notes about what broke;
-- the hourly health check (.github/workflows/health.yml) reads them and opens GitHub issues for the nightly fix.
-- Notes never hold who sent them, songs, logins or full links. Run once in Supabase → SQL Editor (safe to run again).

create table if not exists public.app_reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null,
  message text not null,
  detail text not null default '',
  sig text not null,
  route text not null default '',
  version text not null default '',
  platform text not null default '',
  online boolean,
  signed_in boolean,
  ua text not null default ''
);
create index if not exists app_reports_created on public.app_reports (created_at desc);
alter table public.app_reports enable row level security;

drop policy if exists "signed-in copies add reports" on public.app_reports;
create policy "signed-in copies add reports" on public.app_reports for insert to authenticated
  with check (length(message) <= 1500 and length(detail) <= 1500);

drop policy if exists "health check reads reports" on public.app_reports;
create policy "health check reads reports" on public.app_reports for select to anon, authenticated using (created_at > now() - interval '14 days');

grant insert on public.app_reports to authenticated;
grant select on public.app_reports to anon, authenticated;
