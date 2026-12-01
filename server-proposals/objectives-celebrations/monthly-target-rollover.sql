-- ATLAS Murcia: crear las metas del mes a partir del cierre del mes anterior.
create or replace function atlas_private.atlas_objectives_rollover_murcia()
returns integer
language plpgsql
security invoker
set search_path = ''
set timezone = 'Europe/Madrid'
as $$
declare
  current_period date := date_trunc('month', current_date)::date;
  previous_period date := (current_period - interval '1 month')::date;
  murcia_clinic uuid;
  murcia_organization uuid;
  previous_actuals jsonb;
  inserted_count integer;
begin
  select c.id, c.organization_id into strict murcia_clinic, murcia_organization
  from public.clinics c
  where c.name = 'Murcia';

  if not exists (
    select 1
    from public.management_targets previous
    where previous.organization_id = murcia_organization
      and previous.clinic_id = murcia_clinic
      and previous.period = previous_period
      and previous.metric in ('revenue', 'mbst_sessions', 'bomba_sessions', 'brains_sessions', 'robot_traction_sessions')
      and not exists (
        select 1 from public.management_targets current_target
        where current_target.clinic_id = previous.clinic_id
          and current_target.period = current_period
          and current_target.metric = previous.metric
      )
  ) then
    return 0;
  end if;

  previous_actuals := public.atlas_objectives_calculate(murcia_organization, murcia_clinic, previous_period);

  insert into public.management_targets (organization_id, clinic_id, period, metric, target_value, notes)
  select murcia_organization, murcia_clinic, current_period, previous.metric,
    case
      when actual.value >= previous.target_value then
        actual.value + case when previous.metric = 'revenue' then 5000 else 10 end
      else previous.target_value
    end,
    'Meta automática a partir del cierre de ' || to_char(previous_period, 'YYYY-MM')
  from public.management_targets previous
  cross join lateral (select (previous_actuals ->> previous.metric)::numeric as value) actual
  where previous.organization_id = murcia_organization
    and previous.clinic_id = murcia_clinic
    and previous.period = previous_period
    and previous.metric in ('revenue', 'mbst_sessions', 'bomba_sessions', 'brains_sessions', 'robot_traction_sessions')
    and actual.value is not null
  on conflict (clinic_id, period, metric) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function atlas_private.atlas_objectives_rollover_murcia() from public, anon, authenticated;

select atlas_private.atlas_objectives_rollover_murcia();
select cron.schedule(
  'atlas-murcia-monthly-target-rollover',
  '2 * * * *',
  'select atlas_private.atlas_objectives_rollover_murcia();'
);
