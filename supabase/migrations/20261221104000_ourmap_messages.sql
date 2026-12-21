create table public.messages (
  id uuid primary key default gen_random_uuid(),
  from_who text not null check (from_who in ('a','b')),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  place_id uuid references public.places(id) on delete set null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index messages_created_idx on public.messages(created_at);
create index messages_place_idx on public.messages(place_id);
alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select, insert, update, delete on public.messages to authenticated;
create policy members_all on public.messages for all to authenticated using ((select ourmap_private.is_member())) with check ((select ourmap_private.is_member()));
