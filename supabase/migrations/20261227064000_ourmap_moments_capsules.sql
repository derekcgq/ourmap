-- Moments: each visit or special moment, with each person's own memory
create table public.moments (
  id uuid primary key default gen_random_uuid(),
  place_id uuid references public.places(id) on delete set null,
  happened_on date,
  title text not null default '' check (char_length(title) <= 120),
  story text not null default '' check (char_length(story) <= 2000),
  mem_a text not null default '' check (char_length(mem_a) <= 2000),
  mem_b text not null default '' check (char_length(mem_b) <= 2000),
  star boolean not null default false,
  created_by text not null check (created_by in ('a','b')),
  created_at timestamptz not null default now()
);
create index moments_place_idx on public.moments(place_id);
create index moments_day_idx on public.moments(happened_on);
alter table public.moments enable row level security;
revoke all on public.moments from anon, authenticated;
grant select, insert, update, delete on public.moments to authenticated;
create policy members_all on public.moments for all to authenticated using ((select ourmap_private.is_member())) with check ((select ourmap_private.is_member()));

-- Photos can belong to a moment, with or without a place
alter table public.photos alter column place_id drop not null;
alter table public.photos add column if not exists moment_id uuid references public.moments(id) on delete cascade;
alter table public.photos add constraint photos_owner_check check (place_id is not null or moment_id is not null);
create index photos_moment_idx on public.photos(moment_id);

-- The date we got together, for the day counter
alter table public.settings add column if not exists since date;

-- Keep places and moments in step
create function ourmap_private.place_moment() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.visited_on is not null then
    if not exists (select 1 from public.moments m where m.place_id = new.id) then
      insert into public.moments (place_id, happened_on, created_by)
      values (new.id, nullif(new.visited_on, date '1900-01-01'), new.added_by);
    elsif tg_op = 'UPDATE' and old.visited_on is distinct from new.visited_on and (select count(*) from public.moments m where m.place_id = new.id) = 1 then
      update public.moments set happened_on = nullif(new.visited_on, date '1900-01-01') where place_id = new.id;
    end if;
  end if;
  return null;
end $$;
create trigger places_moment after insert or update of visited_on on public.places for each row execute function ourmap_private.place_moment();

create function ourmap_private.moment_place() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.place_id is not null then
    update public.places set visited_on = coalesce(new.happened_on, date '1900-01-01')
    where id = new.place_id and (visited_on is null or (visited_on = date '1900-01-01' and new.happened_on is not null));
  end if;
  return null;
end $$;
create trigger moments_place after insert or update of place_id, happened_on on public.moments for each row execute function ourmap_private.moment_place();

create function ourmap_private.keep_place_name() returns trigger language plpgsql set search_path = '' as $$
begin
  update public.moments set title = coalesce(nullif(old.name_zh, ''), old.name_en) where place_id = old.id and title = '';
  return old;
end $$;
create trigger places_keep_name before delete on public.places for each row execute function ourmap_private.keep_place_name();

-- One moment for every place already visited together
insert into public.moments (place_id, happened_on, created_by, created_at)
select id, nullif(visited_on, date '1900-01-01'), added_by, created_at from public.places where visited_on is not null;

-- Time capsule letters: the words stay sealed on the server until the day
create table public.capsules (
  id uuid primary key default gen_random_uuid(),
  from_who text not null check (from_who in ('a','b')),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  open_on date not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.capsules enable row level security;
revoke all on public.capsules from anon, authenticated;
grant select (id, from_who, open_on, read_at, created_at) on public.capsules to authenticated;
grant insert (from_who, body, open_on) on public.capsules to authenticated;
grant update (read_at) on public.capsules to authenticated;
grant delete on public.capsules to authenticated;
create policy members_all on public.capsules for all to authenticated using ((select ourmap_private.is_member())) with check ((select ourmap_private.is_member()));

create function public.ourmap_capsules() returns table (id uuid, from_who text, open_on date, read_at timestamptz, created_at timestamptz, is_open boolean, body text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.from_who, c.open_on, c.read_at, c.created_at,
         c.open_on <= (now() at time zone 'Asia/Singapore')::date,
         case when c.open_on <= (now() at time zone 'Asia/Singapore')::date then c.body else '' end
  from public.capsules c where ourmap_private.is_member() order by c.open_on, c.created_at
$$;
revoke all on function public.ourmap_capsules() from public, anon;
grant execute on function public.ourmap_capsules() to authenticated;
