-- Reconocimiento privado al aceptar. La comprobación del panel recupera atribuciones tardías.
create or replace function atlas_private.recognize_accepted_budget(
  p_organization_id uuid, p_clinic_id uuid, p_budget_id uuid
) returns void language plpgsql security invoker set search_path = '' as $recognition$
begin
 with accepted as (
  select b.id,b.patient_id,b.accepted_at,b.metadata
  from public.budgets b
  where b.organization_id=p_organization_id and b.clinic_id=p_clinic_id
    and b.deleted_at is null and b.status='accepted'
    and b.accepted_at>=timestamptz '2026-12-29 15:51:57.772665+00'
    and (p_budget_id is null or b.id=p_budget_id)
 ), candidates as (
  select b.id,b.accepted_at,a.id valuation_id, evaluator.user_id evaluator_id, presenter.user_id presenter_id
  from accepted b
  join lateral (
   select ap.id,ap.professionals
   from public.appointments ap
   where ap.organization_id=p_organization_id and ap.clinic_id=p_clinic_id
     and ap.patient_id=b.patient_id and ap.deleted_at is null and ap.status='completed'
     and ap.starts_at between b.accepted_at-interval '14 days' and b.accepted_at
     and exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(ap.services)='array' then ap.services else '[]'::jsonb end) s(label)
                 where translate(lower(regexp_replace(btrim(coalesce(s.label,'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun') ~ '(valoraci|1.*consulta)')
   order by ap.starts_at desc, ap.id limit 1
  ) a on true
  left join lateral (
   select (array_agg(distinct pr.user_id))[1] user_id
   from public.profiles pr join public.memberships m on m.user_id=pr.user_id
   where m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id)
     and m.role in ('owner','therapist')
     and translate(lower(regexp_replace(btrim(coalesce(pr.full_name,'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun') = translate(lower(regexp_replace(btrim(coalesce(coalesce(nullif(btrim(b.metadata->>'valuation_professional'),''),
       case when jsonb_typeof(a.professionals)='array' then
         case when jsonb_array_length(a.professionals)=1 then a.professionals->>0 end
       end),'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun')
   having count(distinct pr.user_id)=1
  ) evaluator on true
  left join lateral (
   select (array_agg(distinct pr.user_id))[1] user_id
   from public.profiles pr join public.memberships m on m.user_id=pr.user_id
   where m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id)
     and m.role in ('reception','assistant')
     and case when nullif(btrim(b.metadata->>'budget_presenter_user_id'),'') is not null
       then pr.user_id::text=lower(btrim(b.metadata->>'budget_presenter_user_id'))
       else translate(lower(regexp_replace(btrim(coalesce(pr.full_name,'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun')=translate(lower(regexp_replace(btrim(coalesce(b.metadata->>'budget_presenter_name','')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun')
     end
   having count(distinct pr.user_id)=1
  ) presenter on true
 )
 insert into public.objective_notifications
  (organization_id,clinic_id,recipient_user_id,kind,period,title,body,payload,dedupe_key)
 select p_organization_id,p_clinic_id,r.recipient_id,'personal_sale',
   date_trunc('month',c.accepted_at at time zone 'Europe/Madrid')::date,
   '¡Presupuesto aceptado!',
   '🎉 ¡Enhorabuena! Tu trabajo ha contribuido a que se acepte un presupuesto. Gracias por tu aportación al equipo.',
   '{}'::jsonb,'sale:'||c.id
 from candidates c
 cross join lateral (select distinct recipient_id from unnest(array[c.evaluator_id,c.presenter_id])
                     as recipient(recipient_id) where recipient_id is not null) r
 on conflict do nothing;

end;
$recognition$;
revoke all on function atlas_private.recognize_accepted_budget(uuid,uuid,uuid) from public,anon,authenticated;

create or replace function atlas_private.on_budget_accepted()
returns trigger language plpgsql security definer set search_path = '' as $trigger$
begin
  if new.status='accepted' and new.deleted_at is null then
    if tg_op='INSERT' or old.status is distinct from 'accepted' then
      perform atlas_private.recognize_accepted_budget(new.organization_id,new.clinic_id,new.id);
    end if;
  end if;
  return new;
exception when others then
  -- El panel reintenta el aviso sin impedir el guardado del presupuesto.
  raise warning 'No se pudo registrar la felicitación de aceptación (%)', SQLSTATE;
  return new;
end;
$trigger$;
revoke all on function atlas_private.on_budget_accepted() from public,anon,authenticated;

create or replace trigger atlas_budget_acceptance_recognition
after insert or update of status on public.budgets
for each row execute function atlas_private.on_budget_accepted();

CREATE OR REPLACE FUNCTION public.atlas_objectives_snapshot(p_organization_id uuid, p_clinic_id uuid, p_period date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_period date:=coalesce(date_trunc('month',p_period)::date,date_trunc('month',timezone('Europe/Madrid',now()))::date);v_values jsonb;v_targets jsonb;v_settings jsonb;v_now timestamptz:=now();v_hour timestamptz;v_previous jsonb;v_summary text;v_metric record;
begin
 if not public.atlas_objectives_is_member(p_organization_id,p_clinic_id) then raise exception 'Acceso no autorizado';end if;
 v_values:=public.atlas_objectives_calculate(p_organization_id,p_clinic_id,v_period);
 v_targets:=public.atlas_objectives_resolve_targets(p_organization_id,p_clinic_id,v_period);
 select coalesce((select jsonb_build_object('sound_key',sound_key,'hourly_frequency_minutes',hourly_frequency_minutes,'opening_hours',opening_hours) from public.objective_settings where clinic_id=p_clinic_id),jsonb_build_object('sound_key','caja-wow','hourly_frequency_minutes',60)) into v_settings;
 for v_metric in select key,value from jsonb_each(v_targets) loop
  if (v_metric.value#>>'{}')::numeric>0 and coalesce((v_values->>v_metric.key)::numeric,0)>=(v_metric.value#>>'{}')::numeric then
   insert into public.objective_notifications(organization_id,clinic_id,recipient_user_id,kind,period,metric,title,body,payload,dedupe_key)
   select p_organization_id,p_clinic_id,m.user_id,'goal_reached',v_period,v_metric.key,'¡Objetivo conseguido!','¡Murcia ha alcanzado el objetivo de '||case v_metric.key when 'revenue' then 'Facturación' when 'mbst_sessions' then 'MBST' when 'bomba_sessions' then 'Bomba' when 'brains_sessions' then 'Brains' else 'Robot' end||'! ¡Vamos, equipo!',jsonb_build_object('values',v_values,'target',v_metric.value),'goal:'||p_clinic_id||':'||v_period||':'||v_metric.key
   from public.memberships m where m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id) on conflict do nothing;
  end if;
 end loop;
 v_hour:=date_bin(make_interval(mins=>coalesce((v_settings->>'hourly_frequency_minutes')::integer,60)),v_now,timestamptz '2000-01-01 00:00:00+00');select values into v_previous from public.objective_progress_snapshots where clinic_id=p_clinic_id and period=v_period and snapshot_hour<v_hour order by snapshot_hour desc limit 1;
 insert into public.objective_progress_snapshots(organization_id,clinic_id,period,snapshot_hour,values) values(p_organization_id,p_clinic_id,v_period,v_hour,v_values) on conflict(clinic_id,snapshot_hour) do update set values=excluded.values;
 if v_previous is not null
  and coalesce(v_settings->'opening_hours','{}'::jsonb) ? (extract(isodow from timezone('Europe/Madrid',v_now))::integer)::text
  and timezone('Europe/Madrid',v_now)::time between (v_settings->'opening_hours'->(extract(isodow from timezone('Europe/Madrid',v_now))::integer)::text->>0)::time and (v_settings->'opening_hours'->(extract(isodow from timezone('Europe/Madrid',v_now))::integer)::text->>1)::time
  and exists(select 1 from jsonb_each_text(v_values) n left join jsonb_each_text(v_previous) p using(key) where n.value::numeric>coalesce(p.value::numeric,0)) then
  v_summary:='🚀 Avance de Murcia: '||(select string_agg(case n.key when 'revenue' then 'Facturación '||round(n.value::numeric)||' €' when 'mbst_sessions' then 'MBST '||n.value when 'bomba_sessions' then 'Bomba '||n.value when 'brains_sessions' then 'Brains '||n.value else 'Robot '||n.value end,' · ') from jsonb_each_text(v_values) n left join jsonb_each_text(v_previous) p using(key) where n.value::numeric>coalesce(p.value::numeric,0));
  insert into public.objective_notifications(organization_id,clinic_id,recipient_user_id,kind,period,title,body,payload,dedupe_key)
  select p_organization_id,p_clinic_id,m.user_id,'hourly_progress',v_period,'¡Seguimos avanzando!',v_summary,jsonb_build_object('values',v_values),'hour:'||p_clinic_id||':'||v_hour from public.memberships m where m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id) on conflict do nothing;
 end if;
 perform atlas_private.recognize_accepted_budget(p_organization_id,p_clinic_id,null);
 return jsonb_build_object('period',v_period,'clinics',jsonb_build_array(
  jsonb_build_object('name','Murcia','live',true,'values',v_values,'targets',v_targets),
  jsonb_build_object('name','Alicante','live',false,'values',jsonb_build_object('revenue',0,'mbst_sessions',0,'bomba_sessions',0,'brains_sessions',0,'robot_traction_sessions',0),'targets',jsonb_build_object('revenue',65000,'mbst_sessions',250,'bomba_sessions',100,'brains_sessions',0,'robot_traction_sessions',110)),
  jsonb_build_object('name','Barcelona','live',false,'values',jsonb_build_object('revenue',0,'mbst_sessions',0,'bomba_sessions',0,'brains_sessions',0,'robot_traction_sessions',0),'targets',jsonb_build_object('revenue',0,'mbst_sessions',0,'bomba_sessions',0,'brains_sessions',0,'robot_traction_sessions',0))
 ),'settings',v_settings,'notifications',(select coalesce(jsonb_agg(n order by n.created_at),'[]'::jsonb) from public.objective_notifications n where n.recipient_user_id=(select auth.uid()) and n.acknowledged_at is null and n.kind<>'personal_sale'));
end $function$;
