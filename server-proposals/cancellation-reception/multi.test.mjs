import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isCancellationRequest,requestedDays,madridDay,handleReceptionCancellation} from './cancellation-reception.mjs';
test('frases y fechas en horario de Madrid',()=>{
 assert.equal(isCancellationRequest('no voy hoy ni mañana'),true);
 assert.equal(isCancellationRequest('no puedo ir hoy ni mañana'),true);
 assert.equal(isCancellationRequest('no quiero cancelar'),false);
 assert.equal(isCancellationRequest('sí, confirmaré mañana'),false);
 assert.equal(madridDay('2026-03-29T22:30:00Z'),'2026-03-30');
 assert.deepEqual(requestedDays('no voy hoy ni mañana','2026-12-31').days,['2026-12-31','2027-01-01']);
 assert.deepEqual(requestedDays('no puedo pasado mañana','2026-03-28').days,['2026-03-30']);
 assert.equal(requestedDays('no voy hoy pero mañana sí','2026-12-01').ambiguous,true);
 assert.equal(requestedDays('no puedo por la mañana','2026-12-01').ambiguous,true);
});
function mock(){
 const tables={patients:[{id:'p',organization_id:'o',clinic_id:'c'}],appointments:[
 {id:'a',patient_id:'p',organization_id:'o',clinic_id:'c',starts_at:'2026-12-17T10:00:00Z',updated_at:'v1',status:'confirmed',metadata:{}},
 {id:'b',patient_id:'p',organization_id:'o',clinic_id:'c',starts_at:'2026-12-18T10:00:00Z',updated_at:'v1',status:'pending',metadata:{}},
 {id:'c',patient_id:'p',organization_id:'o',clinic_id:'c',starts_at:'2026-12-19T10:00:00Z',updated_at:'v1',status:'pending',metadata:{}},
 {id:'other',patient_id:'other',organization_id:'o',clinic_id:'c',starts_at:'2026-12-18T10:00:00Z',updated_at:'v1',status:'pending',metadata:{}}],
 appointment_reminder_jobs:[],atlas_internal_tasks:[]};
 const db={from(table){let filters=[],action='select',payload,limit=Infinity,one=false;
 const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},is(k,v){filters.push(r=>(r[k]??null)===v);return q},gte(k,v){filters.push(r=>r[k]>=v);return q},in(k,vs){filters.push(r=>vs.includes(r[k]));return q},order(){return q},limit(n){limit=n;return q},maybeSingle(){one=true;return q},update(v){action='update';payload=v;return q},insert(v){action='insert';payload=v;return q},then(resolve,reject){try{let rows=tables[table].filter(r=>filters.every(f=>f(r))).slice(0,limit);if(action==='update')rows.forEach(r=>Object.assign(r,payload));if(action==='insert'){if(tables[table].some(r=>r.source_label===payload.source_label))return resolve({error:{code:'23505'}});tables[table].push(payload);rows=[payload]}return resolve({data:one?(rows[0]||null):rows,error:null})}catch(e){return reject(e)}}};return q}};
 return {db,tables};
}
test('vincula ambas fechas, conserva otras citas y admite reintentos',async()=>{
 const {db,tables}=mock();const args={db,connection:{organization_id:'o',clinic_id:'c'},conversation:{id:'conv',patient_id:'p',contact_phone:'34123456789'},inbound:{id:'msg',body:'no voy hoy ni mañana',sent_at:'2026-12-17T08:00:00Z',payload:{context:{id:'reminder'}}}};
 assert.equal(await handleReceptionCancellation(args),true);
 assert.deepEqual(tables.appointments.map(a=>a.metadata.cancellationRequest?.inboundMessageIds||[]),[['msg'],['msg'],[],[]]);
 await handleReceptionCancellation(args);
 assert.deepEqual(tables.appointments[0].metadata.cancellationRequest.inboundMessageIds,['msg']);
});
test('fecha sin cita deriva a recepción sin tocar citas ajenas',async()=>{
 const {db,tables}=mock();tables.appointments=tables.appointments.filter(a=>a.id!=='c');await handleReceptionCancellation({db,connection:{organization_id:'o',clinic_id:'c'},conversation:{id:'conv',patient_id:'p'},inbound:{id:'msg2',body:'no voy pasado mañana',sent_at:'2026-12-17T08:00:00Z'}});
 assert.equal(tables.atlas_internal_tasks.length,1);assert.equal(tables.appointments[0].metadata.cancellationRequest,undefined);
});
test('contraste ambiguo deriva a revisión',async()=>{
 const {db,tables}=mock();await handleReceptionCancellation({db,connection:{organization_id:'o',clinic_id:'c'},conversation:{id:'conv',patient_id:'p'},inbound:{id:'msg3',body:'no voy hoy pero mañana sí',sent_at:'2026-12-17T08:00:00Z'}});
 assert.equal(tables.atlas_internal_tasks.length,1);assert.equal(tables.appointments[0].metadata.cancellationRequest,undefined);
});
