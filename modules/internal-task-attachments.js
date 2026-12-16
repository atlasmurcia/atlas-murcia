(()=> {
 const BUCKET='atlas-task-private',MAX_BYTES=20*1024*1024,ALLOWED=new Set(['pdf','doc','docx','xls','xlsx','csv','txt','jpg','jpeg','png','webp']);
 const TYPES={pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',csv:'text/csv',txt:'text/plain',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
 const list=document.getElementById('atlasTasksList');if(!list)return;
 const style=document.createElement('style');style.textContent='.atlas-task-files{margin-top:10px;padding:9px 11px;border:1px dashed #7ca7b5;border-radius:10px;background:#f1f8fa}.atlas-task-files-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.atlas-task-files-head strong{color:#265363}.atlas-task-files-choose{padding:5px 10px;border:1px solid #9bb9c4;border-radius:8px;background:#fff;color:#19495b;font:inherit;font-size:.88em;cursor:pointer}.atlas-task-files-drop{margin-top:6px;color:#56717c;font-size:.88em}.atlas-task-files-drop.dragging{color:#075c78;font-weight:700}.atlas-task-files-drop.uploading{color:#075c78}.atlas-task-files-status{display:block;color:#56717c;font-size:.82em;margin-top:3px}.atlas-task-files-list{display:flex;gap:7px;flex-wrap:wrap;margin-top:6px}.atlas-task-files-list a{display:inline-block;padding:4px 8px;border-radius:8px;background:#fff;border:1px solid #d5e1e5;color:#16546b;text-decoration:none;font-size:.86em}.atlas-task-files-list a:hover{text-decoration:underline}';document.head.appendChild(style);
 let attachmentsByTask=new Map(),statusByTask=new Map(),requestToken=0,lastIds='',timer=null;
 const context=()=>parent.ATLAS_CENTRAL_CONTEXT||{},db=()=>parent.ATLAS_CENTRAL_DB;
 const taskCards=()=>[...list.querySelectorAll('.atlas-task-card')].map(card=>({card,id:card.querySelector('[data-task-edit]')?.dataset.taskEdit})).filter(item=>item.id);
 const safeName=name=>String(name||'archivo').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-zA-Z0-9._-]+/g,'_').replace(/^\.+/,'').slice(0,120)||'archivo';
 const formatSize=bytes=>bytes<1024*1024?Math.max(1,Math.round(bytes/1024))+' KB':(bytes/1024/1024).toLocaleString('es-ES',{maximumFractionDigits:1})+' MB';
 function renderAttachments(card,taskId){
  const host=card.firstElementChild;if(!host)return;
  let box=host.querySelector(':scope > .atlas-task-files');if(!box){box=document.createElement('div');box.className='atlas-task-files';box.dataset.taskId=taskId;host.appendChild(box)}
  box.replaceChildren();
  const head=document.createElement('div');head.className='atlas-task-files-head';const label=document.createElement('strong');label.textContent='📎 Archivos';head.appendChild(label);
  const input=document.createElement('input');input.type='file';input.multiple=true;input.accept=[...ALLOWED].map(ext=>'.'+ext).join(',');input.hidden=true;input.setAttribute('aria-label','Elegir archivos para esta tarea');
  const choose=document.createElement('button');choose.type='button';choose.className='atlas-task-files-choose';choose.textContent='Elegir archivo(s)';choose.onclick=()=>input.click();head.append(choose,input);box.appendChild(head);
  const drop=document.createElement('div');drop.className='atlas-task-files-drop';drop.textContent='Arrastra archivos aquí o usa «Elegir archivo(s)» para buscarlos en una carpeta';box.appendChild(drop);
  const status=document.createElement('span');status.className='atlas-task-files-status';status.setAttribute('role','status');status.textContent=statusByTask.get(String(taskId))||'';box.appendChild(status);
  const files=attachmentsByTask.get(String(taskId))||[];
  if(files.length){const links=document.createElement('div');links.className='atlas-task-files-list';for(const file of files){if(!file.url)continue;const a=document.createElement('a');a.href=file.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='📄 '+file.original_filename+' · '+formatSize(Number(file.size_bytes||0));a.title='Abrir o descargar '+file.original_filename;links.appendChild(a)}box.appendChild(links)}
  const upload=async fileList=>{
   const userContext=context(),client=db();if(!userContext.organizationId||!userContext.clinicId||!client){setStatus('Conecta con el servidor y vuelve a intentarlo.');return}
   const files=Array.from(fileList||[]);if(!files.length)return;const setStatus=value=>{statusByTask.set(String(taskId),value);status.textContent=value};choose.disabled=true;input.disabled=true;drop.classList.add('uploading');
   for(let index=0;index<files.length;index++){
    const file=files[index],extension=String(file.name||'').split('.').pop().toLowerCase();
    if(!ALLOWED.has(extension)){setStatus('Tipo no permitido: '+file.name);continue}
    if(file.size>MAX_BYTES){setStatus('El archivo supera el límite de 20 MB: '+file.name);continue}
    setStatus('Subiendo '+(index+1)+' de '+files.length+'…');
    const id=typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2),filename=safeName(file.name),path=[userContext.organizationId,userContext.clinicId,'task-attachments',taskId,id+'-'+filename].join('/'),type=file.type||TYPES[extension]||'application/octet-stream';
    try{
     const uploaded=await client.storage.from(BUCKET).upload(path,file,{contentType:type,upsert:false});if(uploaded.error)throw uploaded.error;
     const saved=await client.from('atlas_internal_task_attachments').insert({organization_id:userContext.organizationId,clinic_id:userContext.clinicId,task_id:taskId,storage_path:path,original_filename:String(file.name||filename).slice(0,255),mime_type:type,size_bytes:file.size,uploaded_by:userContext.userId||null}).select('id').single();
     if(saved.error){await client.storage.from(BUCKET).remove([path]);throw saved.error}
     setStatus('Guardado: '+file.name);
    }catch(error){setStatus('No se pudo guardar '+file.name+': '+String(error?.message||error))}
   }
   choose.disabled=false;input.disabled=false;drop.classList.remove('uploading');await refresh(true);
  };
  input.onchange=()=>{upload(input.files);input.value=''};
  for(const eventName of ['dragenter','dragover'])drop.addEventListener(eventName,event=>{event.preventDefault();drop.classList.add('dragging')});
  for(const eventName of ['dragleave','drop'])drop.addEventListener(eventName,event=>{event.preventDefault();drop.classList.remove('dragging')});
  drop.addEventListener('drop',event=>upload(event.dataTransfer?.files));
 }
 function decorate(){for(const {card,id} of taskCards()){const box=card.querySelector(':scope > div:first-child > .atlas-task-files');if(!box||box.dataset.taskId!==id)renderAttachments(card,id);else if(!box.querySelector('.atlas-task-files-list')&&(attachmentsByTask.get(String(id))||[]).length)renderAttachments(card,id)}}
 async function refresh(force=false){
  const client=db(),userContext=context();if(!client||!userContext.organizationId||!userContext.clinicId)return;
  const items=taskCards(),ids=[...new Set(items.map(item=>String(item.id)))].sort(),signature=ids.join(',');
  decorate();if(!ids.length){attachmentsByTask=new Map();lastIds='';return}
  if(!force&&signature===lastIds)return;
  lastIds=signature;const token=++requestToken,rows=[];
  for(let i=0;i<ids.length;i+=100){const result=await client.from('atlas_internal_task_attachments').select('id,task_id,storage_path,original_filename,mime_type,size_bytes,created_at').eq('organization_id',userContext.organizationId).eq('clinic_id',userContext.clinicId).in('task_id',ids.slice(i,i+100)).order('created_at',{ascending:true});if(result.error){console.warn('No se pudieron cargar adjuntos de tareas',result.error);return}rows.push(...(result.data||[]))}
  if(token!==requestToken)return;
  const signedByPath=new Map(),paths=rows.map(row=>row.storage_path).filter(Boolean);
  for(let i=0;i<paths.length;i+=100){const result=await client.storage.from(BUCKET).createSignedUrls(paths.slice(i,i+100),3600);if(result.error){console.warn('No se pudieron generar enlaces de adjuntos',result.error);continue}for(const signed of result.data||[])signedByPath.set(signed.path,signed.signedUrl||'')}
  if(token!==requestToken)return;
  attachmentsByTask=new Map();for(const row of rows){const key=String(row.task_id),items=attachmentsByTask.get(key)||[];items.push({...row,url:signedByPath.get(row.storage_path)||''});attachmentsByTask.set(key,items)}
  decorate();
 }
 const observer=new MutationObserver(()=>{clearTimeout(timer);timer=setTimeout(()=>{decorate();if(taskCards().map(item=>item.id).sort().join(',')!==lastIds)refresh()},120)});
 observer.observe(list,{childList:true,subtree:true});
 window.addEventListener('message',event=>{if(event.data?.type==='atlas:central-ready')refresh(true)});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true)});
 setInterval(()=>{if(document.getElementById('atlasTasksBack')?.classList.contains('open'))refresh(true)},45000);
 refresh(true);
})();