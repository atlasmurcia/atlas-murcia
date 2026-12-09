// Isolated synthetic fixtures: no clinic, authentication, database or storage connection.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('modules/agenda.html','utf8'),shell=fs.readFileSync('atlas.html','utf8');
const helpers=html.slice(html.indexOf(' const cloneAgendaRows='),html.indexOf(' function settingsRequest(',html.indexOf(' const cloneAgendaRows=')));
const saver=html.slice(html.indexOf(' window.atlasSaveAgendaBlocksCentral=async function(){'),html.indexOf(' function persistCompany(',html.indexOf(' window.atlasSaveAgendaBlocksCentral=async function(){')));
assert(helpers&&saver);assert(!saver.includes('waitForSettingsReady'));
const clone=x=>JSON.parse(JSON.stringify(x));
const block=(id=1,reason='Prueba')=>({id,type:'partial',date:'2027-01-11',endDate:'2027-01-11',start:'09:00',end:'10:00',resources:['Profesional de prueba'],reason,repeat:'none',weekdays:[]});
function harness(options={}){
 const calls=[],cache=[],status={textContent:''},base=clone(options.base||[]);let remote=clone(options.remote||base),overrides=clone(options.remoteOverrides||[]),writes=0,reads=0,release;
 const c={console:{error(){}},JSON,Map,Error,Date,setTimeout:fn=>{fn();return 0},agendaBlocks:base,agendaAvailabilityOverrides:clone(options.baseOverrides||[]),cfg:{blocks:base,hours:{1:[['08:00','22:00']]},holidays:['2027-01-01']},agendaBlocksWritePending:false,agendaBlocksWriteEpoch:0,settingsReady:false,document:{getElementById:()=>status},waitForSettingsReady(){throw Error('Global settings initialization must not be required')},settingsRequest:async(action,payload)=>{calls.push({action,payload:clone(payload||{})});if(action==='settings:getAgendaBlocks'){reads++;if(options.readError)throw Error('Read failed');if(options.pauseRead&&reads===1)await new Promise(resolve=>release=resolve);return options.invalidRead?{}:{blocks:clone(remote),availabilityOverrides:clone(overrides),blocksPresent:options.blocksPresent!==false,overridesPresent:true}}assert.equal(action,'settings:updateAgendaBlocks');writes++;if(options.denied)throw Object.assign(Error('Sin permiso'),{code:'42501'});if(options.writeError)throw Error('Write failed');remote=clone(payload.blocks);overrides=clone(payload.availabilityOverrides);if(options.lostReply&&writes===1)throw Error('Lost reply after commit');return{payload:{blocks:options.wrongReply?remote.map(x=>({...x,end:'23:00'})):clone(remote),availabilityOverrides:options.wrongOverrides?[]:clone(overrides)}}}};
 c.window=c;c.atlasCacheWrite=(key,value)=>cache.push(JSON.parse(value));vm.createContext(c);vm.runInContext(helpers+saver,c);
 c.agendaBlocks=clone(options.desired||base);if(options.desiredOverrides)c.agendaAvailabilityOverrides=clone(options.desiredOverrides);
 return{c,calls,cache,status,remote:()=>remote,writes:()=>writes,release:()=>release?.()};
}
(async()=>{
 let h=harness({desired:[block()]});await h.c.atlasSaveAgendaBlocksCentral();assert.equal(h.remote().length,1);assert.equal(h.c.settingsReady,false);assert.equal(h.calls[0].action,'settings:getAgendaBlocks');assert.equal(h.cache[0].holidays[0],'2027-01-01');assert.equal(h.c.agendaBlocksWritePending,false);
 h=harness({base:[block()],desired:[],remote:[block(),block(2,'Creado en otro equipo')]});await h.c.atlasSaveAgendaBlocksCentral();assert.deepEqual(h.remote().map(x=>x.id),[2]);
 h=harness({base:[block()],desired:[block(1,'Nuevo motivo')],remote:[block(),block(2)]});await h.c.atlasSaveAgendaBlocksCentral();assert.equal(h.remote()[0].reason,'Nuevo motivo');assert.equal(h.remote().length,2);
 h=harness({base:[block()],desired:[block(),block(3)],remote:[block(1,'Modificación remota'),block(2)]});await h.c.atlasSaveAgendaBlocksCentral();assert.deepEqual(h.remote().map(x=>x.id),[1,2,3]);assert.equal(h.remote()[0].reason,'Modificación remota');
 for(const desired of [[],[block(1,'Mi cambio')]]){h=harness({base:[block()],desired,remote:[block(1,'Cambio remoto')]});await assert.rejects(h.c.atlasSaveAgendaBlocksCentral(),/otro equipo|Actualiza la agenda/);assert.equal(h.writes(),0);assert.equal(h.cache.length,0);assert.equal(h.c.agendaBlocksWritePending,false)}
 h=harness({base:[block()],desired:[block(1,'Mi cambio')],remote:[]});await assert.rejects(h.c.atlasSaveAgendaBlocksCentral(),/eliminado/);assert.equal(h.writes(),0);
 h=harness({base:[block()],desired:[block(),block(3)],remote:[],blocksPresent:false});await h.c.atlasSaveAgendaBlocksCentral();assert.equal(h.remote().length,2);
 h=harness({desired:[block()],lostReply:true});await h.c.atlasSaveAgendaBlocksCentral();assert.equal(h.remote().length,1);assert.equal(h.writes(),2);
 for(const option of ['readError','writeError','invalidRead','wrongReply']){h=harness({desired:[block()],[option]:true});await assert.rejects(h.c.atlasSaveAgendaBlocksCentral());assert.equal(h.cache.length,0);assert.equal(h.c.agendaBlocksWritePending,false);assert.equal(h.status.textContent,'Bloqueo no confirmado en servidor')}
 h=harness({desired:[block()],denied:true});await assert.rejects(h.c.atlasSaveAgendaBlocksCentral(),/Sin permiso/);assert.equal(h.writes(),1);assert.equal(h.cache.length,0);
 const opening={id:50,kind:'open',date:'2027-01-11',resource:'Profesional de prueba',start:'08:00',end:'09:00'};
 h=harness({desired:[block()],remoteOverrides:[opening]});await h.c.atlasSaveAgendaBlocksCentral();assert.equal(h.c.agendaAvailabilityOverrides.length,1);
 h=harness({baseOverrides:[opening],desiredOverrides:[],remoteOverrides:[opening],desired:[block()],wrongOverrides:true});await h.c.atlasSaveAgendaBlocksCentral();assert.equal(h.c.agendaAvailabilityOverrides.length,0);
 h=harness({desired:[block()],desiredOverrides:[opening],wrongOverrides:true});await assert.rejects(h.c.atlasSaveAgendaBlocksCentral());assert.equal(h.cache.length,0);
 h=harness({desired:[block()],pauseRead:true});const pending=h.c.atlasSaveAgendaBlocksCentral();await assert.rejects(h.c.atlasSaveAgendaBlocksCentral(),/Espera/);h.release();await pending;assert.equal(h.remote().length,1);
 // Both reads and writes stay scoped to the current clinic; authorization remains in the existing RPC.
 const start=shell.indexOf("else if(m.action==='settings:getAgendaBlocks')"),end=shell.indexOf("else if(m.action==='settings:upsert')",start),AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
 const run=new AsyncFunction('db','context','m',`let result;if(false){}${shell.slice(start,end)}return result;`),filters=[],rpcCalls=[];
 const context={organizationId:'synthetic-org',clinicId:'synthetic-clinic'};
 const db={from(table){assert.equal(table,'clinic_settings');const q={select(){return q},eq(k,v){filters.push([k,v]);return q},maybeSingle:async()=>({data:{payload:{blocks:[block()],availabilityOverrides:[],privateSetting:'Not returned'}},error:null})};return q},rpc(name,args){rpcCalls.push({name,args});return{single:async()=>({data:{payload:{blocks:args.p_blocks,availabilityOverrides:args.p_availability_overrides}},error:null})}}};
 let r=await run(db,context,{action:'settings:getAgendaBlocks'});assert.equal(r.data.blocks.length,1);assert(!('privateSetting' in r.data));assert.deepEqual(filters,[['organization_id','synthetic-org'],['clinic_id','synthetic-clinic'],['section','agenda']]);
 await run(db,context,{action:'settings:updateAgendaBlocks',payload:{blocks:[block()],availabilityOverrides:[]}});assert.equal(rpcCalls[0].name,'atlas_update_agenda_blocks');assert.equal(rpcCalls[0].args.p_clinic_id,'synthetic-clinic');
 const badDb={from(){return{select(){return this},eq(){return this},maybeSingle:async()=>({data:{payload:{blocks:'invalid'}},error:null})}}};await assert.rejects(run(badDb,context,{action:'settings:getAgendaBlocks'}),/no es válida/);
 assert.match(shell,/!\['settings:list','settings:getAgendaBlocks'\]\.includes\(m.action\)/);
 console.log('PASS: independent settings load; create/edit/delete; preserving unrelated remote blocks and openings; stale edit/delete conflicts; retry after committed write; read/write/permission failures; full reply verification; no speculative cache; duplicate save protection; scoped reads and unchanged RPC authorization.');
})().catch(error=>{console.error(error);process.exitCode=1});
module.exports={helpers,saver};
