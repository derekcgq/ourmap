alter table public.settings
  add column if not exists note_id int not null default 0,
  add column if not exists note_for text not null default '' check (note_for in ('', 'a', 'b')),
  add column if not exists note_zh text not null default '' check (char_length(note_zh) <= 600),
  add column if not exists note_en text not null default '' check (char_length(note_en) <= 600),
  add column if not exists note_link text not null default '' check (note_link = '' or note_link like 'https://%'),
  add column if not exists note_label text not null default '' check (char_length(note_label) <= 80);
update storage.buckets set file_size_limit = 52428800, allowed_mime_types = array['image/jpeg','video/mp4','video/quicktime','video/webm'] where id = 'ourmap-photos';
