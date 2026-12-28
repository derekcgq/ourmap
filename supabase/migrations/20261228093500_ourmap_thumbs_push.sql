-- Small preview copies of photos
alter table public.photos add column if not exists thumb text check (thumb is null or char_length(thumb) <= 200);

-- Phone notifications (Web Push). The key pair is made once by the ourmap-push function ({"setup": true}).
create table ourmap_private.push_keys (id int primary key default 1 check (id = 1), pub text not null, priv text not null);
alter table ourmap_private.push_keys enable row level security;
create table ourmap_private.push_last (who text not null, what text not null, at timestamptz not null, primary key (who, what));
alter table ourmap_private.push_last enable row level security;

create table public.push_subs (
  id uuid primary key default gen_random_uuid(),
  who text not null check (who in ('a','b')),
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
revoke all on public.push_subs from anon, authenticated;
grant select, insert, update, delete on public.push_subs to authenticated;
create policy members_all on public.push_subs for all to authenticated using ((select ourmap_private.is_member())) with check ((select ourmap_private.is_member()));

create function public.ourmap_push_key() returns text language sql stable security definer set search_path = '' as
$$ select case when ourmap_private.is_member() then (select pub from ourmap_private.push_keys where id = 1) end $$;
revoke all on function public.ourmap_push_key() from public, anon;
grant execute on function public.ourmap_push_key() to authenticated;

create function public.ourmap_push_keys(tok text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if tok is null or tok is distinct from (select token from ourmap_private.mail_cron where id = 1) then raise exception 'not allowed'; end if;
  return (select jsonb_build_object('pub', pub, 'priv', priv) from ourmap_private.push_keys where id = 1);
end $$;
create function public.ourmap_push_setkeys(tok text, pub text, priv text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if tok is null or tok is distinct from (select token from ourmap_private.mail_cron where id = 1) then raise exception 'not allowed'; end if;
  insert into ourmap_private.push_keys (id, pub, priv) values (1, pub, priv) on conflict (id) do nothing;
end $$;
create function public.ourmap_push_take(tok text, aid bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record; k record;
begin
  if tok is null or tok is distinct from (select token from ourmap_private.mail_cron where id = 1) then raise exception 'not allowed'; end if;
  select * into a from public.activity where id = aid; if a is null then return null; end if;
  select * into k from ourmap_private.push_keys where id = 1; if k is null then return null; end if;
  if exists (select 1 from ourmap_private.push_last l where l.who = a.who and l.what = a.what and l.at > now() - interval '90 seconds') then return null; end if;
  insert into ourmap_private.push_last (who, what, at) values (a.who, a.what, now()) on conflict (who, what) do update set at = excluded.at;
  return (select jsonb_build_object('pub', k.pub, 'priv', k.priv, 'who', a.who, 'what', a.what, 'label', a.label,
    'name', case a.who when 'a' then s.name_a else s.name_b end,
    'subs', coalesce((select jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth)) from public.push_subs p where p.who <> a.who), '[]'::jsonb))
    from public.settings s where s.id = 1);
end $$;
create function public.ourmap_push_drop(tok text, ep text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if tok is null or tok is distinct from (select token from ourmap_private.mail_cron where id = 1) then raise exception 'not allowed'; end if;
  delete from public.push_subs where endpoint = ep;
end $$;
revoke all on function public.ourmap_push_keys(text) from public, anon, authenticated;
revoke all on function public.ourmap_push_setkeys(text, text, text) from public, anon, authenticated;
revoke all on function public.ourmap_push_take(text, bigint) from public, anon, authenticated;
revoke all on function public.ourmap_push_drop(text, text) from public, anon, authenticated;
grant execute on function public.ourmap_push_keys(text) to service_role;
grant execute on function public.ourmap_push_setkeys(text, text, text) to service_role;
grant execute on function public.ourmap_push_take(text, bigint) to service_role;
grant execute on function public.ourmap_push_drop(text, text) to service_role;

-- Each new change (but not opening the map) asks the sender to notify the other person's phones
create function ourmap_private.push_now() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.what <> 'open' and exists (select 1 from public.push_subs where who <> new.who) then
    perform net.http_post(
      url := 'https://qunkjhemrfwypaygkifn.supabase.co/functions/v1/ourmap-push',
      headers := jsonb_build_object('content-type', 'application/json', 'x-ourmap', (select token from ourmap_private.mail_cron where id = 1)),
      body := jsonb_build_object('id', new.id),
      timeout_milliseconds := 30000);
  end if;
  return null;
end $$;
create trigger activity_push after insert on public.activity for each row execute function ourmap_private.push_now();
