alter table public.messages add column if not exists path text unique check (path is null or path ~ '^msg/[0-9a-f-]{36}\.(jpg|mp4|mov|webm)$');
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check check (char_length(body) <= 1000 and (btrim(body) <> '' or path is not null));
