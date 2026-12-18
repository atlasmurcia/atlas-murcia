(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.atlasRectificationRefund=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const labels={cash:'Metálico',card:'Tarjeta',transfer:'Transferencia',bizum:'Bizum',financing:'Financiación',mixed:'Pago mixto',other:'Otro'};
 function code(value){return Object.hasOwn(labels,value)?value:Object.keys(labels).find(key=>labels[key]===value)||null}
 function validate(method,total,breakdown=[]){
  if(!Object.hasOwn(labels,method))throw new Error('Selecciona una forma de devolución válida.');
  if(method!=='mixed')return [];
  if(!Array.isArray(breakdown))throw new Error('El desglose no es válido.');
  const rows=breakdown.map(row=>({method:row.method,amount:Number(row.amount)}));
  if(rows.length<2||new Set(rows.map(row=>row.method)).size!==rows.length||rows.some(row=>!Object.hasOwn(labels,row.method)||row.method==='mixed'||!Number.isFinite(row.amount)||row.amount<=0||Math.abs(row.amount*100-Math.round(row.amount*100))>0.000001))throw new Error('Indica al menos dos formas distintas con importes positivos y hasta dos decimales.');
  if(rows.reduce((sum,row)=>sum+Math.round(row.amount*100),0)!==Math.round(Math.abs(Number(total))*100))throw new Error('El desglose debe sumar el importe completo de la devolución.');
  return rows;
 }
 function effective(invoice,payment,events){
  const event=(events||[]).filter(row=>String(row.invoice_id)===String(invoice.id)&&row.event_type==='payment_method_changed'&&row.detail?.scope==='rectification_refund').sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))||String(b.id).localeCompare(String(a.id)))[0];
  const method=event?.detail?.new_method||code(payment?.metadata?.payment_method_label)||payment?.method||null;
  return {method,label:labels[method]||payment?.metadata?.payment_method_label||'Sin indicar',breakdown:event?.detail?.breakdown||(method==='mixed'?payment?.metadata?.payment_method_breakdown||[]:[])};
 }
 function open(invoice,save){
  if(invoice.invoice_type!=='R1'||!invoice.original_invoice_id||invoice.status!=='issued')throw new Error('Solo se puede cambiar la forma de devolución de una rectificativa emitida.');
  document.getElementById('atlasRefundMethodModal')?.remove();
  const overlay=document.createElement('div');overlay.id='atlasRefundMethodModal';overlay.style.cssText='position:fixed;inset:0;z-index:100005;background:#0008;display:grid;place-items:center;padding:18px';
  overlay.innerHTML='<form role="dialog" aria-modal="true" aria-labelledby="atlasRefundMethodTitle" style="background:white;border-radius:16px;padding:24px;max-width:560px;width:100%;box-sizing:border-box;max-height:92vh;overflow:auto;box-shadow:0 20px 60px #0004;color:#17313d;font:15px system-ui"><h2 id="atlasRefundMethodTitle" style="margin-top:0">Forma de devolución</h2><p data-refund-number style="font-weight:700"></p><p style="background:#edfdf5;border-left:4px solid #16a36a;padding:12px">Solo se cambiará la forma de devolución. Los demás datos de la rectificativa y el cobro original permanecen bloqueados.</p><label for="atlasRefundMethod">Forma de devolución</label><select id="atlasRefundMethod" style="display:block;width:100%;padding:11px;margin:8px 0 16px"></select><div data-refund-mixed hidden><p data-refund-total></p><div data-refund-inputs></div></div><p data-refund-error role="alert" style="color:#b42318"></p><div style="display:flex;justify-content:flex-end;gap:10px"><button type="button" data-refund-cancel>Cancelar</button><button type="submit" data-refund-save style="background:#087fa7;color:white;border:0;border-radius:8px;padding:11px">Guardar únicamente la forma de devolución</button></div></form>';
  const form=overlay.querySelector('form'),select=overlay.querySelector('select'),mixed=overlay.querySelector('[data-refund-mixed]'),inputs=overlay.querySelector('[data-refund-inputs]'),error=overlay.querySelector('[data-refund-error]'),cancel=overlay.querySelector('[data-refund-cancel]'),button=overlay.querySelector('[data-refund-save]');
  overlay.querySelector('[data-refund-number]').textContent=invoice.invoice_number;
  overlay.querySelector('[data-refund-total]').textContent='El desglose debe sumar '+Math.abs(Number(invoice.total)).toLocaleString('es-ES',{style:'currency',currency:'EUR'});
  for(const [value,label] of Object.entries(labels)){const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);if(value==='mixed')continue;const row=document.createElement('label');row.style.cssText='display:flex;justify-content:space-between;align-items:center;margin:8px 0';row.textContent=label;const input=document.createElement('input');input.type='number';input.min='0';input.step='0.01';input.dataset.refundMethod=value;input.setAttribute('aria-label','Importe por '+label);input.style.cssText='padding:8px;width:120px';input.value=String((invoice.refund_method_breakdown||[]).find(item=>item.method===value)?.amount||0);row.append(input);inputs.append(row)}
  select.value=code(invoice.refund_method)||'';
  if(!select.value){const option=document.createElement('option');option.value='';option.textContent='Selecciona una forma';option.selected=true;select.prepend(option)}
  select.onchange=()=>{mixed.hidden=select.value!=='mixed'};select.onchange();cancel.onclick=()=>overlay.remove();
  form.onsubmit=async event=>{event.preventDefault();error.textContent='';let breakdown;try{breakdown=validate(select.value,invoice.total,[...inputs.querySelectorAll('input')].map(input=>({method:input.dataset.refundMethod,amount:Number(input.value)})).filter(row=>row.amount!==0))}catch(reason){error.textContent=reason.message;return}button.disabled=true;cancel.disabled=true;select.disabled=true;inputs.querySelectorAll('input').forEach(input=>input.disabled=true);try{await save({invoiceId:invoice.id,method:select.value,breakdown});overlay.remove()}catch(reason){error.textContent='No se pudo guardar: '+String(reason.message||reason);button.disabled=false;cancel.disabled=false;select.disabled=false;inputs.querySelectorAll('input').forEach(input=>input.disabled=false)}};
  document.body.append(overlay);select.focus();return overlay;
 }
 return {labels,code,validate,effective,open};
});
