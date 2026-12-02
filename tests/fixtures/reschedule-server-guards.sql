-- Reviewed server definitions, remapped to synthetic organization and clinic IDs.
-- For in-memory tests only; never install this fixture in a clinical project.
CREATE OR REPLACE FUNCTION public.atlas_guard_mbst_day()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare local_day date; active_count int; previous_end timestamptz; next_start timestamptz;
begin
  if new.deleted_at is not null or new.status in ('cancelled','no_show')
     or coalesce(new.services::text,'') not ilike '%mbst%' then return new; end if;
  if tg_op='UPDATE' and old.patient_id=new.patient_id and old.starts_at=new.starts_at
     and old.ends_at=new.ends_at and old.services=new.services
     and old.status not in ('cancelled','no_show') and old.deleted_at is null then return new; end if;
  local_day := (new.starts_at at time zone 'Europe/Madrid')::date;
  perform pg_advisory_xact_lock(hashtextextended('atlas-mbst:'||new.patient_id::text||':'||local_day::text,0));
  select count(*),max(ends_at),min(starts_at) into active_count,previous_end,next_start
    from public.appointments
    where patient_id=new.patient_id and clinic_id=new.clinic_id and id is distinct from new.id
      and (starts_at at time zone 'Europe/Madrid')::date=local_day
      and status not in ('cancelled','no_show') and deleted_at is null
      and services::text ilike '%mbst%';
  if active_count>=2 then
    raise exception 'Este paciente ya tiene dos MBST el %. No se puede añadir otra.',local_day;
  end if;
  if active_count>0 and nullif(new.metadata->>'planId','') is not null
     and (new.starts_at>previous_end+interval '15 minutes'
          or next_start>new.ends_at+interval '15 minutes') then
    raise exception 'Las MBST automáticas del mismo día deben quedar en una sola visita, sin separar mañana y tarde.';
  end if;
  return new;
end;$function$;

CREATE OR REPLACE FUNCTION public.atlas_murcia_reject_holiday_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  agenda jsonb;
  holiday_date date;
  holiday_name text;
BEGIN
  IF NEW.organization_id IS DISTINCT FROM '10000000-0000-0000-0000-000000000001'::uuid
     OR NEW.clinic_id IS DISTINCT FROM '20000000-0000-0000-0000-000000000001'::uuid THEN
    RETURN NEW;
  END IF;
  IF NEW.deleted_at IS NOT NULL OR NEW.status = 'cancelled' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.starts_at IS NOT DISTINCT FROM OLD.starts_at
       AND NEW.ends_at IS NOT DISTINCT FROM OLD.ends_at
       AND NEW.clinic_id IS NOT DISTINCT FROM OLD.clinic_id
       AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id
       AND OLD.deleted_at IS NULL AND OLD.status <> 'cancelled' THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.starts_at IS NULL OR NEW.ends_at IS NULL OR NEW.ends_at <= NEW.starts_at THEN RETURN NEW; END IF;
  SELECT s.payload INTO agenda FROM public.clinic_settings s
    WHERE s.organization_id = NEW.organization_id AND s.clinic_id = NEW.clinic_id AND s.section = 'agenda';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'No se pudo comprobar el calendario de cierres de FisioSport Murcia.';
  END IF;
  SELECT (h.value->>'date')::date, coalesce(nullif(h.value->>'name',''),'Festivo')
    INTO holiday_date, holiday_name
    FROM jsonb_array_elements(coalesce(agenda->'holidays','[]'::jsonb)) h(value)
    WHERE h.value->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND NEW.starts_at < (((h.value->>'date')::date + 1)::timestamp AT TIME ZONE 'Europe/Madrid')
      AND NEW.ends_at > ((h.value->>'date')::date::timestamp AT TIME ZONE 'Europe/Madrid')
    ORDER BY h.value->>'date' LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = format('Festivo / Clínica cerrada: FisioSport Murcia permanece cerrada el %s (%s). No se permiten reservas ni asignaciones de citas.',to_char(holiday_date,'DD/MM/YYYY'),holiday_name);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.atlas_prevent_appointment_conflicts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare conflict_kind text; new_professional_minutes integer;
