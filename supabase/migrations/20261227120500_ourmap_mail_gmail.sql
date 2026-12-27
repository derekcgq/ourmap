-- For a one-off test email: the sending setup and addresses, without taking any changes
create function public.ourmap_mail_peek(tok text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg record;
begin
  if tok is null or tok is distinct from (select token from ourmap_private.mail_cron where id = 1) then raise exception 'not allowed'; end if;
  select * into cfg from ourmap_private.mail where id = 1;
  if cfg.api_key = '' or cfg.from_email = '' then return jsonb_build_object('off', true); end if;
  return (select jsonb_build_object('key', cfg.api_key, 'from', cfg.from_email, 'names', jsonb_build_object('a', s.name_a, 'b', s.name_b), 'to', jsonb_build_object('a', s.email_a, 'b', s.email_b)) from public.settings s where s.id = 1);
end $$;
revoke all on function public.ourmap_mail_peek(text) from public, anon, authenticated;
grant execute on function public.ourmap_mail_peek(text) to service_role;
comment on table ourmap_private.mail is 'Gmail sender: from_email = the Gmail address, api_key = its 16-letter app password';

select cron.schedule('ourmap-mail', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://qunkjhemrfwypaygkifn.supabase.co/functions/v1/ourmap-notify',
    headers := jsonb_build_object('content-type', 'application/json', 'x-ourmap', (select token from ourmap_private.mail_cron where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$$);
