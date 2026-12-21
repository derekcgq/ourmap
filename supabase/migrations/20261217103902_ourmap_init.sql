create schema if not exists ourmap_private;
revoke all on schema ourmap_private from public;
create table ourmap_private.members (user_id uuid primary key references auth.users(id) on delete cascade);
alter table ourmap_private.members enable row level security;
create function ourmap_private.is_member() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from ourmap_private.members m where m.user_id = auth.uid()) $$;
revoke all on function ourmap_private.is_member() from public;
grant usage on schema ourmap_private to authenticated;
grant execute on function ourmap_private.is_member() to authenticated;

create table public.settings (
  id int primary key default 1 check (id = 1),
  name_a text not null default '' check (char_length(name_a) <= 40),
  name_b text not null default '' check (char_length(name_b) <= 40)
);
create table public.places (
  id uuid primary key default gen_random_uuid(),
  name_zh text not null default '', name_en text not null default '',
  kind text not null check (kind in ('like','want','trip')),
  added_by text not null check (added_by in ('a','b')),
  liked_a boolean not null default false, liked_b boolean not null default false,
  about_zh text not null default '', about_en text not null default '',
  why_zh text not null default '', why_en text not null default '',
  todo_zh text not null default '', todo_en text not null default '',
  again boolean,
  wiki_zh text not null default '', wiki_en text not null default '',
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  visited_on date,
  created_at timestamptz not null default now(),
  check (name_zh <> '' or name_en <> '')
);
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places(id) on delete cascade,
  path text not null unique,
  added_by text not null check (added_by in ('a','b')),
  created_at timestamptz not null default now()
);
create index photos_place_id_idx on public.photos(place_id);

alter table public.settings enable row level security;
alter table public.places enable row level security;
alter table public.photos enable row level security;
revoke all on public.settings, public.places, public.photos from anon, authenticated;
grant select, insert, update, delete on public.settings, public.places, public.photos to authenticated;
create policy members_all on public.settings for all to authenticated using ((select ourmap_private.is_member())) with check ((select ourmap_private.is_member()));
create policy members_all on public.places for all to authenticated using ((select ourmap_private.is_member())) with check ((select ourmap_private.is_member()));
create policy members_all on public.photos for all to authenticated using ((select ourmap_private.is_member())) with check ((select ourmap_private.is_member()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ourmap-photos','ourmap-photos', false, 5242880, array['image/jpeg']);
create policy ourmap_photos_select on storage.objects for select to authenticated using (bucket_id = 'ourmap-photos' and (select ourmap_private.is_member()));
create policy ourmap_photos_insert on storage.objects for insert to authenticated with check (bucket_id = 'ourmap-photos' and (select ourmap_private.is_member()));
create policy ourmap_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'ourmap-photos' and (select ourmap_private.is_member()));
