-- CMS files a size rule turned away after downloading them (GUC didn't say the size up front), with the size they were.
-- A check skips one only while it is still over the subject's limit: raising or removing the limit saves it again.
-- The old 'too_big' marks kept no size, so they are dropped: such a file is downloaded once more and measured.
create table if not exists guc_too_big (
  owner_id text not null,
  material_id text not null,
  url text not null,
  size bigint not null,
  seen_at timestamptz not null default now(),
  primary key (owner_id, material_id, url)
);
delete from notifications_sent where channel = 'too_big';
