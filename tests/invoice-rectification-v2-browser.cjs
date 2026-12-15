const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const original={id:'synthetic-invoice',payment_id:'synthetic-payment',status:'issued',invoice_type:'F1',
  invoice_number:'SINT-F-01',issue_date:'2026-01-02',total:100,subtotal:95,tax_amount:5,
  lines:[{description:'Servicio ficticio',tax_rate:0,total:45,subtotal:45,tax_amount:0},
  {description:'Producto ficticio',tax_rate:10,total:55,subtotal:50,tax_amount:5}]};
const fixture=`<!doctype html><meta charset="utf-8"><style>iframe{width:98vw;height:95vh;border:0}</style><iframe src="/modules/${'{MODULE}'}.html"></iframe><script>
 const f=document.querySelector('iframe'), original=${JSON.stringify(original)}, rows=[original];
 window.emissions=[];window.rejectOnce=false;let draft=null,rev=0;
 addEventListener('message',e=>{
  if(e.source!==f.contentWindow||e.data?.type!=='atlas:central-db-request')return;
  const {requestId,action,payload}=e.data;let data=[],ok=true,error;
  if(action==='invoices:listForPayment')data=rows;
  if(action==='invoices:rectificationDraftGet')data=draft;
  if(action==='invoices:rectificationDraftSave'){draft={...payload,revision:++rev};data=draft;}
  if(action==='invoices:rectificationDraftDelete'){draft=null;data=true;}
  if(action==='invoices:rectifyV2'|| action==='invoices:rectificationDraftIssue'){
   window.emissions.push({action,payload}); const fields=action==='invoices:rectificationDraftIssue'?draft:payload;
   if(window.rejectOnce){window.rejectOnce=false;ok=false;error='Confirmación ficticia perdida';data=null}
   else {const line=original.lines[fields.lineIndexes[0]-1]||original.lines[0];
    const total=fields.mode==='full'?100:fields.mode==='amount'?fields.amount:line.total;
    data={...original,id:'synthetic-rect-'+window.emissions.length,invoice_number:'SINT-R-01',
      original_invoice_id:original.id,rectification_reason:fields.reason,invoice_type:fields.invoiceType,
      issue_date:fields.issueDate,total:-total,lines:[{...line,original_line_index:fields.lineIndexes[0]||1}]};rows.push(data);draft=null;}
  }
  e.source.postMessage({type:'atlas:central-db-response',requestId,ok,data,error},'*');
 });
 </script>`;
(async()=>{
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://127.0.0.1').pathname;
  if(['/ficha','/agenda'].includes(p)){res.setHeader('content-type','text/html');return res.end(fixture.replace('{MODULE}',p.slice(1)))}
  const f=path.resolve(root,'.'+p);
  if(!f.startsWith(root+path.sep)||!fs.existsSync(f)){res.writeHead(404);return res.end()}
  res.setHeader('content-type',p.endsWith('.html')?'text/html':p.endsWith('.js')?'application/javascript':'text/plain');res.end(fs.readFileSync(f));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const base='http://127.0.0.1:'+server.address().port;
  for(const module of ['ficha','agenda']){
   const page=await browser.newPage({viewport:{width:1080,height:940}});
   await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   const origin=base+'/'+module;
   await page.goto(origin,{waitUntil:'domcontentloaded'});
   const view=page.frameLocator('iframe'), frame=await (await page.locator('iframe').elementHandle()).contentFrame();
   await frame.waitForURL('**/modules/'+module+'.html');
   assert.ok(frame);
   if(module==='ficha'){
    await frame.waitForFunction(()=>typeof window.atlasViewPatientIssuedInvoice==='function');
    await frame.evaluate(()=>window.atlasViewPatientIssuedInvoice({id:'synthetic-payment',method:'card'}));
   }else{
    await frame.waitForFunction(()=>typeof window.atlasOpenFiscalDocument==='function');
    await frame.evaluate(()=>{cashMovements.push({id:'synthetic-movement',centralPaymentId:'synthetic-payment',receiptCode:'SINT',amount:100,patient:'Ficticio'});return window.atlasOpenFiscalDocument('synthetic-movement')});
   }
   await view.getByRole('button',{name:'Emitir rectificativa',exact:true}).click();
   const form=view.locator('.atlas-rectification-form');
   const d=form.locator('[name=issueDate]'), m=form.locator('[name=mode]'), send=form.getByRole('button',{name:'Confirmar y emitir rectificativa'});
   const today=await d.inputValue(); assert.match(today,/^\d{4}-\d{2}-\d{2}$/);
   assert.equal(await m.locator('option[value=amount]').evaluate(x=>x.disabled),true);
   const save=form.getByRole('button',{name:'Guardar borrador sin emitir'});
   const reopen=async()=>{
    await form.getByRole('button',{name:'Volver a la factura'}).click();
    await view.getByRole('button',{name:'Emitir rectificativa',exact:true}).click();
   };
   await d.fill('2030-01-01');assert.equal(await send.isDisabled(),true);
   await m.selectOption('concepts');
   await form.locator('input[name=lines][value="2"]').check();
   await form.locator('[name=reason]').fill('Devolución simulada');
   await save.click();await form.getByText('Borrador no emitido · 2030-01-01',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.emissions.length),0);
   await reopen();await form.getByText('Borrador no emitido · 2030-01-01',{exact:true}).waitFor();
   assert.equal(await d.inputValue(),'2030-01-01');assert.equal(await send.isDisabled(),true);
   assert.equal(await form.locator('[name=reason]').inputValue(),'Devolución simulada');
   assert.equal(await form.locator('[name=lines][value="2"]').isChecked(),true);
   await d.fill(today);assert.equal(await send.isDisabled(),true);
   await save.click();await form.getByText('Borrador no emitido · '+today,{exact:true}).waitFor();
   assert.equal(await send.isEnabled(),true);
   assert.equal(await page.evaluate(()=>window.emissions.length),0);
   await page.evaluate(()=>window.rejectOnce=true);await send.click();
   await form.getByRole('alert').waitFor();
   assert.match(await form.getByRole('alert').textContent(), /Confirmación ficticia perdida/);
   await send.click();await view.getByText('SINT-R-01',{exact:true}).waitFor();
   const calls=await page.evaluate(()=>window.emissions);
   assert.equal(calls.length,2);assert.equal(calls[0].payload.requestId,calls[1].payload.requestId);
   assert.deepEqual(calls[1],{action:'invoices:rectificationDraftIssue',payload:{invoiceId:'synthetic-invoice',revision:2,requestId:calls[0].payload.requestId}});
   await page.close();
  }
  console.log('Verified via local browser: patient invoice and cash document paths, future draft save and reopen, no issue until date resaved, linked simulated response, stable retry key. External network blocked.');
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(err=>{console.error(err);process.exitCode=1});
