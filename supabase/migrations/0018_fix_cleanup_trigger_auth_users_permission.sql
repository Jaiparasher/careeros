-- Migration 0018: Fix authenticated permission error in asset cleanup cascade trigger
--
-- Root cause discovered during live database verification after applying 0017:
-- public.enqueue_deleted_asset_for_cleanup() runs as SECURITY INVOKER (caller role
-- `authenticated` during asset/optimization deletion) and queried auth.users directly,
-- raising SQLSTATE 42501 (`permission denied for table users`).
--
-- Fix: Remove the auth.users query so the trigger remains SECURITY INVOKER with fixed
-- search_path = public, pg_temp. If an auth.users row was deleted via account cascade,
-- the FK constraint on public.optimizer_asset_cleanup_queue(user_id) raises
-- foreign_key_violation (23503), which is caught cleanly inside a subtransaction.

create or replace function public.enqueue_deleted_asset_for_cleanup()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if old.status in ('ready', 'missing_storage') then
    begin
      insert into public.optimizer_asset_cleanup_queue (
        user_id,
        optimization_id,
        asset_id,
        storage_bucket,
        storage_path,
        attempts,
        status,
        next_retry_at
      )
      values (
        old.user_id,
        old.optimization_id,
        old.id,
        old.storage_bucket,
        old.storage_path,
        0,
        'pending',
        now()
      )
      on conflict (storage_bucket, storage_path) do nothing;
    exception
      when foreign_key_violation then
        -- Parent auth.users account deletion already cascaded; skip cleanup enqueue cleanly.
        null;
    end;
  end if;

  return old;
end;
$$;
