-- Read-only aggregate proposal. Run only after production review is authorized.
-- No names, identifiers, appointment rows, message text or clinical content are returned.
-- Supply the verified Murcia organization and clinic as $1 and $2.
select count(*) as appointments_with_pending_request,
       count(distinct patient_id) as patients_with_pending_request,
       count(*) filter(where ends_at<=now()) as past_appointments_with_pending_request,
       count(*) filter(where status='completed') as completed_with_stale_request
from public.appointments
where organization_id=$1::uuid and clinic_id=$2::uuid and deleted_at is null
  and metadata->'cancellationRequest'->>'status'='pending';
select count(*) as unidentified_requests,
       count(distinct patient_id) as patients_with_unidentified_request
from public.atlas_internal_tasks
where organization_id=$1::uuid and clinic_id=$2::uuid
  and source_label like 'whatsapp-cancellation-review:%'
  and status in ('pending','in_progress','snoozed');
-- A past appointment is not evidence that treatment was performed.
-- Never mass-complete or mass-cancel records from these counts.
