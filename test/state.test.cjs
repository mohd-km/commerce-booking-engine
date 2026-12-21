'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {CommerceState}=require('../lib/state.cjs');
const NOW=Date.parse('2026-10-24T12:00:00+05:30');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'commerce-engine-'));
 let clock=NOW; const file=path.join(dir,'state.sqlite'),s=new CommerceState(file,()=>clock);
 t.after(()=>{s.close();fs.rmSync(dir,{recursive:true,force:true});});
 s.createRun({id:'run',owner:'operator-demo',account:'demo-account',place:'demo-location',currency:'INR',need:'fixture shopping need',done_when:'owner verified receipt'});
 const mandate={id:'m',run_id:'run',owner:'operator-demo',account:'demo-account',currency:'INR',owner_evidence_ref:'synthetic-owner-mandate',cap_minor:10000,message_cost_cap_minor:100,expires_at:'2026-10-24T13:00:00+05:30',actions:['enquire','counter','prepare_cart','commit_without_payment'],audiences:['supplier'],cart_delta_hashes:['approved-delta'],terms_hashes:['approved-terms']};
 s.grant(mandate);
 const action={run_id:'run',owner:'operator-demo',account:'demo-account',currency:'INR',place:'demo-location',mandate_id:'m',audience:'supplier',kind:'enquire',operation_key:'op',initiates_payment:false,automatic_debit:false,message_cost_minor:0,evidence_ref:'synthetic-current-quote',observed_at:new Date(NOW).toISOString()};
 return {s,file,mandate,action,setClock:v=>clock=v};
}
test('enquiry before total is known can be reserved without an external effect',t=>{
 const {s,action}=fixture(t); const a=s.reserve(action);assert.equal(a.state,'attempted');assert.match(a.warning,/no external operation/);
});
test('payment, deposit and automatic debit attempts fail closed',t=>{
 const {s,action}=fixture(t);
 for(const kind of ['pay','deposit','subscribe'])assert.throws(()=>s.reserve({...action,kind}),/denied/);
 assert.throws(()=>s.reserve({...action,initiates_payment:true}),/Payment boundary/);
 assert.throws(()=>s.reserve({...action,automatic_debit:true}),/Payment boundary/);
 assert.throws(()=>s.reserve({...action,automatic_debit:undefined}),/Payment boundary/);
});
test('another account, owner, currency, location or audience is denied',t=>{
 const {s,action}=fixture(t);
 for(const key of ['account','owner','currency','place'])assert.throws(()=>s.reserve({...action,[key]:'other'}),/mismatch/);
 assert.throws(()=>s.reserve({...action,audience:'other'}),/scope/);
});
test('missing, expired and revoked mandates cannot authorize actions',t=>{
 const {s,action,setClock}=fixture(t);
 assert.throws(()=>s.reserve({...action,mandate_id:'missing'}),/Missing mandate/);
 s.revoke('m');assert.throws(()=>s.reserve(action),/revoked/);
 setClock(NOW+3600001);assert.throws(()=>s.reserve(action),/expired/);
});
test('stale and future observations cannot be used',t=>{
 const {s,action}=fixture(t);
 for(const observed_at of [new Date(NOW-600001).toISOString(),new Date(NOW+1).toISOString()])assert.throws(()=>s.reserve({...action,observed_at}),/stale or in future/);
});
test('unknown totals block commitment but not exact authorised cart preparation',t=>{
 const {s,action}=fixture(t);
 assert.throws(()=>s.reserve({...action,kind:'commit_without_payment',total_minor:null,complete_terms:true,terms_hash:'approved-terms'}),/complete total/);
 assert.throws(()=>s.reserve({...action,kind:'prepare_cart',exact_items_verified:true,expected_before_hash:'before',delta_hash:'unapproved'}),/authorised cart/);
 assert.equal(s.reserve({...action,kind:'prepare_cart',exact_items_verified:true,expected_before_hash:'before',delta_hash:'approved-delta'}).state,'attempted');
});
test('changed terms and total above cap are denied',t=>{
 const {s,action}=fixture(t),a={...action,kind:'commit_without_payment',total_minor:10001,complete_terms:true,terms_hash:'approved-terms'};
 assert.throws(()=>s.reserve(a),/cap/);
 assert.throws(()=>s.reserve({...a,total_minor:100,terms_hash:'changed'}),/Terms outside/);
});
test('committed amounts accumulate across resolved actions',t=>{
 const {s,action}=fixture(t),a={...action,kind:'commit_without_payment',total_minor:6000,complete_terms:true,terms_hash:'approved-terms'};
 const first=s.reserve(a);s.reconcile(first.id,'verified','fixture destination booking');
 assert.throws(()=>s.reserve({...a,operation_key:'second'}),/cap/);
});
test('message fees accumulate and unknown effects retain the account lock',t=>{
 const {s,action}=fixture(t);const first=s.reserve({...action,message_cost_minor:60});
 s.reconcile(first.id,'unknown_effect','fixture timeout');
 assert.throws(()=>s.reserve({...action,operation_key:'second',message_cost_minor:0}),/Unresolved/);
 s.reconcile(first.id,'verified','fixture destination message ID');
 assert.throws(()=>s.reserve({...action,operation_key:'second',message_cost_minor:60}),/cap/);
});
test('duplicate operation keys are denied after a successful destination read',t=>{
 const {s,action}=fixture(t);const first=s.reserve(action);s.reconcile(first.id,'verified','fixture message receipt');
 assert.throws(()=>s.reserve(action),/UNIQUE/);
 assert.equal(s.db.prepare('SELECT count(*) AS n FROM actions').get().n,1);
});
test('second database connection cannot act on an unresolved account',t=>{
 const {s,file,action}=fixture(t);s.reserve(action);const second=new CommerceState(file,()=>NOW);
 try{assert.throws(()=>second.reserve({...action,operation_key:'another'}),/Unresolved/);}finally{second.close();}
});
test('failed gate checks roll back and cannot leave phantom attempts',t=>{
 const {s,action}=fixture(t);assert.throws(()=>s.reserve({...action,kind:'pay'}));
 assert.equal(s.db.prepare('SELECT count(*) AS n FROM actions').get().n,0);
 assert.equal(s.reserve(action).state,'attempted');
});
test('confirmed no-effect can release the account, with a new operation key',t=>{
 const {s,action}=fixture(t);const first=s.reserve(action);s.reconcile(first.id,'no_effect','fixture order history proves absence');
 assert.equal(s.reserve({...action,operation_key:'new-attempt'}).state,'attempted');
});
test('integer money and zoned time are required',t=>{
 const {s,action}=fixture(t);
 for(const value of [-1,0.5,'10',NaN])assert.throws(()=>s.reserve({...action,message_cost_minor:value}),/message cost/);
 assert.throws(()=>s.reserve({...action,observed_at:'2026-10-24T12:00:00'}),/zoned/);
});
test('the gate persists only its known request fields', t => {
  const {s,action} = fixture(t);
  const a = s.reserve({...action, extra: 'untrusted metadata'});
  assert.equal(Object.hasOwn(a,'extra'),false);
  assert.equal(JSON.parse(s.db.prepare('SELECT data FROM actions').get().data).extra,undefined);
});
test('stage_checkout requires https checkout_url and forbids auto_submit', t => {
  const {s,mandate,action} = fixture(t);
  s.grant({...mandate, id:'m2', actions:['stage_checkout']});
  assert.throws(()=>s.reserve({...action, mandate_id:'m2', kind:'stage_checkout', checkout_url:'http://insecure.example/pay', auto_submit:false}),/checkout_url/);
  assert.throws(()=>s.reserve({...action, mandate_id:'m2', kind:'stage_checkout', checkout_url:'https://store.example/checkout', auto_submit:true}),/auto-submit/);
  const staged = s.reserve({...action, mandate_id:'m2', kind:'stage_checkout', checkout_url:'https://store.example/checkout', auto_submit:false});
  assert.equal(staged.state, 'attempted');
  assert.equal(staged.checkout_url, 'https://store.example/checkout');
});
