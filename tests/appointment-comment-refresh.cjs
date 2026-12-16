const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('modules/agenda.html','utf8');
const helpers=source.slice(source.indexOf('let appointmentCommentTarget=null;'),source.indexOf('function openDrawer(id){'));
const handler=source.slice(source.indexOf("document.getElementById('saveAppointmentCommentBtn').onclick=async function(){"),source.indexOf("document.getElementById('moveBtn').onclick"));
const central=source.slice(source.indexOf(' window.atlasSaveAppointmentComment=async function('),source.indexOf(' window.atlasCompleteAppointmentCentral='));
(async()=>{
const fixture=(extra={})=>({id:'local-1',centralId:'server-1',centralRef:'ref-1',notes:'Original',history:[],...extra});
function setup(rows=[fixture()]){
 const e={appointmentCommentInput:{value:'Nuevo comentario'},appointmentCommentStatus:{textContent:''},saveAppointmentCommentBtn:{disabled:false,textContent:'Guardar comentario'}};
 const ctx={appointments:rows,document:{getElementById:id=>e[id]},window:{},console:{error(){}},alert(){},render(){},openDrawer(){},appointmentUiKey:a=>a.centralId,ready:true,cancelling:false,syncing:false,loading:false,syncTimer:null,reloadTimer:null,clearTimeout(){},setTimeout,Date,Error,remoteByRef:new Map(),dirtyRefs:new Set(),syncRequested:false,remoteRefreshPending:false,queueSync(){},requestCentralRefresh(){},isHistoric:a=>!!a.historic,assertWritable(){throw Error('Protegida')},agendaActorName:()=> 'Prueba',toRow:a=>({...a}),fromRow:a=>({...a}),tell(){},baseSave(){},fingerprint:()=>'',request:async(_,p)=>[{...p.rows[0],updated_at:'2030-01-01'}]};
 vm.createContext(ctx);vm.runInContext(helpers+handler,ctx);vm.runInContext('appointmentCommentTarget='+JSON.stringify(rows[0]),ctx);
 return {ctx,e,click:()=>e.saveAppointmentCommentBtn.onclick.call(e.saveAppointmentCommentBtn),target:a=>vm.runInContext('appointmentCommentTarget='+JSON.stringify(a),ctx)};
}
let count=0;
{const h=setup();h.ctx.appointments=[fixture()];h.ctx.window.atlasSaveAppointmentComment=async(a,n)=>{a.notes=n;return a};await h.click();assert.match(h.e.appointmentCommentStatus.textContent,/guardado en el servidor/);count++}
{const h=setup();h.ctx.appointments=[];await h.click();assert.match(h.e.appointmentCommentStatus.textContent,/No se encuentra/);assert.equal(h.e.appointmentCommentInput.value,'Nuevo comentario');count++}
{const h=setup();await h.click();assert.match(h.e.appointmentCommentStatus.textContent,/No se ha podido guardar/);assert.equal(h.ctx.appointments[0].notes,'Original');count++}
{const h=setup();h.ctx.window.atlasSaveAppointmentComment=async()=>{throw Error('Sin conexión')};await h.click();assert.equal(h.e.appointmentCommentInput.value,'Nuevo comentario');assert.equal(h.e.saveAppointmentCommentBtn.disabled,false);count++}
{const h=setup();h.ctx.window.atlasSaveAppointmentComment=async a=>{h.e.appointmentCommentInput.value='Texto posterior';return a};await h.click();assert.equal(h.e.appointmentCommentInput.value,'Texto posterior');assert.match(h.e.appointmentCommentStatus.textContent,/cambios sin guardar/);count++}
{const h=setup([fixture(),fixture({id:'local-2',centralId:'server-2',centralRef:'ref-2'})]);let opens=0;h.ctx.openDrawer=()=>opens++;h.ctx.window.atlasSaveAppointmentComment=async a=>{h.target(h.ctx.appointments[1]);h.e.appointmentCommentInput.value='Otro borrador';return a};await h.click();assert.equal(opens,0);assert.equal(h.e.appointmentCommentInput.value,'Otro borrador');count++}
{const h=setup([fixture(),fixture()]);await h.click();assert.match(h.e.appointmentCommentStatus.textContent,/No se encuentra/);count++}
for(const extra of [{},{historic:true}]){
 const h=setup([fixture(extra)]);vm.runInContext(central,h.ctx);
 if(extra.historic){await assert.rejects(h.ctx.window.atlasSaveAppointmentComment(h.ctx.appointments[0],'Cambio'),/Protegida/);assert.equal(h.ctx.appointments[0].notes,'Original')}
 else{const stale=h.ctx.appointments[0];h.ctx.appointments=[fixture({id:'new-local'})];await h.ctx.window.atlasSaveAppointmentComment(stale,'Cambio');assert.equal(h.ctx.appointments[0].notes,'Cambio');assert.equal(h.ctx.appointments[0].id,'new-local')}
 count++;
}
{const h=setup();vm.runInContext(central,h.ctx);h.ctx.request=async()=>{throw Error('Servidor')};await assert.rejects(h.ctx.window.atlasSaveAppointmentComment(h.ctx.appointments[0],'Cambio'));assert.equal(h.ctx.appointments[0].notes,'Original');assert.equal(h.ctx.cancelling,false);count++}
console.log(count+' casos de comentarios superados');
})().catch(error=>{console.error(error);process.exitCode=1});
