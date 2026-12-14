-- Phase 3 (DSA Practice Module): Hidden Test Cases (Server-Only RLS) & Submissions History

-- ============================================================================
-- 1. Hidden Test Cases (No client SELECT access on system specs!)
-- ============================================================================
create table if not exists public.dsa_problem_hidden_tests (
  id uuid primary key default gen_random_uuid(),
  spec_id uuid not null references public.dsa_problem_specs(id) on delete cascade,
  order_index integer not null check (order_index >= 0),
  input_text text not null,
  expected_output text not null,
  created_at timestamptz not null default now(),
  unique (spec_id, order_index)
);

create index if not exists dsa_problem_hidden_tests_spec_idx
  on public.dsa_problem_hidden_tests (spec_id, order_index);

alter table public.dsa_problem_hidden_tests enable row level security;
alter table public.dsa_problem_hidden_tests force row level security;

-- Deliberately grant ZERO authenticated SELECT policy for system specs (`is_system = true`).
-- Hidden grading tests are read strictly on the server (built-in catalog or service_role).
-- Custom non-system spec owners can manage their own hidden test rows.
drop policy if exists "dsa_problem_hidden_tests_custom_owner_all" on public.dsa_problem_hidden_tests;
create policy "dsa_problem_hidden_tests_custom_owner_all"
  on public.dsa_problem_hidden_tests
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
-- 2. Execution Submissions History Table
-- ============================================================================
create table if not exists public.dsa_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null,
  attempt_id uuid references public.dsa_attempts(id) on delete set null,
  language text not null check (language in ('Java', 'C++', 'Python', 'JavaScript')),
  source_code text not null,
  submission_type text not null check (submission_type in ('run', 'submit')),
  verdict text not null check (
    verdict in (
      'accepted',
      'wrong_answer',
      'compile_error',
      'runtime_error',
      'time_limit_exceeded',
      'memory_limit_exceeded',
      'internal_error'
    )
  ),
  passed_count integer not null default 0 check (passed_count >= 0),
  total_count integer not null default 0 check (total_count >= 0),
  runtime_ms integer check (runtime_ms is null or runtime_ms >= 0),
  memory_kb integer check (memory_kb is null or memory_kb >= 0),
  stderr_excerpt text,
  failed_case_index integer,
  created_at timestamptz not null default now(),
  constraint dsa_submissions_question_owner_fk
    foreign key (question_id, user_id)
    references public.dsa_questions(id, user_id)
    on delete cascade
);

create index if not exists dsa_submissions_user_question_idx
  on public.dsa_submissions (user_id, question_id, created_at desc);

create index if not exists dsa_submissions_user_created_idx
  on public.dsa_submissions (user_id, created_at desc);

alter table public.dsa_submissions enable row level security;

drop policy if exists "dsa_submissions_owner_all" on public.dsa_submissions;
create policy "dsa_submissions_owner_all"
  on public.dsa_submissions
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
