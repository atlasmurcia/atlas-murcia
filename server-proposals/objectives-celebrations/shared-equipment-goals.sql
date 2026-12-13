-- Robot exclusivo y renovación de metas a partir del cierre anterior.
CREATE OR REPLACE FUNCTION public.atlas_objective_metric_for_category(p_category text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select case
  when upper(trim(coalesce(p_category,'')))='MBST' then 'mbst_sessions'
  when upper(trim(coalesce(p_category,''))) in ('BOMBA','BOMBA DIAMAGNETICA') then 'bomba_sessions'
  when upper(trim(coalesce(p_category,'')))='BRAINS WAY' then 'brains_sessions'
  when upper(trim(coalesce(p_category,''))) ='ROBOT' then 'robot_traction_sessions'
 end
$function$;

CREATE OR REPLACE FUNCTION public.atlas_objectives_calculate(p_organization_id uuid, p_clinic_id uuid, p_period date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_from timestamptz;v_to timestamptz;v_revenue numeric:=0;v_sessions jsonb:='{}'::jsonb;
begin
 v_from=(date_trunc('month',p_period::timestamp) at time zone 'Europe/Madrid');v_to=v_from+interval '1 month';
 with payment_events as (
  select p.id,p.budget_id,p.appointment_id,p.metadata,p.paid_at event_at,
   case when p.payment_type='refund' then -abs(p.amount) else p.amount end signed_amount
  from public.payments p where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null and p.status in ('completed','cancelled','refunded')
  union all
  select p.id,p.budget_id,p.appointment_id,p.metadata,p.cancelled_at,-abs(p.amount)
  from public.payments p where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null and p.payment_type<>'refund' and p.cancelled_at is not null
 ) select coalesce(sum(signed_amount),0) into v_revenue from payment_events where event_at>=v_from and event_at<v_to;

 with catalog as (
  select lower(trim(s->>'name')) service_name,public.atlas_objective_metric_for_category(s->>'category') metric
  from public.clinic_settings c cross join lateral jsonb_array_elements(coalesce(c.payload->'services','[]'::jsonb)) s
  where c.organization_id=p_organization_id and c.clinic_id=p_clinic_id and c.section='sales'
 ), payment_events as (
  select p.id,p.budget_id,p.appointment_id,p.metadata,p.paid_at event_at,case when p.payment_type='refund' then -abs(p.amount) else p.amount end signed_amount
  from public.payments p where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null and p.status in ('completed','cancelled','refunded')
  union all select p.id,p.budget_id,p.appointment_id,p.metadata,p.cancelled_at,-abs(p.amount)
  from public.payments p where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null and p.payment_type<>'refund' and p.cancelled_at is not null
 ), month_events as (select * from payment_events where event_at>=v_from and event_at<v_to),
 budget_units as (
  select c.metric,sum(bl.sessions::numeric*e.signed_amount/nullif(b.total,0)) units
  from month_events e join public.budgets b on b.id=e.budget_id join public.budget_lines bl on bl.budget_id=b.id
  join catalog c on c.service_name=lower(trim(bl.service_name)) where c.metric is not null and coalesce(bl.metadata->>'line_kind','service')<>'product' group by c.metric
 ), direct_lines as (
  select e.*,coalesce(line->>'service',line->>'name',line#>>'{}') service_name,coalesce(nullif(line->>'quantity','')::numeric,nullif(line->>'sessions','')::numeric,1) quantity
  from month_events e cross join lateral jsonb_array_elements(case when jsonb_typeof(e.metadata->'invoice_lines')='array' then e.metadata->'invoice_lines' when jsonb_typeof(e.metadata->'services')='array' then e.metadata->'services' else '[]'::jsonb end) line where e.budget_id is null
 ), direct_units as (select c.metric,sum(case when e.signed_amount<0 then -abs(e.quantity) else abs(e.quantity) end) units from direct_lines e join catalog c on c.service_name=lower(trim(e.service_name)) where c.metric is not null group by c.metric),
 month_appointments as materialized (
  select a.* from public.appointments a
  where a.organization_id=p_organization_id and a.clinic_id=p_clinic_id and a.deleted_at is null and a.status='completed' and a.starts_at>=v_from and a.starts_at<v_to
 ), paid_central_appointments as materialized (
  select distinct p.appointment_id
  from public.payments p
  where p_period=date '2026-11-01' and p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null and p.appointment_id is not null
  union
  select distinct value::uuid
  from public.payments p cross join lateral jsonb_array_elements_text(coalesce(p.metadata->'group_central_appointment_ids','[]'::jsonb)) value
  where p_period=date '2026-11-01' and p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
   and value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 ), paid_client_appointments as materialized (
  select distinct value client_ref
  from public.payments p cross join lateral jsonb_array_elements_text(coalesce(p.metadata->'group_appointment_ids','[]'::jsonb)) value
  where p_period=date '2026-11-01' and p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
 ), paid_budget_services as materialized (
  select distinct b.patient_id,b.clinic_id,lower(trim(bl.service_name)) service_name
  from public.budgets b join public.budget_lines bl on bl.budget_id=b.id
  join public.payments p on p.budget_id=b.id and p.deleted_at is null and p.status='completed' and p.payment_type<>'refund' and p.cancelled_at is null
  where p_period=date '2026-11-01' and b.organization_id=p_organization_id and b.clinic_id=p_clinic_id
 ),
 gift_lines as (
  select a.id,a.client_ref,service#>>'{}' service_name
  from month_appointments a cross join lateral jsonb_array_elements(coalesce(a.services,'[]'::jsonb)) service
  left join paid_central_appointments pc on pc.appointment_id=a.id
  left join paid_client_appointments pcl on pcl.client_ref=a.client_ref
  left join paid_budget_services pbs on pbs.patient_id=a.patient_id and pbs.clinic_id=a.clinic_id and pbs.service_name=lower(trim(service#>>'{}'))
  where p_period=date '2026-11-01'
   and (coalesce((a.metadata->>'no_cost_gift')::boolean,(a.metadata->>'noCostGift')::boolean,false)
        or (pc.appointment_id is null and pcl.client_ref is null and pbs.patient_id is null))
 ), gift_units as (select c.metric,count(*)::numeric units from gift_lines g join catalog c on c.service_name=lower(trim(g.service_name)) where c.metric is not null group by c.metric),
 combined as (select metric,sum(units) units from (select * from budget_units union all select * from direct_units union all select * from gift_units) x group by metric)
 select coalesce(jsonb_object_agg(metric,round(units,1)),'{}'::jsonb) into v_sessions from combined;
 return jsonb_build_object('revenue',round(v_revenue,2),'mbst_sessions',coalesce((v_sessions->>'mbst_sessions')::numeric,0),'bomba_sessions',coalesce((v_sessions->>'bomba_sessions')::numeric,0),'brains_sessions',coalesce((v_sessions->>'brains_sessions')::numeric,0),'robot_traction_sessions',coalesce((v_sessions->>'robot_traction_sessions')::numeric,0));
end $function$;

CREATE OR REPLACE FUNCTION public.atlas_objectives_resolve_targets(
  p_organization_id uuid, p_clinic_id uuid, p_period date
) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  selected_month date := date_trunc('month', p_period)::date;
  month_cursor date;
  month_overrides jsonb;
  previous_results jsonb;
  metric_key text;
  previous_target numeric;
  achieved numeric;
  targets jsonb := '{}'::jsonb;
  metric_keys text[] := ARRAY['revenue','mbst_sessions','bomba_sessions','brains_sessions','robot_traction_sessions'];
BEGIN
  SELECT min(period) INTO month_cursor
  FROM public.management_targets
  WHERE organization_id=p_organization_id AND clinic_id=p_clinic_id
    AND period<=selected_month AND metric=ANY(metric_keys);

  WHILE month_cursor<=selected_month LOOP
    SELECT coalesce(jsonb_object_agg(metric,target_value),'{}'::jsonb) INTO month_overrides
    FROM public.management_targets
    WHERE organization_id=p_organization_id AND clinic_id=p_clinic_id
      AND period=month_cursor AND metric=ANY(metric_keys);

    previous_results := '{}'::jsonb;
    IF EXISTS (
      SELECT 1 FROM jsonb_each_text(targets) t
      WHERE t.value::numeric>0 AND NOT (month_overrides ? t.key)
    ) THEN
      previous_results := public.atlas_objectives_calculate(
        p_organization_id,p_clinic_id,(month_cursor-interval '1 month')::date);
    END IF;

    FOREACH metric_key IN ARRAY metric_keys LOOP
      IF month_overrides ? metric_key THEN
        previous_target := (month_overrides->>metric_key)::numeric;
      ELSE
        previous_target := coalesce((targets->>metric_key)::numeric,0);
        achieved := coalesce((previous_results->>metric_key)::numeric,0);
        IF previous_target>0 AND achieved>=previous_target THEN
          previous_target := achieved + CASE WHEN metric_key='revenue' THEN 5000 ELSE 10 END;
        END IF;
      END IF;
      targets := jsonb_set(targets,ARRAY[metric_key],to_jsonb(previous_target));
    END LOOP;

    month_cursor := (month_cursor+interval '1 month')::date;
  END LOOP;
  RETURN targets;
END;
$$;

REVOKE ALL ON FUNCTION public.atlas_objectives_resolve_targets(uuid,uuid,date) FROM public, anon, authenticated;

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
 with accepted as (
  select b.id,b.patient_id,b.accepted_at,b.total,b.metadata,
   coalesce((select sum(case when lower(pay.payment_type)='refund' then -abs(pay.amount)
      when pay.cancelled_at is not null then 0 else pay.amount end)
     from public.payments pay
     where pay.budget_id=b.id and pay.organization_id=b.organization_id and pay.clinic_id=b.clinic_id
       and pay.deleted_at is null and pay.status in ('completed','cancelled','refunded')),0) net_paid
  from public.budgets b
  where b.organization_id=p_organization_id and b.clinic_id=p_clinic_id
    and b.deleted_at is null and b.status='accepted' and b.total>0
    and b.accepted_at>=timestamptz '2026-11-10 00:00:00 Europe/Madrid'
 ), candidates as (
  select b.id,b.accepted_at,a.id valuation_id, evaluator.user_id evaluator_id, presenter.user_id presenter_id
  from accepted b
  join lateral (
   select ap.id,ap.professionals
   from public.appointments ap
   where ap.organization_id=p_organization_id and ap.clinic_id=p_clinic_id
     and ap.patient_id=b.patient_id and ap.deleted_at is null and ap.status='completed'
     and ap.starts_at between b.accepted_at-interval '14 days' and b.accepted_at
     and exists (select 1 from jsonb_array_elements_text(ap.services) s(label)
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
  where (coalesce(b.metadata->>'periodic_cash','')='true' or b.net_paid>=b.total)
 )
 insert into public.objective_notifications
  (organization_id,clinic_id,recipient_user_id,kind,period,title,body,payload,dedupe_key)
 select p_organization_id,p_clinic_id,r.recipient_id,'personal_sale',
   date_trunc('month',c.accepted_at at time zone 'Europe/Madrid')::date,
   '¡Tratamiento cerrado!',
   '🎉 ¡Enhorabuena! Tu trabajo ha contribuido al cierre de un tratamiento. Gracias por tu aportación al equipo.',
   '{}'::jsonb,'sale:'||c.id
 from candidates c
 cross join lateral (select distinct recipient_id from unnest(array[c.evaluator_id,c.presenter_id])
                     as recipient(recipient_id) where recipient_id is not null) r
 on conflict do nothing;
 return jsonb_build_object('period',v_period,'clinics',jsonb_build_array(
  jsonb_build_object('name','Murcia','live',true,'values',v_values,'targets',v_targets),
  jsonb_build_object('name','Alicante','live',false,'values',jsonb_build_object('revenue',0,'mbst_sessions',0,'bomba_sessions',0,'brains_sessions',0,'robot_traction_sessions',0),'targets',jsonb_build_object('revenue',65000,'mbst_sessions',250,'bomba_sessions',100,'brains_sessions',0,'robot_traction_sessions',110)),
  jsonb_build_object('name','Barcelona','live',false,'values',jsonb_build_object('revenue',0,'mbst_sessions',0,'bomba_sessions',0,'brains_sessions',0,'robot_traction_sessions',0),'targets',jsonb_build_object('revenue',0,'mbst_sessions',0,'bomba_sessions',0,'brains_sessions',0,'robot_traction_sessions',0))
 ),'settings',v_settings,'notifications',(select coalesce(jsonb_agg(n order by n.created_at),'[]'::jsonb) from public.objective_notifications n where n.recipient_user_id=(select auth.uid()) and n.acknowledged_at is null and n.kind<>'personal_sale'));
end $function$;

CREATE OR REPLACE FUNCTION public.atlas_objectives_sync_to_alicante()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault', 'net', 'pg_temp'
AS $function$
declare
  v_org uuid;v_clinic uuid;v_period date:=date_trunc('month',timezone('Europe/Madrid',now()))::date;
  v_values jsonb;v_targets jsonb;v_token text;v_url text;v_key text;v_body jsonb;v_request_id bigint;
begin
  select c.organization_id,c.id into v_org,v_clinic from public.clinics c
  where c.active and (lower(trim(c.name))='murcia' or lower(trim(c.city))='murcia') order by c.created_at limit 1;
  if v_clinic is null then raise exception 'No se encontró la clínica de Murcia';end if;
  v_values:=public.atlas_objectives_calculate(v_org,v_clinic,v_period);
  v_targets:=public.atlas_objectives_resolve_targets(v_org,v_clinic,v_period);
  select decrypted_secret into v_token from vault.decrypted_secrets where name='atlas_alicante_objectives_sync_token';
  select decrypted_secret into v_url from vault.decrypted_secrets where name='atlas_alicante_objectives_sync_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name='atlas_alicante_publishable_key';
  if v_token is null or v_url is null or v_key is null then raise exception 'Falta la configuración segura de sincronización';end if;
  v_body:=jsonb_build_object(
    'p_sync_token',v_token,'p_source_clinic','Murcia','p_period',v_period,'p_generated_at',now(),
    'p_revenue',coalesce((v_values->>'revenue')::numeric,0),'p_mbst_sessions',coalesce((v_values->>'mbst_sessions')::numeric,0),
    'p_bomba_sessions',coalesce((v_values->>'bomba_sessions')::numeric,0),'p_robot_traction_sessions',coalesce((v_values->>'robot_traction_sessions')::numeric,0),
    'p_brains_sessions',coalesce((v_values->>'brains_sessions')::numeric,0),'p_revenue_target',coalesce((v_targets->>'revenue')::numeric,0),
    'p_mbst_target',coalesce((v_targets->>'mbst_sessions')::numeric,0),'p_bomba_target',coalesce((v_targets->>'bomba_sessions')::numeric,0),
    'p_robot_traction_target',coalesce((v_targets->>'robot_traction_sessions')::numeric,0),'p_brains_target',coalesce((v_targets->>'brains_sessions')::numeric,0)
  );
  select net.http_post(url=>v_url,headers=>jsonb_build_object('Content-Type','application/json','apikey',v_key,'Authorization','Bearer '||v_key),body=>v_body,timeout_milliseconds=>10000) into v_request_id;
  return v_request_id;
end
$function$;

CREATE OR REPLACE FUNCTION public.atlas_objectives_previous_targets(p_organization_id uuid, p_clinic_id uuid, p_period date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select case when public.atlas_objectives_is_management(p_organization_id,p_clinic_id) then public.atlas_objectives_resolve_targets(p_organization_id,p_clinic_id,(p_period-interval '1 month')::date) else '{}'::jsonb end
$function$;
