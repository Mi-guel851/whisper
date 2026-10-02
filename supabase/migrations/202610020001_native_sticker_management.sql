-- Personal sticker management for Whisper's Expo app.
-- Received stickers are copied into the saving user's own Cloudinary folder;
-- the source id is only a deduplication key and is nulled if the chat message
-- is later deleted. The copied asset and favorite survive independently.

alter table public.user_stickers
  add column if not exists is_favorite boolean not null default false;

alter table public.user_stickers
  add column if not exists source_message_id uuid
    references public.direct_messages(id) on delete set null;

-- A received Cloudinary sticker may be a JPEG as well as PNG/WebP/GIF.
alter table public.user_stickers
  drop constraint if exists user_stickers_mime_type_check;
alter table public.user_stickers
  add constraint user_stickers_mime_type_check
  check (mime_type in ('image/png', 'image/webp', 'image/gif', 'image/jpeg'));

create unique index if not exists user_stickers_saved_message_uniq
  on public.user_stickers (user_id, source_message_id)
  where source_message_id is not null;

create index if not exists user_stickers_favorites_idx
  on public.user_stickers (user_id, created_at desc)
  where is_favorite;
