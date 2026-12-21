alter table public.places drop constraint places_kind_check;
alter table public.places add constraint places_kind_check check (kind in ('like','been','want','trip'));
