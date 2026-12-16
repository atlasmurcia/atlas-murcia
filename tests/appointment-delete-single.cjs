const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
const shell=fs.readFileSync(path.join(root,'atlas.html'),'utf8');
const start=shell.indexOf("else if(m.action==='appointments:deleteSingle')");
const end=shell.indexOf("else if(m.action==='appointments:deleteForPatient')",start+1);
assert(start>=0&&end>start,'Single-appointment delete handler must be installed before bulk deletion');
const handler=shell.slice(start,end).replace('else if','if');
const model=require(path.join(root,'modules/patient-appointment-bulk-model.js'));
const base={id:'appt-1',organization_id:'org-mock',clinic_id:'clinic-mock',patient_id:'patient-1',status:'pending',metadata:{notes:'keep this'},client_ref:'atlas-appointment-1',updated_at:'2026-12-16T08:00:00.000Z',deleted_at:null};
function fixture(row=base,{patientId='patient-1',source='agenda',expectedUpdatedAt=base.updated_at}={}){
 let patch=null,updates=0;const conditions=[];
 const agendaFrame={contentWindow:{}};const e={source:source==='agenda'?agendaFrame.contentWindow:{}};
 const db={from(table){assert.equal(table,'appointments');let filters=[];const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(k,v){filters.push([k,v]);return q},update(value){patch=value;updates++;return q},async maybeSingle(){const matches=filters.every(([k,v])=>row?.[k]===v);return{data:matches?row:null,error:null}},async single(){for(const [k,v]of filters)assert.equal(row?.[k],v,`server update must be scoped by ${k}`);assert.equal(patch?.deleted_at,'2026-12-16T09:00:00.000Z');return{data:{id:row.id,deleted_at:patch.deleted_at,updated_at:patch.updated_at},error:null}}};return q}};
 const context={m:{action:'appointments:deleteSingle',payload:{id:row.id,patientId,expectedUpdatedAt}},e,agendaFrame,window:{atlasPatientAppointmentBulkModel:model},db,context:{organizationId:'org-mock',clinicId:'clinic-mock',userId:'user-mock'},atlasActorName:()=> 'Usuario de prueba',Date:class extends Date{constructor(...args){super(...(args.length?args:['2026-12-16T09:00:00.000Z']))}static now(){return new Date('2026-12-16T09:00:00.000Z').getTime()}}};
 vm.createContext(context);
 return{run:()=>vm.runInContext('(async()=>{let result;'+handler+';return result})()',context),get updates(){return updates},get patch(){return patch}};
}
(async()=>{
 const good=fixture();const saved=await good.run();assert.equal(saved.data.id,'appt-1');assert.equal(good.updates,1);assert.equal(good.patch.status,undefined,'deletion must not change appointment status to cancelled');assert.equal(good.patch.deleted_at,'2026-12-16T09:00:00.000Z');assert.equal(good.patch.metadata.notes,'keep this');assert.equal(good.patch.metadata.history.at(-1).action,'Cita eliminada por error desde el detalle de agenda');
 for(const row of [{...base,status:'cancelled'},{...base,status:'completed'},{...base,status:'arrived'},{...base,status:'no_show'},{...base,metadata:{historico:true}}]){const test=fixture(row);await assert.rejects(test.run());assert.equal(test.updates,0)}
 const stale=fixture(base,{expectedUpdatedAt:'2026-12-15T00:00:00Z'});await assert.rejects(stale.run());assert.equal(stale.updates,0);
 const wrongPatient=fixture(base,{patientId:'other'});await assert.rejects(wrongPatient.run());assert.equal(wrongPatient.updates,0);
 const wrongSource=fixture(base,{source:'ficha'});await assert.rejects(wrongSource.run());assert.equal(wrongSource.updates,0);
 const deleted=fixture({...base,deleted_at:'2026-12-16T08:30:00Z'});assert.equal((await deleted.run()).data.deleted_at,'2026-12-16T08:30:00Z');assert.equal(deleted.updates,0);
 const agenda=fs.readFileSync(path.join(root,'modules/agenda.html'),'utf8');assert(agenda.includes('id="deleteMistakeBtn"'));assert(agenda.includes('id="deleteMistakeBack"'));assert(agenda.includes('appointments:deleteSingle'));
 for(const file of ['atlas.html','modules/agenda.html']){const source=fs.readFileSync(path.join(root,file),'utf8');for(const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi))if(!/\bsrc=|type=["'](?:module|application\/json)/.test(match[1]))new vm.Script(match[2],{filename:file})}
 console.log('PASS: synthetic single-delete, clinic and patient scope, stale-write guard, audit trail, pending-only eligibility, repeat-safe deleted record, no cancellation status, UI wiring and inline JavaScript syntax.');
})().catch(error=>{console.error(error);process.exitCode=1});
