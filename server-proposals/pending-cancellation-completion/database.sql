-- Candidate only. Compare installed definitions and policies before installation. No historical UPDATE.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create or replace function public.atlas_guard_cancellation_request()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare request jsonb; unresolved boolean;
begin
  request := old.metadata->'cancellationRequest';
  if tg_op = 'DELETE' then
    if request->>'status' = 'pending' then raise exception 'Tramita la cancelación antes de eliminar la cita'; end if;
    return old;
  end if;
  if request->>'status' = 'pending' then
    if new.deleted_at is not null then
      raise exception 'Tramita la cancelación antes de eliminar la cita';
    end if;
    if new.status = 'cancelled' then
      if auth.uid() is null then raise exception 'La cancelación pendiente requiere gestión de recepción'; end if;
      request := request || jsonb_build_object('status', 'resolved', 'resolvedAt', now(), 'resolvedBy', auth.uid());
      new.metadata := coalesce(new.metadata, '{}'::jsonb) || jsonb_build_object('cancellationRequest', request);
    elsif new.status = 'completed' then
      if auth.uid() is null or not public.has_clinic_permission(new.organization_id,new.clinic_id,'agenda_write')
         or not public.has_clinic_permission(new.organization_id,new.clinic_id,'clinical_write') then
        raise exception 'No tienes permiso para resolver la cancelación y registrar la sesión';
      end if;
      if new.metadata->'cancellationRequest'->>'resolution' is distinct from 'performed'
         or nullif(btrim(new.metadata->'cancellationRequest'->>'resolutionReason'),'') is null
         or new.metadata->'attendance'->>'status' is distinct from 'completed'
         or new.metadata->'attendance'->>'sessionConsumed' is distinct from 'true'
         or not exists(select 1 from public.clinical_records c where c.organization_id=new.organization_id
             and c.clinic_id=new.clinic_id and c.patient_id=new.patient_id and c.deleted_at is null
             and c.client_ref='appointment-completion:'||new.id::text||':'||(new.metadata->>'completionOperationId')
             and c.professional_id=auth.uid()) then
        raise exception 'Revisa la solicitud e indica por qué la sesión sí se realizó antes de guardarla';
      end if;
      if (to_jsonb(new)-'metadata'-'status'-'updated_at') is distinct from (to_jsonb(old)-'metadata'-'status'-'updated_at') then
        raise exception 'Resolver la cancelación no puede cambiar la cita ni su planificación';
      end if;
      request := request || jsonb_build_object('status','resolved','resolution','performed',
        'resolutionReason',btrim(new.metadata->'cancellationRequest'->>'resolutionReason'),
        'resolvedAt',now(),'resolvedBy',auth.uid());
      new.metadata := coalesce(new.metadata,'{}'::jsonb)||jsonb_build_object('cancellationRequest',request);
    else
      if new.status not in ('pending', 'confirmed') then raise exception 'La cita está pendiente de cancelación'; end if;
      if new.status = 'confirmed'
         or (new.metadata->>'appointmentConfirmationStatus' = 'confirmed' and old.metadata->>'appointmentConfirmationStatus' is distinct from 'confirmed')
         or (new.metadata->>'whatsappConfirmationStatus' = 'confirmed' and old.metadata->>'whatsappConfirmationStatus' is distinct from 'confirmed') then
        raise exception 'Recepción debe gestionar la cancelación antes de confirmar';
      end if;
      -- Preserve the request even if a stale browser save omitted it.
      if jsonb_typeof(new.metadata->'cancellationRequest'->'inboundMessageIds') = 'array' then
        request := request || jsonb_build_object('inboundMessageIds',
          (select jsonb_agg(distinct value) from jsonb_array_elements(
            coalesce(request->'inboundMessageIds','[]'::jsonb) || (new.metadata->'cancellationRequest'->'inboundMessageIds'))));
      end if;
      new.metadata := coalesce(new.metadata, '{}'::jsonb) || jsonb_build_object('cancellationRequest', request);
    end if;
  end if;
  if new.metadata->'cancellationRequest'->>'status' = 'pending' then
    new.status := 'pending';
    new.metadata := (coalesce(new.metadata, '{}'::jsonb)
      - 'appointmentConfirmationAt' - 'whatsappConfirmationAt' - 'appointmentConfirmationByName')
      || jsonb_build_object('status', 'Pendiente', 'appointmentConfirmationStatus', 'not_confirmed', 'whatsappConfirmationStatus', 'not_confirmed');
  end if;
  -- An unidentified request protects the patient's appointments until reception identifies it.
  if new.status not in ('cancelled','completed') and (new.status = 'confirmed' or new.metadata->>'appointmentConfirmationStatus' = 'confirmed' or new.metadata->>'whatsappConfirmationStatus' = 'confirmed') then
    select exists(select 1 from public.atlas_internal_tasks t
      where t.organization_id = new.organization_id and t.clinic_id = new.clinic_id
      and t.patient_id = new.patient_id and t.source_label like 'whatsapp-cancellation-review:%'
      and t.status in ('pending','in_progress','snoozed')) into unresolved;
    if unresolved then raise exception 'Hay una solicitud de cancelación pendiente de identificar en recepción'; end if;
  end if;
  return new;
