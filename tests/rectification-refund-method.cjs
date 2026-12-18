'use strict';
const assert=require('node:assert/strict');
const api=require('../modules/rectification-refund-method.js');
const original={method:'card',metadata:{payment_method_label:'Tarjeta'}};
const invoice={id:'refund-a'};
const event=(id,invoice_id,date,method)=>({id,invoice_id,created_at:date,event_type:'payment_method_changed',detail:{scope:'rectification_refund',new_method:method,breakdown:[]}});
const events=[event('1','refund-a','2026-01-01','cash'),event('2','refund-a','2026-01-02','transfer'),event('3','refund-b','2026-01-03','card')];
assert.equal(api.effective(invoice,original,events).method,'transfer');
assert.equal(api.effective({id:'original'},original,events).method,'card');
assert.equal(original.method,'card');
assert.equal(api.effective(invoice,original,[]).label,'Tarjeta');
assert.deepEqual(api.validate('transfer',-50,[{method:'card',amount:50}]),[]);
assert.deepEqual(api.validate('mixed',-100,[{method:'card',amount:40},{method:'transfer',amount:60}]),[{method:'card',amount:40},{method:'transfer',amount:60}]);
for(const rows of [
 [{method:'card',amount:40},{method:'transfer',amount:59}],
 [{method:'transfer',amount:50},{method:'transfer',amount:50}],
 [{method:'card',amount:-1},{method:'transfer',amount:101}],
 [{method:'card',amount:40.001},{method:'transfer',amount:59.999}],
 [{method:'mixed',amount:40},{method:'transfer',amount:60}]
])assert.throws(()=>api.validate('mixed',-100,rows));
assert.throws(()=>api.validate('__proto__',-50,[]));
console.log('Rectification refund method: passed');
