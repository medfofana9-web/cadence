-- Incoming songs: the Mac helper uploads new downloads here without the app being open.
-- Any signed-in Fof Music (website, iPhone, Mac) then adds them to the library and clears them.
-- Run once in Supabase → SQL Editor (safe to run again).

create extension if not exists pgcrypto with schema extensions;

-- one private upload key per person; only that person can read it
create table if not exists public.ingest_keys (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  key text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  created_at timestamptz not null default now()
);
alter table public.ingest_keys enable row level security;
drop policy if exists "own ingest key" on public.ingest_keys;
create policy "own ingest key" on public.ingest_keys for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- who owns an upload key (checked by the storage rules below; never reveals the key list)
create or replace function public.ingest_owner(k text) returns uuid
language sql stable security definer set search_path = public as $$
  select user_id from public.ingest_keys where key = k and length(k) >= 40
$$;
revoke all on function public.ingest_owner(text) from public;
grant execute on function public.ingest_owner(text) to anon, authenticated;

-- files: incoming/<upload key>/<file>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('incoming', 'incoming', false, 52428800, array['audio/*'])
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = array['audio/*'];

drop policy if exists "incoming add with key" on storage.objects;
drop policy if exists "incoming owner read" on storage.objects;
drop policy if exists "incoming owner remove" on storage.objects;
create policy "incoming add with key" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'incoming' and public.ingest_owner((storage.foldername(name))[1]) is not null);
create policy "incoming owner read" on storage.objects for select to authenticated
  using (bucket_id = 'incoming' and public.ingest_owner((storage.foldername(name))[1]) = auth.uid());
create policy "incoming owner remove" on storage.objects for delete to authenticated
  using (bucket_id = 'incoming' and public.ingest_owner((storage.foldername(name))[1]) = auth.uid());
