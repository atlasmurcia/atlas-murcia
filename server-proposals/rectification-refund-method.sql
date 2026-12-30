-- Operational refund metadata only: invoice/payment rows and fiscal hashes stay intact.
create or replace function public.atlas_update_rectification_refund_method(
 p_organization_id uuid,p_clinic_id uuid,p_invoice_id uuid,p_method text,p_mixed_breakdown jsonb default '[]'::jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $function$
declare
 invoice_row public.sales_invoices%rowtype;
 method_code text:=lower(trim(coalesce(p_method,'')));
 breakdown jsonb:=coalesce(p_mixed_breakdown,'[]'::jsonb);
 new_label text;
 old_detail jsonb;
 item jsonb;
 cents numeric:=0;
 seen text[]:='{}';
begin
 if auth.uid() is null then raise exception 'Debes iniciar sesión.'; end if;
 if not exists(select 1 from public.memberships m where m.user_id=auth.uid() and m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id) and (m.role in ('owner','administrator','reception') or coalesce((m.permissions->>'payments_write')::boolean,false))) then
  raise exception 'No tienes permiso para corregir la forma de devolución.';
 end if;
 if method_code not in ('cash','card','transfer','bizum','financing','mixed','other') then raise exception 'La forma de devolución no es válida.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_invoice_id::text,0));
 select * into invoice_row from public.sales_invoices where id=p_invoice_id and organization_id=p_organization_id and clinic_id=p_clinic_id and invoice_type='R1' and original_invoice_id is not null;
 if not found or invoice_row.status<>'issued' then raise exception 'No se encontró una rectificativa emitida que permita este cambio.'; end if;
 if method_code='mixed' then
  if jsonb_typeof(breakdown)<>'array' then raise exception 'El desglose no es válido.'; end if;
  if jsonb_array_length(breakdown)<2 then raise exception 'Indica al menos dos formas de devolución.'; end if;
  for item in select value from jsonb_array_elements(breakdown) loop
   if coalesce(item->>'method','') not in ('cash','card','transfer','bizum','financing','other') or item->>'method'=any(seen) or jsonb_typeof(item->'amount') is distinct from 'number' then raise exception 'El desglose contiene formas o importes no válidos.'; end if;
   if (item->>'amount')::numeric<=0 or (item->>'amount')::numeric<>round((item->>'amount')::numeric,2) then raise exception 'Los importes deben ser positivos y tener hasta dos decimales.'; end if;
   seen:=array_append(seen,item->>'method');cents:=cents+round((item->>'amount')::numeric*100);
  end loop;
  if cents<>round(abs(invoice_row.total)*100) then raise exception 'El desglose debe sumar el importe completo de la devolución.'; end if;
 else breakdown:='[]'::jsonb;end if;
 new_label:=case method_code when 'cash' then 'Metálico' when 'card' then 'Tarjeta' when 'transfer' then 'Transferencia' when 'bizum' then 'Bizum' when 'financing' then 'Financiación' when 'mixed' then 'Pago mixto' else 'Otro' end;
 select e.detail into old_detail from public.sales_invoice_events e where e.organization_id=p_organization_id and e.clinic_id=p_clinic_id and e.invoice_id=p_invoice_id and e.event_type='payment_method_changed' and e.detail->>'scope'='rectification_refund' order by e.created_at desc,e.id desc limit 1;
 if old_detail is null or old_detail->>'new_method' is distinct from method_code or old_detail->'breakdown' is distinct from breakdown then
  insert into public.sales_invoice_events(organization_id,clinic_id,invoice_id,event_type,detail,created_by,created_at)
  values(p_organization_id,p_clinic_id,p_invoice_id,'payment_method_changed',jsonb_build_object('scope','rectification_refund','old_method',old_detail->>'new_method','new_method',method_code,'new_label',new_label,'breakdown',breakdown),auth.uid(),clock_timestamp());
 end if;
 return jsonb_build_object('invoice_id',p_invoice_id,'method',method_code,'label',new_label,'breakdown',breakdown);
end $function$;
revoke all on function public.atlas_update_rectification_refund_method(uuid,uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.atlas_update_rectification_refund_method(uuid,uuid,uuid,text,jsonb) to authenticated;

-- Required for the invoker RPC; no UPDATE/DELETE access is added.
create policy sales_invoice_events_rectification_refund_insert
on public.sales_invoice_events for insert to authenticated
with check (
 created_by=(select auth.uid())
 and event_type='payment_method_changed'
 and detail->>'scope'='rectification_refund'
 and detail->>'new_method' in ('cash','card','transfer','bizum','financing','mixed','other')
 and jsonb_typeof(detail->'breakdown')='array'
 and (detail-array['scope','old_method','new_method','new_label','breakdown']::text[])='{}'::jsonb
 and exists(select 1 from public.memberships m where m.user_id=(select auth.uid()) and m.organization_id=sales_invoice_events.organization_id and m.active and (m.clinic_id is null or m.clinic_id=sales_invoice_events.clinic_id) and (m.role in ('owner','administrator','reception') or coalesce((m.permissions->>'payments_write')::boolean,false)))
 and exists(select 1 from public.sales_invoices i where i.id=sales_invoice_events.invoice_id and i.organization_id=sales_invoice_events.organization_id and i.clinic_id=sales_invoice_events.clinic_id and i.invoice_type='R1' and i.original_invoice_id is not null and i.status='issued')
);
