-- The PC and the VPS worker exchange everything the person asked Clem for (desktop/engine/organizer-sync.ts): mutes,
-- watches, routines and preferences too, not only reminders. A lifted mute keeps its row (removed), so the other side
-- learns it was lifted instead of bringing it back; a routine says when its webhook key last changed.
alter table organizer_mutes add column removed boolean not null default false;
alter table organizer_mutes add column updated_at timestamptz not null default now();
alter table organizer_routines add column updated_at timestamptz not null default now();
-- A Telegram message started and never finished (Clem stopped meanwhile) is not dropped in silence.
alter table telegram_seen add column answered boolean not null default true;