end $$;

create or replace function public.atlas_guard_cancellation_task()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare appointment public.appointments%rowtype; linked_id uuid;
begin
  if old.source_label = 'whatsapp-cancellation-pending' or old.source_label like 'whatsapp-cancellation-review:%' then
    if old.status in ('pending','in_progress','snoozed') then
      if tg_op = 'DELETE' then raise exception 'La solicitud de cancelación debe conservarse hasta su gestión'; end if;
      if new.source_label is distinct from old.source_label or new.clinic_id is distinct from old.clinic_id
        or new.organization_id is distinct from old.organization_id or new.patient_id is distinct from old.patient_id then
        raise exception 'No se puede desvincular una solicitud de cancelación pendiente';
      end if;
      if new.area <> 'recepcion' or to_jsonb(new)->>'deleted_at' is not null then
        raise exception 'La solicitud pendiente debe permanecer visible en recepción';
      end if;
      if old.source_appointment_id is not null and new.source_appointment_id is distinct from old.source_appointment_id then
        raise exception 'No se puede sustituir la cita de una solicitud de cancelación';
      end if;
      if new.status not in ('pending','in_progress','snoozed') then
        if auth.uid() is null then raise exception 'Solo recepción puede completar la gestión'; end if;
        linked_id := coalesce(old.source_appointment_id, new.source_appointment_id);
        select * into appointment from public.appointments a where a.id = linked_id
          and a.organization_id = old.organization_id and a.clinic_id = old.clinic_id
          and (old.patient_id is null or a.patient_id = old.patient_id) for update;
        if not found or (appointment.status <> 'cancelled' and not coalesce((
          old.source_label='whatsapp-cancellation-pending' and old.source_appointment_id=appointment.id
          and appointment.status='completed' and appointment.metadata->'cancellationRequest'->>'status'='resolved'
          and appointment.metadata->'cancellationRequest'->>'resolution'='performed'
          and appointment.metadata->'cancellationRequest'->>'resolvedBy'=auth.uid()::text),false)) or appointment.deleted_at is not null then
          raise exception 'Identifica y resuelve la solicitud antes de cerrar la tarea';
        end if;
        if new.status <> 'completed' then raise exception 'Registra la gestión como completada'; end if;
        new.completed_at := now();
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;


