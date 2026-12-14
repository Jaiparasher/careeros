-- Migration 0016: Persistent Private LaTeX Asset Storage for ATS Resume Optimizer
-- DO NOT APPLY AUTOMATICALLY: Drafted as part of Batch 7.
--
-- Provides:
-- 1. Private Supabase Storage bucket 'optimizer-assets' (2MB max per file; PNG/JPEG/PDF only).
-- 2. Storage RLS policies scoped to authenticated user's <uid>/<optimization_id>/<asset_id>/... hierarchy.
-- 3. Metadata table public.resume_optimization_assets with composite ownership FK to resume_optimizations.
-- 4. Retryable orphan cleanup table public.optimizer_asset_cleanup_queue scoped by user_id.

-- ============================================================================
-- 1. Private Storage Bucket for LaTeX Optimizer Assets
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'optimizer-assets',
  'optimizer-assets',
  false,
  2097152,
  array[
    'image/png',
    'image/jpeg',
    'application/pdf'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Storage RLS policies for 'optimizer-assets'
-- Path format enforced: <auth.uid()>/<optimization_id>/<asset_id>/<sanitized_filename>
drop policy if exists "optimizer_assets_select_own" on storage.objects;
create policy "optimizer_assets_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'optimizer-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "optimizer_assets_insert_own" on storage.objects;
create policy "optimizer_assets_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'optimizer-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1
      from public.resume_optimizations ro
      where ro.id::text = (storage.foldername(name))[2]
        and ro.user_id = (select auth.uid())
    )
  );

drop policy if exists "optimizer_assets_update_own" on storage.objects;
create policy "optimizer_assets_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'optimizer-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'optimizer-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "optimizer_assets_delete_own" on storage.objects;
create policy "optimizer_assets_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'optimizer-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );


-- ============================================================================
-- 2. Persistent Optimizer Asset Metadata Table
-- ============================================================================
create table if not exists public.resume_optimization_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  optimization_id uuid not null,
  original_filename text not null,
  sanitized_reference text not null,
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'application/pdf')),
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 2097152),
  storage_bucket text not null default 'optimizer-assets' check (storage_bucket = 'optimizer-assets'),
  storage_path text not null,
  sha256_checksum text not null check (char_length(sha256_checksum) = 64),
  status text not null default 'ready' check (status in ('ready', 'missing_storage', 'deleting')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resume_opt_assets_id_user_id_key unique (id, user_id),
  constraint resume_opt_assets_opt_owner_fk foreign key (optimization_id, user_id)
    references public.resume_optimizations(id, user_id) on delete cascade,
  constraint resume_opt_assets_storage_path_uidx unique (storage_path),
  constraint resume_opt_assets_storage_path_prefix_chk check (
    storage_path like (user_id::text || '/' || optimization_id::text || '/' || id::text || '/%')
  )
);

-- Lookup index for retrieving all assets of a user's optimization
create index if not exists resume_opt_assets_user_opt_idx
  on public.resume_optimization_assets (user_id, optimization_id, created_at asc);

-- Prevent conflicting normalized LaTeX asset references within the same optimization
create unique index if not exists resume_opt_assets_opt_ref_uidx
  on public.resume_optimization_assets (optimization_id, lower(sanitized_reference))
  where (status <> 'deleting');

-- Enable RLS
alter table public.resume_optimization_assets enable row level security;

drop policy if exists "resume_opt_assets_owner_all" on public.resume_optimization_assets;
create policy "resume_opt_assets_owner_all"
  on public.resume_optimization_assets
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop trigger if exists resume_opt_assets_updated_at on public.resume_optimization_assets;
create trigger resume_opt_assets_updated_at
  before update on public.resume_optimization_assets
  for each row execute function public.set_updated_at();


-- ============================================================================
-- 3. Retryable Orphan Cleanup Queue for Private Storage Objects
-- ============================================================================
-- Tracks storage objects whose removal failed during asset/optimization deletion
-- so authenticated sessions can retry cleanup deterministically without leaving
-- permanent orphaned objects or blocking parent deletion.
create table if not exists public.optimizer_asset_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  optimization_id uuid not null,
  asset_id uuid,
  storage_bucket text not null default 'optimizer-assets'
    check (storage_bucket in ('optimizer-assets', 'career-files')),
  storage_path text not null,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint optimizer_asset_cleanup_queue_path_uidx unique (storage_bucket, storage_path),
  constraint optimizer_asset_cleanup_queue_prefix_chk check (
    storage_path like (user_id::text || '/%')
  )
);

create index if not exists optimizer_asset_cleanup_queue_user_idx
  on public.optimizer_asset_cleanup_queue (user_id, created_at asc);

alter table public.optimizer_asset_cleanup_queue enable row level security;

drop policy if exists "optimizer_asset_cleanup_queue_owner_all" on public.optimizer_asset_cleanup_queue;
create policy "optimizer_asset_cleanup_queue_owner_all"
  on public.optimizer_asset_cleanup_queue
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop trigger if exists optimizer_asset_cleanup_queue_updated_at on public.optimizer_asset_cleanup_queue;
create trigger optimizer_asset_cleanup_queue_updated_at
  before update on public.optimizer_asset_cleanup_queue
  for each row execute function public.set_updated_at();
