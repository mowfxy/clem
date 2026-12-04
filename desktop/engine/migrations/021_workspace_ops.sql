-- Workspace ops (core/workspace-ops.ts): what the full agent changed in the workspace while it answered on the VPS
-- worker with the desktop off (docs/GUC-VPS-ENGINE.md "Full agent on the worker"). The window pulls them in order when
-- it opens, applies them with the same pure appliers and saves; then they are taken. Only the worker writes them.
create table if not exists workspace_ops (
  owner_id text not null,
  seq bigserial,
  op jsonb not null,
  taken boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (owner_id, seq)
);
