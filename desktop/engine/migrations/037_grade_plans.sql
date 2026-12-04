-- The grade planner (core/guc/grade-plan.ts): how each course is graded and the person's typed marks and what-ifs, one
-- plan per course. Portal marks are not copied here: they are read in from the latest snapshot every time.
create table if not exists guc_grade_plans (
  owner_id text not null,
  course_key text not null,
  plan jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, course_key)
);
