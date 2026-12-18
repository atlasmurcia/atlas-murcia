(function(root){
 'use strict';
 const normalize=value=>String(value??'').trim();
 function changes(current,payload,actor,at){
  if(!current||current.deleted_at||current.status!=='cancelled')throw new Error('La cita ya no está cancelada. Actualiza la agenda.');
  const meta=current.metadata||{};
  if(meta.historico===true)throw new Error('Esta cita histórica está protegida y no se puede modificar.');
  if(!payload.expectedUpdatedAt||payload.expectedUpdatedAt!==current.updated_at)throw new Error('Otra persona ha modificado la cita. Cierra esta ventana, actualiza la agenda y vuelve a revisar el motivo.');
  if(typeof payload.reason!=='string')throw new Error('El motivo no es válido.');
  const reason=normalize(payload.reason);if(reason.length>4000)throw new Error('El motivo admite hasta 4000 caracteres.');
  const previous=normalize(current.cancellation_reason||meta.cancelReason);
  if(reason===previous)return null;
  return {cancellation_reason:reason||null,metadata:{...meta,cancelReason:reason,last_actor_id:actor.id,last_actor_name:actor.name,history:[...(Array.isArray(meta.history)?meta.history:[]),{at,user:actor.name,action:'Motivo de cancelación actualizado: '+(previous||'Sin motivo registrado')+' → '+(reason||'Sin motivo registrado'),previousCancellationReason:previous,cancellationReason:reason}]}};
 }
 function verify(saved,target,reason){
  if(!saved||String(saved.id)!==String(target.centralId)||saved.status!=='cancelled'||normalize(saved.cancellation_reason)!==normalize(reason)||normalize(saved.metadata?.cancelReason)!==normalize(reason)||saved.metadata?.cancelledBy!==target.cancelledBy||saved.cancelled_at!==target.cancelledAt)throw new Error('El servidor no ha confirmado el motivo manteniendo la cancelación. Actualiza la agenda antes de volver a guardar.');
  return saved;
 }
 root.atlasCancellationReason={changes,verify};
 function install(){
  if(!document.getElementById('cancelledList')||document.getElementById('cancellationReasonEditBack'))return;
  const back=document.createElement('div');back.id='cancellationReasonEditBack';back.className='modalback';back.innerHTML='<div class="modal" role="dialog" aria-modal="true" aria-labelledby="cancellationReasonEditTitle" style="max-width:560px"><h2 id="cancellationReasonEditTitle">Editar motivo de cancelación</h2><div id="cancellationReasonEditSummary" class="callout" style="white-space:pre-line"></div><p>La cita seguirá cancelada y conservará quién la canceló.</p><label class="field">Motivo de cancelación<textarea id="cancellationReasonEditInput" rows="4" maxlength="4000"></textarea></label><p id="cancellationReasonEditStatus" role="status" aria-live="polite" style="white-space:pre-line"></p><div class="actions"><button class="primary" id="cancellationReasonEditSave" type="button">Guardar motivo</button><button id="cancellationReasonEditClose" type="button">Volver</button></div></div>';
  document.body.appendChild(back);
  const input=document.getElementById('cancellationReasonEditInput'),status=document.getElementById('cancellationReasonEditStatus'),save=document.getElementById('cancellationReasonEditSave'),close=document.getElementById('cancellationReasonEditClose');let target=null;
  const editable=a=>a&&a.status==='Cancelada'&&a.centralId&&a.centralUpdatedAt&&a.historico!==true&&a.metadata?.historico!==true;
  function open(key){
   const a=appointmentByUiKey(key);status.textContent='';
   if(!editable(a))return;
   target=Object.freeze({key:appointmentUiKey(a),centralId:a.centralId,expectedUpdatedAt:a.centralUpdatedAt,cancelledBy:a.cancelledBy,cancelledAt:a.cancelledAt});
   document.getElementById('cancellationReasonEditSummary').textContent=[a.patient,[a.date,a.time].join(' · '),(a.services||[a.therapy]).join(' + '),'Cancelada por: '+(a.cancelledBy||'Sin dato registrado')].join('\n');
   input.value=a.cancelReason||'';save.disabled=false;close.disabled=false;status.textContent='';back.classList.add('open');input.focus();
  }
  close.onclick=()=>{if(save.disabled)return;target=null;back.classList.remove('open')};
  save.onclick=async()=>{
   if(save.disabled||!target)return;const selected=target,reason=input.value.trim();save.disabled=true;close.disabled=true;status.textContent='Guardando motivo…';
   try{
    if(typeof root.atlasUpdateCancellationReasonCentral!=='function')throw new Error('Espera a que termine de cargar la agenda central.');
    const saved=await root.atlasUpdateCancellationReasonCentral(selected,reason);
    render();renderCancelledList();
    if(document.getElementById('drawer').classList.contains('open')&&String(appointmentByUiKey(selectedId)?.centralId)===String(selected.centralId))openDrawer(appointmentUiKey(saved));
    status.textContent='Motivo guardado en el servidor. La cita sigue cancelada.';target=null;back.classList.remove('open');
   }catch(error){status.textContent='No se ha podido guardar el motivo. '+(error.message||'Vuelve a intentarlo.');}
   finally{save.disabled=false;close.disabled=false;}
  };
  document.getElementById('cancelledList').addEventListener('click',event=>{const button=event.target.closest('[data-edit-cancellation-reason]');if(button)open(button.dataset.editCancellationReason)});
  const previousOpen=root.openDrawer;root.openDrawer=function(key){const result=previousOpen.apply(this,arguments),drawer=document.getElementById('drawer');let button=document.getElementById('editCancellationReasonBtn');if(!button){button=document.createElement('button');button.id='editCancellationReasonBtn';button.type='button';button.textContent='Editar motivo de cancelación';drawer.querySelector('.actions').appendChild(button)}const a=appointmentByUiKey(key);button.classList.toggle('hidden',!editable(a));button.onclick=()=>open(appointmentUiKey(a));return result};
 }
 if(typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install()}
})(typeof window!=='undefined'?window:globalThis);
