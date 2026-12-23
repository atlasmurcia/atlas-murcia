const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(require('node:path').join(__dirname,'..','modules','agenda.html'),'utf8');
const start=source.indexOf(' noShow.onclick=async()=>{'),end=source.indexOf(';'+String.fromCharCode(10)+" document.getElementById('pendingBtn')",start);
assert(start>=0&&end>start,'No-show handler is present');
const handler=source.slice(start+' noShow.onclick='.length,end);
async function run({persistError=null}={}){
 const appointment={id:'synthetic-appointment',centralId:'synthetic-central-id',centralRef:'synthetic-ref',status:'Pendiente',attendance:{status:'pending'},metadata:{attendance:{status:'pending'}},history:[]};
 const order=[],alerts=[],ctx={selectedId:'synthetic-ui-id',appointment,patient:{remoteId:'synthetic-patient'},noShow:{},window:{atlasPersistAppointmentCentral:async row=>{order.push('persist-start');await Promise.resolve();if(persistError)throw Error(persistError);assert.equal(row.status,'No presentado');order.push('persist-confirmed')}},appointmentByUiKey:()=>appointment,patientFor:()=>ctx.patient,prompt:()=> 'Prueba sintética',nowIso:()=> '2026-12-23T12:00:00.000Z',addHistory:(row,action)=>row.history.push({action}),save:()=>order.push('local-save'),render:()=>{},openDrawer:()=>{},report:()=>{},request:async action=>{order.push(action);return{}},addDays:()=> '2026-12-24',alert:message=>alerts.push(message),console:{error:()=>{}}};
 ctx.noShow.onclick=vm.runInNewContext('('+handler+')',ctx);await ctx.noShow.onclick();return{appointment,order,alerts};
}
(async()=>{
 const success=await run();assert.equal(success.appointment.status,'No presentado');assert.deepEqual(success.order,['persist-start','persist-confirmed','communications:create']);assert.deepEqual(success.alerts,[]);
 const failure=await run({persistError:'Fallo sintético'});assert.equal(failure.appointment.status,'Pendiente');assert.equal(JSON.stringify(failure.appointment.attendance),JSON.stringify({status:'pending'}));assert.equal(JSON.stringify(failure.appointment.metadata),JSON.stringify({attendance:{status:'pending'}}));assert.deepEqual(failure.order,['persist-start']);assert.match(failure.alerts[0],/No se pudo guardar la inasistencia/);
 console.log('Appointment no-show persistence: OK (synthetic data)');
})().catch(error=>{console.error(error);process.exitCode=1});
