-- Each person's own address for alerts (empty = no email)
alter table public.settings
  add column if not exists email_a text not null default '' check (email_a = '' or email_a ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column if not exists email_b text not null default '' check (email_b = '' or email_b ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');

-- Sending setup, filled in by the owner in the Supabase SQL editor; never readable from the page
create table ourmap_private.mail (id int primary key default 1 check (id = 1), api_key text not null default '', from_email text not null default '');
alter table ourmap_private.mail enable row level security;
insert into ourmap_private.mail default values;
create table ourmap_private.mail_cron (id int primary key default 1 check (id = 1), token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
alter table ourmap_private.mail_cron enable row level security;
insert into ourmap_private.mail_cron default values;

create function public.ourmap_mail_ready() returns boolean language sql stable security definer set search_path = '' as
$$ select ourmap_private.is_member() and exists (select 1 from ourmap_private.mail where api_key <> '' and from_email <> '') $$;
revoke all on function public.ourmap_mail_ready() from public, anon;
grant execute on function public.ourmap_mail_ready() to authenticated;

create function public.ourmap_mail_take(tok text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg record; out jsonb;
begin
  if tok is null or tok is distinct from (select token from ourmap_private.mail_cron where id = 1) then raise exception 'not allowed'; end if;
  select * into cfg from ourmap_private.mail where id = 1;
  if cfg.api_key = '' or cfg.from_email = '' then return jsonb_build_object('off', true); end if;
  with pend as (
    update public.activity set emailed_at = now()
    where emailed_at is null and created_at < now() - interval '5 minutes' and created_at > now() - interval '2 days'
    returning id, who, what, label)
  select jsonb_build_object('key', cfg.api_key, 'from', cfg.from_email,
    'names', jsonb_build_object('a', s.name_a, 'b', s.name_b), 'to', jsonb_build_object('a', s.email_a, 'b', s.email_b),
    'items', coalesce((select jsonb_agg(jsonb_build_object('who', who, 'what', what, 'label', label) order by id) from pend), '[]'::jsonb))
  into out from public.settings s where s.id = 1;
  return out;
end $$;
revoke all on function public.ourmap_mail_take(text) from public, anon, authenticated;
grant execute on function public.ourmap_mail_take(text) to service_role;

create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.schedule('ourmap-mail', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://qunkjhemrfwypaygkifn.supabase.co/functions/v1/ourmap-notify',
    headers := jsonb_build_object('content-type', 'application/json', 'x-ourmap', (select token from ourmap_private.mail_cron where id = 1)),
    body := '{}'::jsonb)
$$);
