-- What changed, by whom, so the other person can be told
create table public.activity (
  id bigint generated always as identity primary key,
  who text not null check (who in ('a','b')),
  what text not null check (what in ('place','moment','memory','photo','message','letter')),
  ref uuid,
  label text not null default '',
  created_at timestamptz not null default now(),
  emailed_at timestamptz
);
create index activity_created_idx on public.activity(created_at);
alter table public.activity enable row level security;
revoke all on public.activity from anon, authenticated;
grant select on public.activity to authenticated;
create policy members_read on public.activity for select to authenticated using ((select ourmap_private.is_member()));

create function ourmap_private.log(w text, k text, r uuid, l text) returns void language sql security definer set search_path = '' as
$$ insert into public.activity (who, what, ref, label) values (w, k, r, left(coalesce(l, ''), 120)) $$;
revoke all on function ourmap_private.log(text, text, uuid, text) from public;

create function ourmap_private.log_place() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform ourmap_private.log(new.added_by, 'place', new.id, coalesce(nullif(new.name_zh, ''), new.name_en)); return null; end $$;
create trigger places_log after insert on public.places for each row execute function ourmap_private.log_place();

create function ourmap_private.log_moment() returns trigger language plpgsql security definer set search_path = '' as $$
declare l text;
begin
  select coalesce(nullif(new.title, ''), nullif(p.name_zh, ''), p.name_en, '') into l from (select 1) x left join public.places p on p.id = new.place_id;
  if tg_op = 'INSERT' then
    if coalesce(current_setting('ourmap.auto', true), '') <> '1' then perform ourmap_private.log(new.created_by, 'moment', new.id, l); end if;
    if new.mem_a <> '' and new.created_by <> 'a' then perform ourmap_private.log('a', 'memory', new.id, l); end if;
    if new.mem_b <> '' and new.created_by <> 'b' then perform ourmap_private.log('b', 'memory', new.id, l); end if;
  else
    if new.mem_a <> '' and new.mem_a is distinct from old.mem_a then perform ourmap_private.log('a', 'memory', new.id, l); end if;
    if new.mem_b <> '' and new.mem_b is distinct from old.mem_b then perform ourmap_private.log('b', 'memory', new.id, l); end if;
  end if;
  return null;
end $$;
create trigger moments_log after insert or update of mem_a, mem_b on public.moments for each row execute function ourmap_private.log_moment();

create or replace function ourmap_private.place_moment() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.visited_on is not null then
    if not exists (select 1 from public.moments m where m.place_id = new.id) then
      perform set_config('ourmap.auto', '1', true);
      insert into public.moments (place_id, happened_on, created_by)
      values (new.id, nullif(new.visited_on, date '1900-01-01'), new.added_by);
      perform set_config('ourmap.auto', '', true);
    elsif tg_op = 'UPDATE' and old.visited_on is distinct from new.visited_on and (select count(*) from public.moments m where m.place_id = new.id) = 1 then
      update public.moments set happened_on = nullif(new.visited_on, date '1900-01-01') where place_id = new.id;
    end if;
  end if;
  return null;
end $$;

create function ourmap_private.log_photo() returns trigger language plpgsql security definer set search_path = '' as $$
declare l text;
begin
  select coalesce(nullif(m.title, ''), nullif(p.name_zh, ''), p.name_en, '') into l from (select 1) x
    left join public.moments m on m.id = new.moment_id left join public.places p on p.id = coalesce(new.place_id, m.place_id);
  perform ourmap_private.log(new.added_by, 'photo', coalesce(new.moment_id, new.place_id), l); return null;
end $$;
create trigger photos_log after insert on public.photos for each row execute function ourmap_private.log_photo();

create function ourmap_private.log_message() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform ourmap_private.log(new.from_who, 'message', new.id, ''); return null; end $$;
create trigger messages_log after insert on public.messages for each row execute function ourmap_private.log_message();

create function ourmap_private.log_letter() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform ourmap_private.log(new.from_who, 'letter', new.id, to_char(new.open_on, 'YYYY-MM-DD')); return null; end $$;
create trigger capsules_log after insert on public.capsules for each row execute function ourmap_private.log_letter();
