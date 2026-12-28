-- Daily limits for members: Ask AI, photo search, reading pasted map links, and translation
create or replace function public.ourmap_use(what text) returns boolean language plpgsql security definer set search_path = '' as $$
declare c int; cap int := case what when 'ask' then 60 when 'photos' then 600 when 'where' then 300 when 'tr' then 800 else 0 end;
begin
  if cap = 0 or not ourmap_private.is_member() then return false; end if;
  insert into ourmap_private.usage as u (day, what, n) values ((now() at time zone 'Asia/Singapore')::date, ourmap_use.what, 1)
  on conflict (day, what) do update set n = u.n + 1 returning u.n into c;
  return c <= cap;
end $$;
