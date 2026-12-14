-- Phase 2 (DSA Practice Module): Persistent Per-Language User Code Drafts
-- Isolates drafts per (user_id, question_id, language) with composite ownership FK and strict RLS.

create table if not exists public.dsa_code_drafts (
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null,
  language text not null check (language in ('Java', 'C++', 'Python', 'JavaScript')),
  code text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, question_id, language),
  constraint dsa_code_drafts_question_owner_fk
    foreign key (question_id, user_id)
    references public.dsa_questions(id, user_id)
    on delete cascade
);

create index if not exists dsa_code_drafts_question_idx
  on public.dsa_code_drafts (user_id, question_id, updated_at desc);

drop trigger if exists dsa_code_drafts_updated_at on public.dsa_code_drafts;
create trigger dsa_code_drafts_updated_at
  before update on public.dsa_code_drafts
  for each row execute function public.set_updated_at();

alter table public.dsa_code_drafts enable row level security;

drop policy if exists "dsa_code_drafts_owner_all" on public.dsa_code_drafts;
create policy "dsa_code_drafts_owner_all"
  on public.dsa_code_drafts
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
