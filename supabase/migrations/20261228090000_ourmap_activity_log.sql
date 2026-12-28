-- Shared activity log: both people see the same record, including when each opened the map and what each liked
alter table public.activity drop constraint if exists activity_what_check;
alter table public.activity add constraint activity_what_check
  check (what in ('place','moment','memory','photo','message','letter','open','like'));

-- Called by the page when someone opens it; at most one entry per person every 30 minutes
create function public.ourmap_log_open(w text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ourmap_private.is_member() then raise exception 'not allowed'; end if;
  if w is null or w not in ('a','b') then raise exception 'bad person'; end if;
  if exists (select 1 from public.activity where who = w and what = 'open' and created_at > now() - interval '30 minutes') then return; end if;
  perform ourmap_private.log(w, 'open', null, '');
end $$;
revoke all on function public.ourmap_log_open(text) from public, anon;
grant execute on function public.ourmap_log_open(text) to authenticated;

-- "Me too" on a place the other person added
create function ourmap_private.log_like() returns trigger language plpgsql security definer set search_path = '' as $$
declare l text := coalesce(nullif(new.name_zh, ''), new.name_en);
begin
  if new.liked_a and not old.liked_a and new.added_by <> 'a' then perform ourmap_private.log('a', 'like', new.id, l); end if;
  if new.liked_b and not old.liked_b and new.added_by <> 'b' then perform ourmap_private.log('b', 'like', new.id, l); end if;
  return null;
end $$;
create trigger places_like_log after update of liked_a, liked_b on public.places for each row execute function ourmap_private.log_like();

-- Email alerts keep to the original kinds; opens and likes are never emailed
create or replace function public.ourmap_mail_take(tok text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg record; out jsonb;
begin
  if tok is null or tok is distinct from (select token from ourmap_private.mail_cron where id = 1) then raise exception 'not allowed'; end if;
  select * into cfg from ourmap_private.mail where id = 1;
  if cfg.api_key = '' or cfg.from_email = '' then return jsonb_build_object('off', true); end if;
  update public.activity set emailed_at = now() where emailed_at is null and what in ('open','like');
  with pend as (
    update public.activity set emailed_at = now()
    where emailed_at is null and created_at < now() - interval '5 minutes' and created_at > now() - interval '2 days'
      and what in ('place','moment','memory','photo','message','letter')
    returning id, who, what, label)
  select jsonb_build_object('key', cfg.api_key, 'from', cfg.from_email,
    'names', jsonb_build_object('a', s.name_a, 'b', s.name_b), 'to', jsonb_build_object('a', s.email_a, 'b', s.email_b),
    'items', coalesce((select jsonb_agg(jsonb_build_object('who', who, 'what', what, 'label', label) order by id) from pend), '[]'::jsonb))
  into out from public.settings s where s.id = 1;
  return out;
end $$;
revoke all on function public.ourmap_mail_take(text) from public, anon, authenticated;
grant execute on function public.ourmap_mail_take(text) to service_role;
