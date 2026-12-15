const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=uuid(1), clinic=uuid(2), actor=uuid(3), otherOrg=uuid(5);
const mixed=[{kind:'service',description:'Concepto ficticio exento',tax_rate:0,tax_treatment:'Exento',total:45,subtotal:45,tax_amount:0},
 {kind:'product',description:'Producto ficticio gravado',tax_rate:10,tax_treatment:'IVA 10 % incluido',total:55,subtotal:50,tax_amount:5}];
const taxed=[{kind:'product',description:'Producto ficticio',tax_rate:10,tax_treatment:'IVA 10 % incluido',total:11,subtotal:10,tax_amount:1}];
test('rectification records in isolated Postgres: balance, ACL, retries, dates and one controlled queue row',async()=>{
 const db=new PGlite({extensions:{pgcrypto}}); try {
 const migration=readFileSync(new URL('../server-proposals/invoice-rectification-v2/migration.sql', 'file://'+__filename),'utf8');
 await db.exec(`
 create role authenticated; create role anon; create role service_role;
 create schema auth; create schema extensions;
 create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('atlas.mock.uid', true),'')::uuid $$;
 create extension pgcrypto schema extensions;
 create table memberships(user_id uuid, organization_id uuid, clinic_id uuid, active bool, role text, permissions jsonb);
 create table sales_invoice_series(id uuid default gen_random_uuid(), organization_id uuid, clinic_id uuid,
 fiscal_year integer, document_class text, prefix text, next_number bigint, updated_at timestamptz,
 unique(organization_id,clinic_id,fiscal_year,document_class));
 create table sales_invoices(id uuid primary key default gen_random_uuid(), organization_id uuid not null, clinic_id uuid not null, payment_id uuid not null,
 original_invoice_id uuid references sales_invoices(id),invoice_type text not null, series text,sequence_number bigint,invoice_number text,
 issue_date date,issuer jsonb,recipient jsonb,lines jsonb,subtotal numeric,tax_rate numeric,tax_amount numeric,total numeric,
 exemption_reason text,rectification_reason text,status text default 'issued',prior_hash text,record_hash text,created_by uuid,created_at timestamptz default now(),
 constraint sales_invoices_invoice_type_check check(invoice_type in ('F1','F2','F3','R1')),
 unique(organization_id,clinic_id,series,sequence_number),unique(organization_id,clinic_id,invoice_number));
 create unique index sales_invoices_one_active_rectification_uq on sales_invoices(original_invoice_id) where original_invoice_id is not null;
 create table sales_invoice_events(organization_id uuid,clinic_id uuid,invoice_id uuid,event_type text,detail jsonb,created_by uuid);
 create table mock_queue(invoice_id uuid primary key);
 create table verifactu_records(created_at timestamptz not null default now());
 create function mock_queue_capture() returns trigger language plpgsql as $$ begin insert into public.mock_queue values(new.id);return new;end $$;
 create trigger capture_queue after insert on sales_invoices for each row when (new.original_invoice_id is not null) execute function mock_queue_capture();
 `);
 await db.exec(migration);
 await db.exec(readFileSync(new URL('../server-proposals/invoice-rectification-drafts/migration.sql', 'file://'+__filename),'utf8'));
 await db.query("insert into memberships values ($1,$2,$3,true,'administrator','{}')",[actor,org,clinic]);
 const {rows:[{today,tomorrow,yesterday}]}=await db.query("select d::text today,(d+1)::text tomorrow,(d-1)::text yesterday from (select (clock_timestamp() at time zone 'Europe/Madrid')::date d) q");
 const issue=async(id,type,lines)=>{const total=lines.reduce((s,l)=>s+l.total,0), base=lines.reduce((s,l)=>s+l.subtotal,0);
  await db.query(`insert into sales_invoices(id,organization_id,clinic_id,payment_id,invoice_type,series,sequence_number,invoice_number,issue_date,issuer,recipient,lines,subtotal,tax_rate,tax_amount,total,exemption_reason,record_hash,created_by) values ($1,$2,$3,$1,$4,'F',10,$1::uuid::text,$5,'{}','{}',$6,$7,10,$8,$9,'Exención ficticia','mock-hash',$10)`,[id,org,clinic,type,yesterday,JSON.stringify(lines),base,total-base,total,actor]);
 };
 const rect=async({id=uuid(10),d=today,mode='full',lines=[],amount=null,reason='Motivo de prueba',code='R1',request=uuid(90),o=org,c=clinic}={})=>
  (await db.query('select * from public.atlas_rectify_sales_invoice_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[o,c,id,d,mode,lines,amount,reason,code,request])).rows[0];
 const state=async(id)=>(await db.query('select status from sales_invoices where id=$1',[id])).rows[0].status;
 const queue=async()=>Number((await db.query('select count(*) from mock_queue')).rows[0].count);
 await issue(uuid(10),'F1',mixed);
 await assert.rejects(rect(),/iniciar sesión/);
 await db.query("select set_config('atlas.mock.uid',$1,false)",[actor]);
 assert.deepEqual((await db.query(`select has_function_privilege('anon','public.atlas_rectify_sales_invoice_v2(uuid,uuid,uuid,date,text,integer[],numeric,text,text,uuid)','execute') as anon,has_function_privilege('authenticated','public.atlas_rectify_sales_invoice_v2(uuid,uuid,uuid,date,text,integer[],numeric,text,text,uuid)','execute') as authenticated`)).rows[0],{anon:false,authenticated:true});
 await assert.rejects(rect({o:otherOrg}),/permiso/);
 await assert.rejects(rect({c:uuid(4)}),/permiso/);
 await assert.rejects(rect({d:tomorrow}),/fecha real/);
 await assert.rejects(rect({d:yesterday}),/fecha real/);
 await assert.rejects(rect({reason:'  '}),/motivo/i);
 await assert.rejects(rect({code:'R5'}),/tipo fiscal/);
 await assert.rejects(rect({mode:'amount',amount:13}),/distintos tratamientos/);
 await assert.rejects(rect({mode:'concepts',lines:[1,1]}),/selección/);
 await assert.rejects(rect({mode:'concepts',lines:[1,2]}),/abono total/);
 assert.equal(await queue(),0);
 await assert.rejects(rect({code:'R3'}),/tipo fiscal/);
 const partialArgs={mode:'concepts',lines:[2],code:'R1',request:uuid(91)};
 const first=await rect(partialArgs);
 assert.equal(first.original_invoice_id,uuid(10));assert.equal(first.issue_date.toISOString().slice(0,10),today);
 assert.deepEqual([Number(first.total),Number(first.subtotal),Number(first.tax_amount)],[-55,-50,-5]);
 assert.deepEqual([first.lines[0].original_line_index,first.lines[0].total,first.lines[0].subtotal,first.lines[0].tax_amount],[2,55,50,5]);
 assert.equal(await state(uuid(10)),'issued');assert.equal(await queue(),1);
 await assert.rejects(db.query('select * from public.atlas_rectify_sales_invoice($1,$2,$3,$4)',[org,clinic,uuid(10),'Intento desde una pestaña antigua']),/estado actualizado/);
 assert.equal((await rect(partialArgs)).id,first.id);assert.equal(await queue(),1);
 await assert.rejects(rect({...partialArgs,request:uuid(92)}),/saldo pendiente/);
 const last=await rect({request:uuid(93)});assert.equal(Number(last.total),-45);assert.equal(await state(uuid(10)),'rectified');
 assert.equal(await queue(),2);assert.equal(last.prior_hash,first.record_hash);
 await assert.rejects(rect({request:uuid(94)}),/abonada por completo/);
 await db.query("update sales_invoices set sequence_number=11,invoice_number='F2' where id=$1",[uuid(10)]); // fixture series separation, not the app
 await issue(uuid(11),'F2',taxed);
 await assert.rejects(rect({id:uuid(11),mode:'amount',amount:11,code:'R5',request:uuid(96)}),/inferior/);
 await assert.rejects(rect({id:uuid(11),code:'R1',request:uuid(97)}),/tipo fiscal/);
 const p1=await rect({id:uuid(11),mode:'amount',amount:3.33,code:'R5',request:uuid(98)});
 const p2=await rect({id:uuid(11),mode:'amount',amount:3.33,code:'R5',request:uuid(99)});
 const p3=await rect({id:uuid(11),code:'R5',request:uuid(100)});
 assert.equal(p1.invoice_type,'R5');assert.equal(p2.prior_hash,p1.record_hash);assert.equal(p3.prior_hash,p2.record_hash);
 assert.equal(Math.round((Number(p1.total)+Number(p2.total)+Number(p3.total))*100),-1100);
 assert.equal(Math.round((Number(p1.subtotal)+Number(p2.subtotal)+Number(p3.subtotal))*100),-1000);
 assert.equal(Math.round((Number(p1.tax_amount)+Number(p2.tax_amount)+Number(p3.tax_amount))*100),-100);
 assert.equal(await state(uuid(11)),'rectified');
 assert.equal(await queue(),5);
 await db.query("update sales_invoices set sequence_number=12,invoice_number='SOLD-F2' where id=$1",[uuid(11)]);
 await issue(uuid(12),'F2',taxed);
 await db.query("update sales_invoices set status='substituted' where id=$1",[uuid(12)]);
 await db.query(`insert into sales_invoices(
 id,organization_id,clinic_id,payment_id,original_invoice_id,invoice_type,series,sequence_number,invoice_number,
 issue_date,issuer,recipient,lines,subtotal,tax_rate,tax_amount,total,record_hash,created_by)
 select $1,organization_id,clinic_id,payment_id,id,'F3','F',13,'SINT-F3',issue_date,issuer,recipient,lines,
 subtotal,tax_rate,tax_amount,total,record_hash,created_by from sales_invoices where id=$2`,[uuid(13),uuid(12)]);
 await assert.rejects(rect({id:uuid(12),code:'R5',request:uuid(101)}),/sustituida/);
 const replacementCredit=await rect({id:uuid(13),code:'R1',request:uuid(102)});
 assert.equal(replacementCredit.original_invoice_id,uuid(13));assert.equal(Number(replacementCredit.total),-11);
 assert.equal(await state(uuid(13)),'rectified');
 await assert.rejects(rect({id:replacementCredit.id,code:'R1',request:uuid(103)}),/factura original/);
 await db.query("update sales_invoices set sequence_number=14,invoice_number='F2-SUST' where id=$1",[uuid(12)]);
 await issue(uuid(14),'F1',mixed);
 const countBefore=await queue();
 const nextNumbers=async()=>JSON.stringify((await db.query("select fiscal_year,document_class,next_number from sales_invoice_series order by fiscal_year,document_class")).rows);
 const numbersBefore=await nextNumbers();
 const getDraft=async()=>(await db.query('select public.atlas_rectification_draft_get($1,$2,$3) as d',[org,clinic,uuid(14)])).rows[0].d;
 const saveDraft=async(date,revision,mode='concepts')=>(await db.query('select public.atlas_rectification_draft_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as d',
   [org,clinic,uuid(14),date,mode,mode==='concepts'?[2]:[],null,'Ajuste ficticio futuro','R1',revision])).rows[0].d;
 const dropDraft=async revision=>db.query('select public.atlas_rectification_draft_delete($1,$2,$3,$4)',[org,clinic,uuid(14),revision]);
 const issueDraft=async(revision,request)=>(await db.query('select * from public.atlas_rectification_draft_issue($1,$2,$3,$4,$5)',[org,clinic,uuid(14),revision,request])).rows[0];
 assert.equal(await getDraft(),null);
 await assert.rejects(saveDraft(yesterday,null),/hoy o posterior/);
 const planned=await saveDraft(tomorrow,null);
 assert.equal((await getDraft()).issueDate,tomorrow);assert.equal(await queue(),countBefore);assert.equal(await nextNumbers(),numbersBefore);
 await assert.rejects(issueDraft(planned.revision,uuid(104)),/día elegido/);
 await assert.rejects(saveDraft(today,null),/borrador cambió/);
 await dropDraft(planned.revision);
 const next=await saveDraft(today,null);
 assert.notEqual(planned.revision,next.revision);await assert.rejects(dropDraft(planned.revision),/borrador cambió/);
 assert.equal(await queue(),countBefore);
 // Simulate another user saving a credit against the remaining line before draft issuance.
 await rect({id:uuid(14),mode:'concepts',lines:[1],request:uuid(105)});
 await assert.rejects(issueDraft(next.revision,uuid(106)),/saldo cambió/);
 assert.equal((await getDraft()).balanceChanged,true);
 const final=await saveDraft(today,next.revision,'full');
 const manual=await issueDraft(final.revision,uuid(106));
 assert.equal(manual.original_invoice_id,uuid(14));assert.equal(Number(manual.total),-55);
 assert.equal(await getDraft(),null);
 assert.equal((await issueDraft(final.revision,uuid(106))).id,manual.id);
 assert.equal(await queue(),countBefore+2);
 } finally {await db.close()}
});
