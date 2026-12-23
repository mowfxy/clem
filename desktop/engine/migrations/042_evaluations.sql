-- GUC's evaluations as Clem follows them (desktop/engine/evaluate-auto.ts): one opens when a subject's final grade is
-- out. What the person asked Clem to send waits here until GUC has taken it, through errors and restarts.
-- state: unread (listed, GUC didn't open it yet), open, queued, sent. sent_at: when it was sent from Clem.
create table if not exists guc_evaluations (
  owner_id text not null,
  item_key text not null,
  kind text not null,
  item_id text not null,
  name text not null,
  state text not null default 'unread',
  how jsonb,
  fill jsonb,
  tries int not null default 0,
  next_at timestamptz,
  error text,
  tell boolean not null default false,
  stuck_told boolean not null default false,
  told_at timestamptz,
  sent_at timestamptz,
  graded_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (owner_id, item_key)
);
