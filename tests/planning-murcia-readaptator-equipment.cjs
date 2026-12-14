// Synthetic-only regression for the Murcia planning role restriction.
const assert=require('node:assert/strict');
const {clinic,fixture,base}=require('./planning-all-professionals.cjs');
if(clinic!=='murcia')throw Error('This regression belongs only to Murcia');
const allowed=['Aitor Inglés Barrena','Lisardo Esteve Montava','David Díaz Huertas','Alejandro Castillo Viudes'];
const osteopath='Fisioterapeuta osteópata ficticio';
const services=['Bomba Diamagnética dinámica','Robot','Camilla FD','Onda de choque','PHYSICALM DINAMICO','Brains Way'];
const competencies=['poner bomba','poner robot','poner camilla FD','poner onda','poner Physicalm','poner brainsway'];
const all=[...allowed,osteopath],c=fixture();
c.professionals=all;
c.professionalCompetencies=Object.fromEntries(all.map(name=>[name,competencies]));
c.physicalmDynamicProfessionals=all;
c.therapyCompetencyRequirement={'Bomba Diamagnética dinámica':'poner bomba',Robot:'poner robot','Camilla FD':'poner camilla FD','Onda de choque':'poner onda','Brains Way':'poner brainsway'};
c.alicanteTherapyProfessionals=Object.fromEntries(services.map(service=>[service,all]));
for(const service of services){
 for(const selected of allowed){
  const plan={...base,mainProfessional:osteopath,readaptProfessional:selected};
  assert.deepEqual(Array.from(c.api.planQualified({service,services:[service]},plan)),[selected],service+' must use the chosen permitted readaptador');
 }
 const plan={...base,mainProfessional:osteopath,readaptProfessional:osteopath};
 assert.deepEqual(Array.from(c.api.planQualified({service,services:[service]},plan)),[],service+' must reject an osteopath');
 assert.match(c.api.planProfessionalProblem({service,services:[service]},plan),/Solo pueden recibir estos servicios/);
}
const missing={...base,readaptProfessional:''};
assert.deepEqual(Array.from(c.api.planQualified({service:services[0],services:[services[0]]},missing)),[]);
console.log('PASS Murcia: six modalities use only the selected Aitor/Lisardo/David/Alejandro readaptador; osteopath and missing selection rejected');
