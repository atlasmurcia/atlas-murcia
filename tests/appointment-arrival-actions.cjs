const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const agenda=fs.readFileSync(__dirname+'/../modules/agenda.html','utf8'),start=agenda.indexOf('const appointmentArrivalInFlight=new Set();'),end=agenda.indexOf('\nasync function receiveSelectedPatient()',start),source=agenda.slice(start,end);
assert.ok(start>=0&&end>start,'se localiza el controlador de llegada');
const buttons=[{disabled:false},{disabled:false}],alerts=[],ctx={Set,JSON,Date,String,Error,document:{getElementById:id=>id==='atlasArrivedBtn'?buttons[0]:buttons[1]},agendaActorName:()=>'Operadora sintética',window:{},render(){},refreshWaitingRoom(){},report(){},alert:text=>alerts.push(text)};
vm.createContext(ctx);vm.runInContext(source+';this.markAppointmentArrived=markAppointmentArrived;',ctx);
const appointment=()=>({id:'synthetic-ui-id',centralId:'synthetic-server-id',centralRef:'synthetic-ref',date:'2026-12-15',time:'09:15',patient:'Paciente ficticio',patientCode:'SYNTHETIC',services:['Fisioterapia'],status:'Pendiente',attendance:{},metadata:{},history:[]});
(async()=>{
 let saved=[],release;ctx.window.atlasPersistAppointmentCentral=async value=>{saved.push(JSON.parse(JSON.stringify(value)));if(release)await release;return value};
 const first=appointment();let resolve;release=new Promise(done=>resolve=done);const primary=ctx.markAppointmentArrived(first);assert.equal(first.status,'En sala');assert.deepEqual(buttons.map(button=>button.disabled),[true,true]);assert.equal(await ctx.markAppointmentArrived(first),false,'la doble pulsación no inicia una segunda escritura');assert.equal(saved.length,1);resolve();assert.equal(await primary,true);assert.equal(saved[0].status,'En sala');assert.deepEqual(buttons.map(button=>button.disabled),[false,false]);
 const second=appointment();assert.equal(await ctx.markAppointmentArrived(second),true);assert.equal(saved.length,2,'la ruta de campana usa el mismo guardado confirmado');
 ctx.window.atlasPersistAppointmentCentral=async()=>{throw new Error('Rechazo sintético del servidor')};const failed=appointment();assert.equal(await ctx.markAppointmentArrived(failed),false);assert.equal(failed.status,'Pendiente');assert.deepEqual(failed.attendance,{});assert.deepEqual(failed.metadata,{});assert.equal(failed.history.length,0);assert.match(alerts.at(-1),/No se pudo registrar la llegada en el servidor.*Rechazo sintético/);
 const unlinked=appointment();delete unlinked.centralId;assert.equal(await ctx.markAppointmentArrived(unlinked),false);assert.equal(unlinked.status,'Pendiente');assert.match(alerts.at(-1),/no está confirmada en el servidor/);
 assert.match(agenda,/arrived\.onclick=async\(\)=>\{const a=appointmentByUiKey\(selectedId\);if\(!a\)return;if\(await markAppointmentArrived\(a\)\)/);
 assert.match(agenda,/document\.getElementById\('receiveBtn'\)\.onclick=receiveSelectedPatient/);
 console.log('OK: ambos botones llegan al mismo guardado central; respuesta, rechazo, cita sin vínculo, rollback y pulsación simultánea comprobados con datos ficticios.');
})().catch(error=>{console.error(error);process.exit(1)});
