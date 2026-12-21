const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const attribution=require('../modules/sale-professional-attribution.js');
const professionals=['Profesional A','Profesional B','Valorador'];
const a={id:'a',centralId:'central-a',date:'2026-12-21',time:'10:00',resource:'Profesional A',resources:['Profesional A'],professional:'Valorador',therapists:{Fisioterapia:'Valorador'}};
const b={...a,id:'b',centralId:'central-b',time:'11:00',resource:'Profesional B',resources:['Profesional B']};
const chosen=[{appointment:a,serviceLines:[{service:'Fisioterapia',amount:40.25}]},{appointment:b,serviceLines:[{service:'Readaptación',amount:29.75}]}];
let frozen=attribution.snapshot(chosen,professionals);
assert.deepEqual(frozen.map(row=>row.professional),['Profesional A','Profesional B']);
assert.equal(frozen.reduce((sum,row)=>sum+row.amount,0),70);
const multi={...a,resources:['Profesional A','Profesional B','Equipo'],therapists:{Fisioterapia:'Profesional A',Readaptación:'Profesional B'}};
assert.equal(attribution.resolve(multi,'readaptacion',professionals),'Profesional B');
assert.equal(attribution.resolve(multi,'Fisioterapia',professionals),'Profesional A');
assert.equal(attribution.resolve(multi,'Servicio ambiguo',professionals),'');
assert.equal(attribution.resolve({...a,resource:'Equipo',resources:['Equipo']},'Fisioterapia',professionals),'');
assert.throws(()=>attribution.snapshot([{appointment:multi,serviceLines:[{service:'Servicio ambiguo',amount:10}]}],professionals),/Asigna un profesional/);
const movement={id:'sale',date:'2026-12-21',type:'Venta',amount:81,products:[{totalGross:11}],serviceAttributions:JSON.parse(JSON.stringify(frozen)),invoiceLines:[{kind:'service',description:'Tratamiento conjunto',amount:70}]};
assert.equal(attribution.read(movement).length,2);
assert.deepEqual(attribution.read({...movement,amount:90}),[]);
// Reasignar la cita después del cobro no altera la atribución guardada.
a.resource='Profesional B';a.resources=['Profesional B'];
assert.equal(attribution.read(movement)[0].professional,'Profesional A');
const html=fs.readFileSync(require('node:path').join(__dirname,'../modules/agenda.html'),'utf8');
const paid=html.slice(html.indexOf(' function paidServiceLines('),html.indexOf(' const appointmentProfessionalsForService='));
const professional=html.slice(html.indexOf(' function attributionProfessional('),html.indexOf(' const groupLines='));
const context={window:{atlasSaleProfessionalAttribution:attribution},cashMovements:[movement],salesStatsRange:()=>({start:'2026-12-01',end:'2026-12-31'}),norm:value=>String(value||'').toLowerCase(),categoryFor:()=> 'Terapias',configuredPrice:()=>0};
vm.createContext(context);vm.runInContext(paid+professional,context);
const lines=context.paidServiceLines();
assert.equal(lines.length,2);
assert.deepEqual(Array.from(lines,line=>context.attributionProfessional(line)),['Profesional A','Profesional B']);
assert.equal(lines.reduce((sum,line)=>sum+line.amount,0),70);
// La captura debe enviarse al servidor y recuperarse tanto en informes como en Caja.
assert.match(html,/service_attributions:serviceAttributions/);
assert.match(html,/serviceAttributions:Array\.isArray\(meta\.service_attributions\)/);
assert.match(html,/movement\.serviceAttributions=meta\.service_attributions/);
const validate=html.indexOf('serviceAttributions=window.atlasSaleProfessionalAttribution.snapshot(chosen,professionals)');
assert.ok(validate<html.indexOf('for(const item of chosen)item.centralAppointmentId=await helpers.resolveCentralAppointment'));
for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
 if(!/\bsrc\s*=|type=["'](?:application\/json|importmap)/i.test(match[1]))new vm.Script(match[2]);
}
console.log('OK: columnas, servicios con distintos profesionales, ambigüedad, captura persistente, importes e informe. JavaScript válido.');
