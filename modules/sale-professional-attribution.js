(function(root){
 'use strict';
 const norm=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
 function resolve(appointment,service,professionals){
  const known=new Map((professionals||[]).map(name=>[norm(name),name]));
  const names=values=>[...new Set(values.map(value=>known.get(norm(value))).filter(Boolean))];
  const columns=names([appointment?.resource,...(appointment?.resources||[])]);
  const mapped=names(Object.entries(appointment?.therapists||{}).filter(([name])=>norm(name)===norm(service)).map(([,name])=>name));
  if(columns.length===1)return columns[0];
  if(columns.length>1){const matches=mapped.filter(name=>columns.includes(name));return matches.length===1?matches[0]:''}
  // Sin columna de persona no se atribuye una venta a una persona por defecto.
  return '';
 }
 function equipmentOnly(appointment,service,professionals,isEquipmentService){
  const known=new Set((professionals||[]).map(norm));
  return typeof isEquipmentService==='function'&&isEquipmentService(service)===true&&![appointment?.resource,...(appointment?.resources||[])].some(name=>known.has(norm(name)));
 }
 function label(appointment,service,professionals,isEquipmentService){
  return resolve(appointment,service,professionals)||(equipmentOnly(appointment,service,professionals,isEquipmentService)?'Equipo sin profesional asignado':'Asignar en la agenda antes de cobrar');
 }
 function snapshot(items,professionals,isEquipmentService){
  return items.flatMap(item=>item.serviceLines.map(line=>{
   const appointment=item.appointment,professional=resolve(appointment,line.service,professionals);
   const onlyEquipment=!professional&&equipmentOnly(appointment,line.service,professionals,isEquipmentService);
   if(!professional&&!onlyEquipment)throw Error('Asigna un profesional en la agenda para '+line.service+' ('+appointment.date+' '+appointment.time+') antes de cobrar.');
   const amount=Number(line.amount);
   if(!Number.isFinite(amount)||amount<0)throw Error('El importe del servicio no es válido.');
   return {service:line.service,professional,amount,appointment_local_id:String(appointment.id),appointment_central_id:item.centralAppointmentId||appointment.centralId||'',appointment_date:appointment.date,appointment_time:appointment.time,source:onlyEquipment?'equipment_only':'agenda_column'};
  }));
 }
 function read(movement){
  const rows=movement.serviceAttributions;
  if(!Array.isArray(rows)||!rows.length)return [];
  const products=(movement.products||[]).reduce((sum,line)=>sum+Number(line.totalGross??line.amount??0),0),total=Number(movement.amount)-products;
  if(!Number.isFinite(total)||rows.some(row=>!row.service||(!row.professional&&row.source!=='equipment_only')||!Number.isFinite(row.amount)||row.amount<0))return [];
  if(Math.abs(rows.reduce((sum,row)=>sum+row.amount,0)-total)>0.011)return [];
  return rows;
 }
 const api={resolve,label,snapshot,read};
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.atlasSaleProfessionalAttribution=api;
})(typeof window==='object'?window:globalThis);
