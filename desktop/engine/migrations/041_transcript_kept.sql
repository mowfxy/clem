-- Every study year of the transcript as it was last read with grades in it, per GUC account: GUC closes the transcript
-- until the student's evaluations are in, and sometimes sends a year empty, so a year read once is kept here for good
-- and put back whenever the synced grades miss it (desktop/engine/transcript-kept.ts). Filled from the snapshots kept.
create table if not exists guc_transcript_kept (
  owner_id text not null,
  username text not null,
  year text not null,
  grades jsonb not null,
  read_at timestamptz not null,
  primary key (owner_id, username, year)
);
insert into guc_transcript_kept (owner_id, username, year, grades, read_at)
select distinct on (s.owner_id, y.year) s.owner_id, lower(a.username), y.year, y.grades, s.taken_at
from guc_snapshots s join guc_account a on a.owner_id = s.owner_id
cross join lateral (
  select g ->> 'year' as year, jsonb_agg(g) as grades
  from jsonb_array_elements(case when jsonb_typeof(s.data -> 'grades') = 'array' then s.data -> 'grades' else '[]'::jsonb end) g
  where g ->> 'year' is not null group by 1
) y
order by s.owner_id, y.year, s.id desc
on conflict do nothing;
