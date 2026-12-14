-- Migration 0017: Atomic Asset Quota Reservations & Cleanup Queue Lifecycle Hardening
-- DO NOT APPLY AUTOMATICALLY: Drafted as part of Batch 7C verification.
--
-- Addresses:
-- 1. Concurrent upload quota race condition (10 assets / 5MB aggregate limits) via
--    row-locked atomic reservation RPC public.reserve_optimization_asset_upload.
-- 2. Cleanup queue lifecycle durability: adds status ('pending' | 'failed_permanent'),
--    max_attempts, last_attempted_at, next_retry_at, and an AFTER DELETE safeguard
--    trigger on resume_optimization_assets so out-of-band optimization cascades never
--    silently orphan private storage objects.

-- ============================================================================
-- 1. Allow 'uploading' Reservation State on resume_optimization_assets
-- ============================================================================
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.resume_optimization_assets'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.resume_optimization_assets drop constraint %I', c_name);
  end loop;
end $$;

alter table public.resume_optimization_assets
  add constraint resume_opt_assets_status_chk
  check (status in ('uploading', 'ready', 'missing_storage', 'deleting'));


-- ============================================================================
-- 2. Atomic Quota Reservation RPC (Concurrent Upload Protection)
-- ============================================================================
create or replace function public.reserve_optimization_asset_upload(
  p_optimization_id uuid,
  p_original_filename text,
  p_sanitized_reference text,
  p_clean_basename text,
  p_mime_type text,
  p_file_size_bytes bigint,
  p_sha256_checksum text
)
returns public.resume_optimization_assets
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_opt_id uuid;
  v_count bigint;
  v_total_bytes bigint;
  v_asset_id uuid;
  v_storage_path text;
  v_row public.resume_optimization_assets;
begin
  if v_user_id is null then
    raise exception 'Unauthorized: Authentication required';
  end if;

  if p_file_size_bytes is null or p_file_size_bytes <= 0 or p_file_size_bytes > 2097152 then
    raise exception 'Asset exceeds maximum file size of 2MB or is empty.';
  end if;

  if p_mime_type not in ('image/png', 'image/jpeg', 'application/pdf') then
    raise exception 'Unsupported asset MIME type: %', coalesce(p_mime_type, '');
  end if;

  if p_sha256_checksum is null or char_length(p_sha256_checksum) <> 64 then
    raise exception 'Invalid SHA-256 asset checksum.';
  end if;

  -- Lock parent optimization row to serialize concurrent uploads for this optimization
  -- even when zero asset rows exist yet.
  select ro.id
  into v_opt_id
  from public.resume_optimizations ro
  where ro.id = p_optimization_id
    and ro.user_id = v_user_id
  for update;

  if v_opt_id is null then
    raise exception 'Optimization not found or access denied.';
  end if;

  if exists (
    select 1
    from public.resume_optimization_assets a
    where a.optimization_id = p_optimization_id
      and a.status <> 'deleting'
      and lower(a.sanitized_reference) = lower(p_sanitized_reference)
  ) then
    raise exception 'An asset referencing ''%'' already exists for this optimization. Remove the existing asset explicitly before re-uploading.', p_sanitized_reference;
  end if;

  select count(*), coalesce(sum(a.file_size_bytes), 0)
  into v_count, v_total_bytes
  from public.resume_optimization_assets a
  where a.optimization_id = p_optimization_id
    and a.user_id = v_user_id
    and a.status <> 'deleting';

  if v_count >= 10 then
    raise exception 'Maximum of 10 assets allowed per optimization.';
  end if;

  if (v_total_bytes + p_file_size_bytes) > 5242880 then
    raise exception 'Total assets size cannot exceed 5MB limit.';
  end if;

  v_asset_id := gen_random_uuid();
  v_storage_path := v_user_id::text || '/' || p_optimization_id::text || '/' || v_asset_id::text || '/' || p_clean_basename;

  insert into public.resume_optimization_assets (
    id,
    user_id,
    optimization_id,
    original_filename,
    sanitized_reference,
    mime_type,
    file_size_bytes,
    storage_bucket,
    storage_path,
    sha256_checksum,
    status
  )
  values (
    v_asset_id,
    v_user_id,
    p_optimization_id,
    p_original_filename,
    p_sanitized_reference,
    p_mime_type,
    p_file_size_bytes,
    'optimizer-assets',
    v_storage_path,
    p_sha256_checksum,
    'uploading'
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.reserve_optimization_asset_upload(uuid, text, text, text, text, bigint, text) from public, anon;
grant execute on function public.reserve_optimization_asset_upload(uuid, text, text, text, text, bigint, text) to authenticated;


-- ============================================================================
-- 3. Cleanup Queue Lifecycle Hardening (Permanent Failure & Cascade Safeguard)
-- ============================================================================
alter table public.optimizer_asset_cleanup_queue
  add column if not exists status text not null default 'pending'
    check (status in ('pending', 'failed_permanent')),
  add column if not exists max_attempts integer not null default 5
    check (max_attempts > 0),
  add column if not exists last_attempted_at timestamptz,
  add column if not exists next_retry_at timestamptz not null default now();

create index if not exists optimizer_asset_cleanup_queue_retry_idx
  on public.optimizer_asset_cleanup_queue (user_id, status, next_retry_at asc);

create or replace function public.enqueue_deleted_asset_for_cleanup()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  -- Do not enqueue un-uploaded 'uploading' reservations or account deletions where auth.users row is gone.
  if old.status in ('ready', 'missing_storage')
     and exists (select 1 from auth.users u where u.id = old.user_id) then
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
  end if;

  return old;
end;
$$;

drop trigger if exists resume_opt_assets_enqueue_cleanup on public.resume_optimization_assets;
create trigger resume_opt_assets_enqueue_cleanup
  after delete on public.resume_optimization_assets
  for each row execute function public.enqueue_deleted_asset_for_cleanup();
