-- Migration 0022: Self-service account deletion RPC
-- Safely removes storage-independent planner constraints first (`study_sessions` / `study_tasks`)
-- and deletes the authenticated caller's `auth.users` record so remaining user data cascades.

create schema if not exists private;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.delete_user_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_deleted_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Unauthorized: Caller must be authenticated';
  end if;

  if v_is_anon then
    raise exception 'Forbidden: Anonymous sessions cannot delete accounts';
  end if;

  -- Remove planner records explicitly before deleting from auth.users because
  -- study_tasks holds ON DELETE RESTRICT FKs to study_plans / interview_question_bank
  -- and study_sessions holds an ON DELETE NO ACTION FK to study_tasks.
  delete from public.study_sessions where user_id = v_user_id;
  delete from public.study_tasks where user_id = v_user_id;

  delete from auth.users where id = v_user_id;
  get diagnostics v_deleted_count = row_count;

  if v_deleted_count = 0 then
    raise exception 'Account not found';
  end if;
end;
$$;

revoke all on function private.delete_user_account() from public, anon, service_role;
grant execute on function private.delete_user_account() to authenticated;

create or replace function public.delete_own_account()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Unauthorized: Caller must be authenticated';
  end if;

  perform private.delete_user_account();
end;
$$;

revoke all on function public.delete_own_account() from public, anon, service_role;
grant execute on function public.delete_own_account() to authenticated;
