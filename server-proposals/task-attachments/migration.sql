begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'atlas-task-private',
  'atlas-task-private',
  false,
  20971520,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'text/plain',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.atlas_internal_task_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  clinic_id uuid not null,
  task_id uuid not null references public.atlas_internal_tasks(id) on delete cascade,
  storage_path text not null unique,
  original_filename text not null,
  mime_type text,
  size_bytes bigint not null check (size_bytes >= 0),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists atlas_internal_task_attachments_task_idx
  on public.atlas_internal_task_attachments (organization_id, clinic_id, task_id, created_at);

alter table public.atlas_internal_task_attachments enable row level security;

grant select, insert, delete on public.atlas_internal_task_attachments to authenticated;

drop policy if exists atlas_internal_task_attachments_read on public.atlas_internal_task_attachments;
create policy atlas_internal_task_attachments_read
  on public.atlas_internal_task_attachments for select to authenticated
  using (
    has_clinic_permission(organization_id, clinic_id, 'agenda_read')
    and exists (
      select 1 from public.atlas_internal_tasks t
      where t.id = atlas_internal_task_attachments.task_id and t.organization_id = atlas_internal_task_attachments.organization_id and t.clinic_id = atlas_internal_task_attachments.clinic_id
    )
  );

drop policy if exists atlas_internal_task_attachments_insert on public.atlas_internal_task_attachments;
create policy atlas_internal_task_attachments_insert
  on public.atlas_internal_task_attachments for insert to authenticated
  with check (
    has_clinic_permission(organization_id, clinic_id, 'agenda_write')
    and exists (
      select 1 from public.atlas_internal_tasks t
      where t.id = task_id and t.organization_id = organization_id and t.clinic_id = clinic_id
    )
  );

drop policy if exists atlas_internal_task_attachments_delete on public.atlas_internal_task_attachments;
create policy atlas_internal_task_attachments_delete
  on public.atlas_internal_task_attachments for delete to authenticated
  using (
    has_clinic_permission(organization_id, clinic_id, 'agenda_write')
    and exists (
      select 1 from public.atlas_internal_tasks t
      where t.id = task_id and t.organization_id = organization_id and t.clinic_id = clinic_id
    )
  );

drop policy if exists atlas_task_files_insert on storage.objects;
create policy atlas_task_files_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'atlas-task-private'
    and (storage.foldername(name))[3] = 'task-attachments'
    and exists (
      select 1 from public.atlas_internal_tasks t
      where t.id::text = (storage.foldername(name))[4]
        and t.organization_id::text = (storage.foldername(name))[1]
        and t.clinic_id::text = (storage.foldername(name))[2]
        and has_clinic_permission(t.organization_id, t.clinic_id, 'agenda_write')
    )
  );

drop policy if exists atlas_task_files_select on storage.objects;
create policy atlas_task_files_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'atlas-task-private'
    and exists (
      select 1 from public.atlas_internal_task_attachments a
      where a.storage_path = name
        and has_clinic_permission(a.organization_id, a.clinic_id, 'agenda_read')
    )
  );

drop policy if exists atlas_task_files_delete on storage.objects;
create policy atlas_task_files_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'atlas-task-private'
    and (storage.foldername(name))[3] = 'task-attachments'
    and exists (
      select 1 from public.atlas_internal_tasks t
      where t.id::text = (storage.foldername(name))[4]
        and t.organization_id::text = (storage.foldername(name))[1]
        and t.clinic_id::text = (storage.foldername(name))[2]
        and has_clinic_permission(t.organization_id, t.clinic_id, 'agenda_write')
    )
  );

commit;