// Synthetic-only regression for the Murcia planning role restriction.
const assert=require('node:assert/strict');
const {clinic,fixture,base,makePlan,names}=require('./planning-all-professionals.cjs');
if(clinic!=='murcia')throw Error('This regression belongs only to Murcia');
const allowed=['Aitor Inglés Barrena','Lisardo Esteve Montava','David Díaz Huertas','Alejandro Castillo Viudes'];
const osteopath='Fisioterapeuta osteópata ficticio';
const services=['Bomba Diamagnética dinámica','Robot','Camilla FD','Onda de choque','PHYSICALM DINAMICO','Brains Way'];
const competencies=['poner bomba','poner robot','poner camilla FD','poner onda','poner Physicalm','poner brains'];
const all=[...allowed,osteopath],c=fixture();
c.professionals=all;
c.professionalCompetencies=Object.fromEntries(all.map(name=>[name,competencies]));
c.physicalmDynamicProfessionals=all;
c.therapyCompetencyRequirement={'Bomba Diamagnética dinámica':'poner bomba',Robot:'poner robot','Camilla FD':'poner camilla FD','Onda de choque':'poner onda','Brains Way':'poner brains'};
c.alicanteTherapyProfessionals=Object.fromEntries(services.map(service=>[service,all]));
for(const service of services){
 const task={service,services:[service]};
 for(const selected of [...all,'']){
  const plan={...base,mainProfessional:osteopath,readaptProfessional:selected};
  assert.deepEqual(Array.from(c.api.planQualified(task,plan)),allowed,service+' must offer every authorized readaptador');
 }
}
const availability=fixture();
availability.appointmentWithinAllTherapistSchedules=row=>({ok:row.professional!==names[2]});
const robot=makePlan([['Robot',1]],{readaptProfessional:names[2]},availability);
assert.deepEqual(robot.errors,[]);
assert.equal(robot.rows[0].professional,names[3]);
assert.equal(robot.rows[0].therapists.Robot,names[3]);
assert(!robot.rows[0].substitutedFrom);
robot.rows[0].professional=names[0];
robot.rows[0].therapists.Robot=names[0];
assert(Array.from(availability.api.planningRuleViolations(robot.draft)).some(error=>error.includes('readaptador autorizado')));

const fixed=makePlan([['Readaptación',1]],{readaptProfessional:names[2]});
assert.deepEqual(fixed.errors,[]);
fixed.rows[0].professional=names[3];
fixed.rows[0].therapists['Readaptación']=names[3];
assert(Array.from(fixed.c.api.planningRuleViolations(fixed.draft)).some(error=>error.includes('elegido en el presupuesto')));

c.therapyCompetencyRequirement.DPA='poner DPA';
c.alicanteTherapyProfessionals.DPA=all;
for(const name of all)c.professionalCompetencies[name].push('poner DPA');
assert.deepEqual(Array.from(c.api.planQualified({service:'DPA'},{...base,readaptProfessional:allowed[2]})),[allowed[2]]);
assert.deepEqual(Array.from(c.api.planQualified({service:'DPA'},{...base,readaptProfessional:''})),[]);
console.log('PASS Murcia: equipment uses any available authorized readaptador; DPA and readaptation stay assigned');