create function public.atlas_complete_appointment_reviewed(
 p_organization_id uuid,p_clinic_id uuid,p_appointment_id uuid,p_expected_updated_at timestamptz,
 p_operation_id uuid,p_attendance jsonb,p_resolution_reason text,p_actor_name text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare a public.appointments%rowtype; saved public.appointments%rowtype;
 meta jsonb; attendance jsonb; stamp timestamptz:=clock_timestamp(); record_ref text; reason text;
begin
 if auth.uid() is null or not public.has_clinic_permission(p_organization_id,p_clinic_id,'agenda_read')
  or not public.has_clinic_permission(p_organization_id,p_clinic_id,'agenda_write')
  or not public.has_clinic_permission(p_organization_id,p_clinic_id,'clinical_read')
  or not public.has_clinic_permission(p_organization_id,p_clinic_id,'clinical_write') then
  raise exception 'No tienes permiso para registrar esta sesión en agenda e historia clínica';
 end if;
 if p_operation_id is null or p_expected_updated_at is null then raise exception 'Falta la versión de la cita'; end if;
 select * into a from public.appointments where id=p_appointment_id and organization_id=p_organization_id
  and clinic_id=p_clinic_id and deleted_at is null for update;
 if not found then raise exception 'No se encuentra la cita'; end if;
 if a.status='completed' and a.metadata->>'completionOperationId'=p_operation_id::text then
  if a.metadata->>'completionInputHash' is distinct from md5(jsonb_build_array(p_attendance,btrim(coalesce(p_resolution_reason,'')))::text) then
   raise exception 'La sesión ya se guardó con otros datos. Revisa el historial antes de corregirla';
  end if;
  return to_jsonb(a);
 end if;
 if a.updated_at is distinct from p_expected_updated_at then raise exception 'La cita ha cambiado. Actualiza la agenda y revisa la solicitud'; end if;
 if a.status not in ('pending','confirmed','arrived') or coalesce((a.metadata->>'historico')::boolean,false) then
  raise exception 'Esta cita no admite registrar una sesión realizada desde este flujo';
 end if;
 if jsonb_typeof(p_attendance) is distinct from 'object' or nullif(btrim(p_attendance->>'professional'),'') is null then
  raise exception 'Selecciona el profesional responsable';
 end if;
 if coalesce(p_attendance->>'decision','continue') not in ('continue','review','discharge') then raise exception 'Revisa el siguiente paso'; end if;
 reason:=btrim(coalesce(p_resolution_reason,''));meta:=coalesce(a.metadata,'{}'::jsonb);
 if meta->'cancellationRequest'->>'status'='pending' and (length(reason)<3 or length(reason)>1000) then
  raise exception 'Revisa la cancelación pendiente y explica por qué la sesión sí se realizó';
 end if;
 attendance:=jsonb_build_object('professional',p_attendance->>'professional','outcome',p_attendance->>'outcome',
  'decision',coalesce(p_attendance->>'decision','continue'),'evolutionRecorded',nullif(btrim(p_attendance->>'evolution'),'') is not null,
  'status','completed','completedAt',stamp,'recordedBy',auth.uid(),'recordedByName',p_actor_name,'sessionConsumed',true);
 record_ref:='appointment-completion:'||a.id::text||':'||p_operation_id::text;
 insert into public.clinical_records(organization_id,clinic_id,patient_id,record_type,title,content,
  professional_id,occurred_at,validated_at,client_ref,metadata)
 values(a.organization_id,a.clinic_id,a.patient_id,'evolution','Sesión realizada · '||(select string_agg(value,' + ') from jsonb_array_elements_text(a.services)),
  jsonb_build_object('record',jsonb_build_object('type',case when attendance->>'decision'='discharge' then 'Alta clínica' else 'Evolución' end,'professional',attendance->>'professional',
   'text',coalesce(nullif(btrim(p_attendance->>'evolution'),''),'Sesión realizada sin evolución clínica adicional.'),
   'createdAt',stamp,'appointmentRef',a.client_ref,'appointmentDate',to_char(a.starts_at at time zone 'Europe/Madrid','YYYY-MM-DD'),
   'appointmentTime',to_char(a.starts_at at time zone 'Europe/Madrid','HH24:MI'),'services',to_jsonb(a.services),
   'outcome',attendance->>'outcome','decision',attendance->>'decision')),
  auth.uid(),stamp,stamp,record_ref,jsonb_build_object('source','ATLAS completion reviewed','professional_name',attendance->>'professional',
   'appointment_ref',a.client_ref,'appointment_id',a.id,'plan_id',meta->>'planId','budget_id',meta->>'budgetId','session_consumed',true));
 if meta->'cancellationRequest'->>'status'='pending' then
  meta:=jsonb_set(meta,'{cancellationRequest}',(meta->'cancellationRequest')||jsonb_build_object('resolution','performed','resolutionReason',reason));
 end if;
 meta:=meta||jsonb_build_object('status','Realizada','planConflict',false,'attendance',attendance,
  'completionOperationId',p_operation_id,'completionInputHash',md5(jsonb_build_array(p_attendance,reason)::text),'last_actor_id',auth.uid(),'last_actor_name',p_actor_name,
  'history',coalesce(meta->'history','[]'::jsonb)||jsonb_build_array(jsonb_build_object('at',stamp,'user',p_actor_name,
   'action','Sesión realizada confirmada en agenda central'||case when reason<>'' then ' · Cancelación revisada: '||reason else '' end)));
 update public.appointments set status='completed',metadata=meta,updated_at=stamp where id=a.id
  and organization_id=a.organization_id and clinic_id=a.clinic_id returning * into saved;
 if not found or saved.status<>'completed' or saved.metadata->'attendance'->>'sessionConsumed' is distinct from 'true'
  or saved.starts_at is distinct from a.starts_at or saved.ends_at is distinct from a.ends_at
  or saved.services is distinct from a.services or saved.resources is distinct from a.resources
  or saved.professionals is distinct from a.professionals then raise exception 'El servidor no ha confirmado la sesión sin cambiar su planificación'; end if;
 if saved.metadata->'cancellationRequest'->>'resolution'='performed' then
  update public.atlas_internal_tasks set status='completed',completed_at=stamp,updated_at=stamp,updated_by=auth.uid()
   where organization_id=a.organization_id and clinic_id=a.clinic_id and patient_id=a.patient_id
    and source_appointment_id=a.id and source_label='whatsapp-cancellation-pending' and status in ('pending','in_progress','snoozed');
  if exists(select 1 from public.atlas_internal_tasks where organization_id=a.organization_id and clinic_id=a.clinic_id
   and source_appointment_id=a.id and source_label='whatsapp-cancellation-pending' and status in ('pending','in_progress','snoozed')) then
   raise exception 'No se ha podido resolver la tarea de esta cita';
  end if;
 end if;
 return to_jsonb(saved);
end $$;
revoke all on function public.atlas_complete_appointment_reviewed(uuid,uuid,uuid,timestamptz,uuid,jsonb,text,text) from public,anon;
grant execute on function public.atlas_complete_appointment_reviewed(uuid,uuid,uuid,timestamptz,uuid,jsonb,text,text) to authenticated;

commit;
