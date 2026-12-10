const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').resolve(__dirname,'../modules/agenda.html'),'utf8');

const hotfix=source.match(/<script id="atlas-v136-appointment-hotfix">([\s\S]*?)<\/script>/)?.[1]||'';
assert(hotfix.includes("equipmentTherapyOptions['MBST OSTEOSPIN']=mbstServices"));
assert(hotfix.includes("resourceDefaultTherapies['MBST OSTEOSPIN']=mbstServices[0]"));
assert(hotfix.includes("equipmentTherapyOptions['MBST FLEX']=flexServices"));
assert(hotfix.includes("resourceDefaultTherapies['MBST FLEX']=flexServices[0]"));
assert.match(hotfix,/const flexServices=\[[\s\S]*?'MBST FLEX Artrosis'/);
assert.doesNotMatch(hotfix,/resourceDefaultTherapies\['MBST FLEX'\]\s*=\s*'Fisioterapia neurológica'/);
console.log('PASS Murcia: MBST FLEX abre con MBST FLEX Artrosis y conserva Osteospin');