begin
  if tg_op='UPDATE' and old.deleted_at is null and old.status<>'cancelled'
     and row(new.organization_id,new.clinic_id,new.patient_id,new.starts_at,new.ends_at,new.resources,new.professionals,new.forced)
         is not distinct from row(old.organization_id,old.clinic_id,old.patient_id,old.starts_at,old.ends_at,old.resources,old.professionals,old.forced)
  then return new; end if;
  if new.deleted_at is not null or new.status = 'cancelled' then return new; end if;
  if new.ends_at <= new.starts_at then
    raise exception using errcode='22007', message='La hora de fin debe ser posterior a la hora de inicio.';
  end if;
  if current_setting('atlas.migration_mode', true) = 'on'
     and coalesce(new.metadata->>'migration_source','') = 'koibox'
     and coalesce(new.metadata->>'migration_run_id','') <> '' then
    return new;
  end if;
  if coalesce(new.forced,false) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.clinic_id::text, 0));

  if exists (
    select 1 from public.appointments a
    where a.clinic_id = new.clinic_id and a.id <> new.id and a.deleted_at is null and a.status <> 'cancelled'
      and a.starts_at < new.ends_at and new.starts_at < a.ends_at
      and a.patient_id = new.patient_id
  ) then conflict_kind := 'patient';
  -- Un equipo choca si en algún instante de la cita nueva ya hay tantas citas como unidades.
  -- La ocupación máxima se da siempre al inicio de alguna cita, así que basta con mirar esos instantes.
  elsif exists (
    with overl as (
      select a.starts_at, a.ends_at, nr.resource
      from jsonb_array_elements_text(coalesce(new.resources,'[]'::jsonb)) nr(resource)
      join public.appointments a
        on a.clinic_id = new.clinic_id and a.id <> new.id and a.deleted_at is null and a.status <> 'cancelled'
       and a.starts_at < new.ends_at and new.starts_at < a.ends_at
       and coalesce(a.resources,'[]'::jsonb) ? nr.resource
    ), instants as (
      select nr.resource, new.starts_at as t from jsonb_array_elements_text(coalesce(new.resources,'[]'::jsonb)) nr(resource)
      union select resource, starts_at from overl where starts_at > new.starts_at
    )
    select 1 from instants i
    where (select count(*) from overl o where o.resource = i.resource and o.starts_at <= i.t and i.t < o.ends_at)
          >= public.atlas_resource_capacity(i.resource)
  ) then conflict_kind := 'resource';
  else
    -- Profesionales: cada cita ocupa al profesional solo los minutos que reserva desde su inicio
    -- (por ejemplo, Neuromodulación + Osteopatía, 45 min de una cita de 60), igual que la agenda.
    new_professional_minutes := public.atlas_professional_minutes(new.services, new.metadata, new.starts_at, new.ends_at);
    if new_professional_minutes > 0 and exists (
      select 1 from public.appointments a
      cross join lateral (select public.atlas_professional_minutes(a.services, a.metadata, a.starts_at, a.ends_at) as minutes) am
      where a.clinic_id = new.clinic_id and a.id <> new.id and a.deleted_at is null and a.status <> 'cancelled'
        and a.starts_at < new.ends_at and new.starts_at < a.ends_at
        and exists (
          select 1 from jsonb_array_elements_text(coalesce(new.professionals,'[]'::jsonb)) np
          join jsonb_array_elements_text(coalesce(a.professionals,'[]'::jsonb)) ap on ap.value=np.value
        )
        and am.minutes > 0
        and a.starts_at < new.starts_at + make_interval(mins => new_professional_minutes)
        and new.starts_at < a.starts_at + make_interval(mins => am.minutes)
    ) then conflict_kind := 'professional';
    end if;
  end if;

  if conflict_kind is not null then
    raise exception using errcode='23P01',
      message=case conflict_kind
        when 'patient' then 'El paciente ya tiene otra cita en ese horario.'
        when 'resource' then 'Uno de los equipos o recursos ya está reservado.'
        else 'Uno de los profesionales ya está ocupado.'
      end;
  end if;
  return new;
end;
$function$;

create table public.clinic_settings(organization_id uuid,clinic_id uuid,section text,payload jsonb);
insert into public.clinic_settings values('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','agenda','{"holidays":[{"date":"2027-02-04","name":"Cierre ficticio"}]}');
grant select on public.clinic_settings to authenticated;
create trigger synthetic_reviewed_holidays before insert or update of starts_at,ends_at,status on public.appointments for each row execute function public.atlas_murcia_reject_holiday_booking();
create trigger synthetic_reviewed_mbst before insert or update of starts_at,ends_at,status on public.appointments for each row execute function public.atlas_guard_mbst_day();
