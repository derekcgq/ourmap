create table ourmap_private.usage (day date not null, what text not null, n int not null default 0, primary key (day, what));
alter table ourmap_private.usage enable row level security;
create function public.ourmap_use(what text) returns boolean language plpgsql security definer set search_path = '' as $$
declare c int; cap int := case what when 'ask' then 60 when 'photos' then 600 else 0 end;
begin
  if cap = 0 or not ourmap_private.is_member() then return false; end if;
  insert into ourmap_private.usage as u (day, what, n) values ((now() at time zone 'Asia/Singapore')::date, ourmap_use.what, 1)
  on conflict (day, what) do update set n = u.n + 1 returning u.n into c;
  return c <= cap;
end $$;
revoke all on function public.ourmap_use(text) from public, anon;
grant execute on function public.ourmap_use(text) to authenticated;
