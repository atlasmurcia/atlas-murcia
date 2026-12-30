-- One open reception call per lead, including calls saved by the existing FlowAtlas editor.
create unique index atlas_murcia_flow_call_once
on public.atlas_internal_tasks (organization_id, clinic_id, lead_id)
where clinic_id = '0b741520-b7dc-48a2-9f79-3ef6b74258d4'
  and task_type = 'llamada' and area = 'recepcion' and lead_id is not null
  and status in ('pending','in_progress','snoozed');

create function public.atlas_reschedule_lead_call(
  p_lead_id uuid, p_local_time timestamp without time zone, p_note text,
  p_task_id uuid, p_task_version timestamptz
) returns jsonb
language plpgsql security invoker set search_path = ''
as $call$
declare
  org constant uuid := '4908e607-19bd-4139-a4b4-646c585f0cbf';
  clinic constant uuid := '0b741520-b7dc-48a2-9f79-3ef6b74258d4';
  actor uuid := auth.uid();
  due timestamptz := p_local_time at time zone 'Europe/Madrid';
  note text := nullif(btrim(p_note),'');
  linked jsonb;
  contact jsonb;
  pending public.atlas_internal_tasks%rowtype;
  previous_due timestamptz;
  previous_note text;
  label text;
  title text;
begin
  if actor is null or not (
    public.has_clinic_permission(org,clinic,'agenda_write')
    and public.has_clinic_permission(org,clinic,'agenda_read')
    and public.has_clinic_permission(org,clinic,'patients_write')
    and public.has_clinic_permission(org,clinic,'patients_read')
  ) then raise exception 'Se requieren permisos de edición de leads y tareas.'; end if;
  if due is null or not isfinite(due) or due <= clock_timestamp()
     or p_local_time <> date_trunc('minute',p_local_time) then
    raise exception 'Elige una fecha y hora futuras.';
  end if;
  if (due at time zone 'Europe/Madrid') <> p_local_time
     or ((due - interval '1 hour') at time zone 'Europe/Madrid') = p_local_time then
    raise exception 'Esa hora coincide con el cambio de horario. Elige otra hora.';
  end if;
  if length(note)>2000 then raise exception 'Las observaciones admiten hasta 2000 caracteres.'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(clinic::text || ':call:' || p_lead_id::text,0));
  linked := public.atlas_wa_lead_context(p_lead_id);
  contact := linked->'lead';
  if contact->>'organization_id' is distinct from org::text
     or contact->>'clinic_id' is distinct from clinic::text
     or contact->>'status' = 'duplicate'
     or contact#>>'{metadata,no_contact}' = 'true'
     or contact#>>'{metadata,whatsapp_pause,at}' is null
     or contact#>>'{metadata,whatsapp_pause,reviewed_at}' is not null
     or linked#>>'{conversation,blocked}' is distinct from 'false'
     or linked->>'ambiguous' is distinct from 'false' then
    raise exception 'El contacto ha cambiado o requiere revisión. Vuelve a abrir el lead.';
  end if;
  select * into pending from public.atlas_internal_tasks
    where organization_id=org and clinic_id=clinic and lead_id=p_lead_id
      and task_type='llamada' and area='recepcion' and status in ('pending','in_progress','snoozed')
    for update;
  if pending.id is not null and pending.due_at=due and pending.status='pending'
     and (note is null or pending.notes=note) then
    return jsonb_build_object('id',pending.id,'due_at',due,'unchanged',true);
  end if;
  if pending.id is distinct from p_task_id or pending.updated_at is distinct from p_task_version then
    raise exception 'La llamada ha cambiado. Cierra y vuelve a abrir la programación.';
  end if;
  if pending.id is null then
    title := left('Llamar más adelante: ' || trim(concat_ws(' ',contact->>'first_name',contact->>'last_name')),180);
    insert into public.atlas_internal_tasks(organization_id,clinic_id,lead_id,patient_id,source_label,
      title,task_type,area,status,due_at,notes,assigned_name,created_by,updated_by)
    values(org,clinic,p_lead_id,(contact->>'patient_id')::uuid,'flowatlas-call-follow-up:' || p_lead_id,
      title,'llamada','recepcion','pending',due,note,contact->>'assigned_name',actor,actor)
    returning * into pending;
    label := 'Llamada programada';
  else
    previous_due := pending.due_at;
    previous_note := pending.notes;
    update public.atlas_internal_tasks set due_at=due,notes=coalesce(note,notes),
      status='pending',updated_at=clock_timestamp(),updated_by=actor
    where id=pending.id and clinic_id=clinic and organization_id=org
    returning * into pending;
    label := 'Llamada reprogramada';
  end if;
  insert into public.lead_activities(organization_id,clinic_id,lead_id,activity_type,summary,outcome,completed_at,created_by,metadata)
  values(org,clinic,p_lead_id,'note',label || ' · ' || to_char(p_local_time,'DD/MM/YYYY HH24:MI'),
    pending.notes,now(),actor,jsonb_build_object('origin','flowatlas_call','task_id',pending.id,
      'due_at',due,'previous_due_at',previous_due,'previous_note',previous_note));
  return jsonb_build_object('id',pending.id,'due_at',due,'unchanged',false);
end;
$call$;
revoke all on function public.atlas_reschedule_lead_call(uuid,timestamp,text,uuid,timestamptz) from public, anon;
grant execute on function public.atlas_reschedule_lead_call(uuid,timestamp,text,uuid,timestamptz) to authenticated;
