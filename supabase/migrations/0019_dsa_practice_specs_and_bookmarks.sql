-- Phase 1 (DSA Practice Module): Original Problem Specifications, Sample Tests & Bookmarks
-- Preserves existing dsa_questions, dsa_attempts, and revision_schedules without breaking changes.

-- ============================================================================
-- 1. Problem Specifications Table (System Catalog + User-Owned Custom Specs)
-- ============================================================================
create table if not exists public.dsa_problem_specs (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  user_id uuid references auth.users(id) on delete cascade,
  is_system boolean not null default false,
  title text not null,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  patterns text[] not null default '{}',
  statement_md text not null,
  constraints_md text,
  examples_json jsonb not null default '[]'::jsonb,
  hints_json jsonb not null default '[]'::jsonb,
  editorial_md text,
  optimal_time_complexity text,
  optimal_space_complexity text,
  starter_code_json jsonb not null default '{}'::jsonb,
  driver_code_json jsonb not null default '{}'::jsonb,
  time_limit_ms integer not null default 2000 check (time_limit_ms between 250 and 10000),
  memory_limit_kb integer not null default 262144 check (memory_limit_kb between 32768 and 1048576),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dsa_problem_specs_owner_check check (
    (is_system = true and user_id is null) or
    (is_system = false and user_id is not null)
  )
);

create unique index if not exists dsa_problem_specs_system_slug_uidx
  on public.dsa_problem_specs (slug)
  where is_system = true;

create unique index if not exists dsa_problem_specs_user_slug_uidx
  on public.dsa_problem_specs (user_id, slug)
  where is_system = false and user_id is not null;

create index if not exists dsa_problem_specs_user_idx
  on public.dsa_problem_specs (user_id, is_system);

drop trigger if exists dsa_problem_specs_updated_at on public.dsa_problem_specs;
create trigger dsa_problem_specs_updated_at
  before update on public.dsa_problem_specs
  for each row execute function public.set_updated_at();

alter table public.dsa_problem_specs enable row level security;

drop policy if exists "dsa_problem_specs_select" on public.dsa_problem_specs;
create policy "dsa_problem_specs_select"
  on public.dsa_problem_specs
  for select
  to authenticated
  using (is_system = true or (select auth.uid()) = user_id);

drop policy if exists "dsa_problem_specs_insert" on public.dsa_problem_specs;
create policy "dsa_problem_specs_insert"
  on public.dsa_problem_specs
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id and is_system = false);

drop policy if exists "dsa_problem_specs_update" on public.dsa_problem_specs;
create policy "dsa_problem_specs_update"
  on public.dsa_problem_specs
  for update
  to authenticated
  using ((select auth.uid()) = user_id and is_system = false)
  with check ((select auth.uid()) = user_id and is_system = false);

drop policy if exists "dsa_problem_specs_delete" on public.dsa_problem_specs;
create policy "dsa_problem_specs_delete"
  on public.dsa_problem_specs
  for delete
  to authenticated
  using ((select auth.uid()) = user_id and is_system = false);


-- ============================================================================
-- 2. Public / Sample Test Cases Table (Readable per Parent Spec Visibility)
-- ============================================================================
create table if not exists public.dsa_problem_sample_tests (
  id uuid primary key default gen_random_uuid(),
  spec_id uuid not null references public.dsa_problem_specs(id) on delete cascade,
  order_index integer not null check (order_index >= 0),
  input_text text not null,
  expected_output text not null,
  explanation text,
  created_at timestamptz not null default now(),
  unique (spec_id, order_index)
);

create index if not exists dsa_problem_sample_tests_spec_idx
  on public.dsa_problem_sample_tests (spec_id, order_index);

alter table public.dsa_problem_sample_tests enable row level security;

drop policy if exists "dsa_problem_sample_tests_select" on public.dsa_problem_sample_tests;
create policy "dsa_problem_sample_tests_select"
  on public.dsa_problem_sample_tests
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.dsa_problem_specs s
      where s.id = spec_id
        and (s.is_system = true or s.user_id = (select auth.uid()))
    )
  );

drop policy if exists "dsa_problem_sample_tests_owner_write" on public.dsa_problem_sample_tests;
create policy "dsa_problem_sample_tests_owner_write"
  on public.dsa_problem_sample_tests
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.dsa_problem_specs s
      where s.id = spec_id
        and s.is_system = false
        and s.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.dsa_problem_specs s
      where s.id = spec_id
        and s.is_system = false
        and s.user_id = (select auth.uid())
    )
  );


-- ============================================================================
-- 3. Non-Breaking Extensions to Existing dsa_questions
-- ============================================================================
alter table public.dsa_questions
  add column if not exists spec_id uuid references public.dsa_problem_specs(id) on delete set null;

alter table public.dsa_questions
  add column if not exists is_bookmarked boolean not null default false;

alter table public.dsa_questions
  add column if not exists last_submitted_at timestamptz;

create index if not exists dsa_questions_user_bookmarked_idx
  on public.dsa_questions (user_id, is_bookmarked)
  where is_bookmarked = true and archived_at is null;

create index if not exists dsa_questions_spec_idx
  on public.dsa_questions (spec_id)
  where spec_id is not null;
