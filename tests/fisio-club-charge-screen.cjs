// Exercise the actual grouped Cobrar form with synthetic appointments and a mocked
// central catalog; a stale local Club rate of 45 must never decide today's price.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const source=fs.readFileSync(process.env.AGENDA_SOURCE||__dirname+'/../modules/agenda.html','utf8');
const clubHelper=source.split('\n').find(line=>line.startsWith('window.atlasClubPrice='));
const start=source.lastIndexOf(' const previousOpenCharge=window.openAppointmentCharge;',source.indexOf(' function applyClubPrices(')),end=source.indexOf('\n})();',start);
const central='(()=>{'+source.slice(start,end)+'})();';
const grouped=source.match(/<script id="atlas-v136-same-day-group-payment">([\s\S]*?)<\/script>/)[1];
const basePrice=source.split('\n').find(line=>line.includes('const appointmentLinePrice=(a,service,index)'));
// The isolated fixture must not concatenate CSS inside unrelated invoice/print
// templates. Keep the actual grouped-charge styles and basic modal controls.
const styles=source.match(/<style id="atlas-v136-same-day-group-payment-style">([\s\S]*?)<\/style>/)[1]+'body{font:14px Arial,sans-serif;background:#a0a9af;color:#183748;margin:0} .modalback{display:none;position:fixed;inset:0;align-items:center;justify-content:center}.modalback.open{display:flex}.modal{background:#fff;padding:22px;border-radius:14px;max-height:92vh;overflow:auto;box-sizing:border-box}input,button{box-sizing:border-box;font:inherit;padding:7px;border:1px solid #c7dce5;border-radius:6px}input[type=checkbox]{width:17px;height:17px} .callout{background:#e8f6fb;padding:12px;border-radius:8px}.atlas-charge-club{background:#e3f6eb;color:#126a3c;padding:8px;border-radius:6px}.small{font-size:12px;color:#52717e}.muted{color:#52717e}';
function setup(){
  Object.assign(window,{spend:2000,denyCatalog:false,duplicateCatalog:false,rate:55,calls:[],alerts:[],patientMaster:[{code:'SYNTHETIC',remoteId:'synthetic-patient',name:'Paciente ficticio'}],appointments:[],cashMovements:[],professionals:[],equipment:[],PRICE:{FISIOAVANZADA:65,SIS:25,'Camilla FD':65}});
  window.fixtureAppointments=()=>[{id:'a',patientCode:'SYNTHETIC',patient:'Paciente ficticio',date:'2027-01-21',time:'08:00',status:'Confirmada',services:['SIS'],resources:[]},{id:'b',patientCode:'SYNTHETIC',patient:'Paciente ficticio',date:'2027-01-21',time:'08:30',status:'Confirmada',services:['FISIOAVANZADA'],resources:[]},{id:'c',patientCode:'SYNTHETIC',patient:'Paciente ficticio',date:'2027-01-21',time:'09:30',status:'Confirmada',services:['Camilla FD'],resources:[]},{id:'d',patientCode:'SYNTHETIC',patient:'Paciente ficticio',date:'2027-02-02',time:'10:00',status:'Confirmada',services:['FISIOAVANZADA CLUB AFILIADOS'],resources:[]}];
  window.appointments=fixtureAppointments();
  window.normalizeSearch=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();window.hesc=s=>String(s??'');window.money=n=>Number(n).toFixed(2)+' €';
  window.sales={products:[],services:[{name:'FISIOAVANZADA',price:65,clubPrice:45,active:true},{name:'FISIOAVANZADA CLUB AFILIADOS',price:45,active:true},{name:'SIS',price:25,clubPrice:12,active:true},{name:'Camilla FD',price:65,clubPrice:45,active:true}]};
  localStorage.setItem('atlasAlicanteSalesConfig_V1',JSON.stringify(sales));
  window.appointmentByUiKey=id=>appointments.find(a=>a.id===id);window.patientByCode=code=>patientMaster.find(p=>p.code===code);window.atlasExistingPayment=()=>null;window.openDrawer=()=>{};window.resourcesForTherapy=()=>[];window.updateChargeTotal=()=>{};
  window.atlasSaleProfessionalAttribution={label:()=> 'Profesional ficticio'};
  window.alert=message=>alerts.push(message);
  window.atlasCentralRequest=async(action,payload)=>{calls.push(action);if(action==='payments:list')return[{patient_id:payload.patientId,status:'completed',amount:spend}];if(action==='payments:listGrouped')return[];if(action==='settings:list'){if(denyCatalog)throw Error('Catálogo no disponible');const services=[{name:'FISIOAVANZADA',price:65,clubPrice:rate,active:true},{name:'FISIOAVANZADA CLUB AFILIADOS',price:rate,active:true}];if(duplicateCatalog)services.push({...services[0]});return[{section:'sales',payload:{services}}]}throw Error('Escritura inesperada: '+action)};
  window.openAppointmentCharge=()=>{document.getElementById('appointmentChargeSummary').innerHTML='Paciente ficticio';document.getElementById('appointmentChargeLines').innerHTML='<input data-charge-price value="65.00">';document.getElementById('appointmentChargeBack').classList.add('open')};
}
async function cases(){
 const el=id=>document.querySelector('[data-appointment-id="'+id+'"]').parentElement.querySelector('[data-charge-price]'),price=id=>el(id).value;
 const value=id=>document.getElementById(id).value;
 const open=()=>openAppointmentCharge('b'),modal=()=>document.getElementById('appointmentChargeBack').classList.contains('open');
 const eq=(actual,expected)=>{if(actual!==expected)throw Error('Esperado '+expected+'; recibido '+actual)};
 try{
  await open();eq(price('a'),'12.00');eq(price('b'),'55.00');eq(price('c'),'45.00');eq(price('d'),'55.00');eq(value('appointmentChargeTotal'),'112.00');eq(document.getElementById('confirmAppointmentChargeBtn').disabled,false);eq(el('b').parentElement.querySelector('[data-charge-final]').value,'55.00');if(el('b').getBoundingClientRect().width<40||getComputedStyle(el('b')).visibility!=='visible')throw Error('El importe de Fisioavanzada no está visible');
  el('b').value='50';el('b').dispatchEvent(new Event('input',{bubbles:true}));eq(value('appointmentChargeTotal'),'107.00');
  rate=56;await open();eq(price('b'),'56.00');eq(price('d'),'56.00');
  rate=55;spend=1300;await open();eq(price('b'),'65.00');eq(price('d'),'55.00');
  appointments=[{...fixtureAppointments()[3],id:'b',date:'2026-12-15'}];denyCatalog=true;let n=calls.filter(x=>x==='settings:list').length;await open();eq(price('b'),'45.00');eq(calls.filter(x=>x==='settings:list').length,n);
  appointments=fixtureAppointments();spend=2000;alerts=[];await open();eq(modal(),false);eq(document.getElementById('confirmAppointmentChargeBtn').disabled,true);if(!alerts.join(' ').includes('No se ha registrado ningún cobro'))throw Error('Falta aviso de fallo');
  denyCatalog=false;duplicateCatalog=true;alerts=[];await open();eq(modal(),false);if(!alerts.join(' ').includes('no ha confirmado la tarifa'))throw Error('Falta aviso de duplicado');
  duplicateCatalog=false;appointments=[fixtureAppointments()[0]];n=calls.filter(x=>x==='settings:list').length;await openAppointmentCharge('a');eq(price('a'),'12.00');eq(calls.filter(x=>x==='settings:list').length,n);
  if(!calls.every(a=>['payments:list','payments:listGrouped','settings:list'].includes(a)))throw Error('Escritura inesperada');
  appointments=fixtureAppointments();await open();eq(price('b'),'55.00');
  document.body.dataset.result='passed';
 }catch(e){document.body.dataset.result='failed';document.getElementById('testResult').textContent=e.stack;document.getElementById('appointmentChargeBack').classList.remove('open')}
}
const fixture='<!doctype html><meta charset="utf-8"><title>Tarifa Club: prueba ficticia</title><style>'+styles+'</style><body><main><p id="testResult">Prueba ficticia</p><div class="modalback" id="appointmentChargeBack"><div class="modal" style="width:min(1120px,97vw)"><h2>Cobrar cita · prueba ficticia</h2><div id="appointmentChargeSummary"></div><div id="appointmentChargeLines"></div><label>Total <input id="appointmentChargeTotal"></label><button id="confirmAppointmentChargeBtn">Confirmar cobro</button></div></div></main><script>('+setup.toString()+')();'+clubHelper+'\n'+basePrice+'\nwindow.atlasGroupedPaymentHelpersV136={appointmentLinePrice};'+central+grouped+'('+cases.toString()+')();<\/script></body>';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-fisio-club-')),file=path.join(dir,'test.html'),screenshot=path.join(dir,'club.png');fs.writeFileSync(file,fixture);
if(process.env.FIXTURE_ONLY){console.log(file);process.exit(0)}
const result=spawnSync(process.env.CHROME_PATH||'chromium',['--headless','--disable-gpu','--disable-dev-shm-usage','--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-first-run','--no-default-browser-check','--user-data-dir='+path.join(dir,'profile'),'--window-size=1280,950','--virtual-time-budget=3000','--screenshot='+screenshot,'--dump-dom',require('node:url').pathToFileURL(file).href],{encoding:'utf8',timeout:45000,maxBuffer:8*1024*1024});
assert.equal(result.status,0,result.stderr||String(result.error));const failure=result.stdout.match(/<p id="testResult">([\s\S]*?)<\/p>/);assert.match(result.stdout,/<body[^>]*data-result="passed"/,failure?.[1]||result.stdout.slice(0,2000));
console.log('PASS: cobro agrupado con caché 45/servidor 55, cita futura, total, edición manual, cambio de tarifa, no afiliado, tarifa histórica, error de conexión, duplicado, otros servicios. Sin escrituras.');
console.log('VISUAL_PNG_BASE64:'+fs.readFileSync(screenshot).toString('base64'));
