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
// Los equipos sin columna humana se cobran sin atribuirlos al valorador.
const equipmentService=service=>['SIS','MBST Flex','Magnetophysio'].includes(service);
const machine={...a,id:'machine',resource:'SIS',resources:['SIS'],services:['SIS'],professional:'Valorador',therapists:{SIS:'Valorador'}};
const machineSnapshot=attribution.snapshot([{appointment:machine,serviceLines:[{service:'SIS',amount:12}]}],professionals,equipmentService);
assert.equal(machineSnapshot[0].professional,'');
assert.equal(machineSnapshot[0].source,'equipment_only');
assert.equal(attribution.label(machine,'SIS',professionals,equipmentService),'Equipo sin profesional asignado');
const mixedSale={...movement,amount:93,serviceAttributions:[...movement.serviceAttributions,...machineSnapshot]};
assert.equal(attribution.read(mixedSale).length,3);
context.cashMovements=[mixedSale];
const mixedLines=context.paidServiceLines();
assert.equal(mixedLines.length,3);
assert.deepEqual(Array.from(mixedLines,line=>context.attributionProfessional(line)),['Profesional A','Profesional B','Equipo sin profesional asignado']);
assert.equal(mixedLines.reduce((sum,line)=>sum+line.amount,0),82);
const staffedMachine={...machine,resource:'Profesional B',resources:['Profesional B','SIS']};
assert.equal(attribution.snapshot([{appointment:staffedMachine,serviceLines:[{service:'SIS',amount:12}]}],professionals,equipmentService)[0].professional,'Profesional B');
// Un equipo no debe ocultar asignaciones humanas ambiguas ni una fisio sin profesional.
assert.throws(()=>attribution.snapshot([{appointment:{...multi,resources:['Profesional A','Profesional B','SIS']},serviceLines:[{service:'SIS',amount:12}]}],professionals,equipmentService),/Asigna un profesional/);
assert.throws(()=>attribution.snapshot([{appointment:{...machine,services:['Fisioterapia']},serviceLines:[{service:'Fisioterapia',amount:40}]}],professionals,equipmentService),/Asigna un profesional/);
assert.deepEqual(attribution.read({...mixedSale,amount:NaN}),[]);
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
