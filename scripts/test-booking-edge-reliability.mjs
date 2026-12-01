import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import {isPerDayBookingPackage} from '../supabase/functions/_shared/bookingPriceRules.ts';
import {webcrypto} from 'node:crypto';
async function load(name,globals){let handler;const source=await readFile(new URL(`../supabase/functions/${name}/index.ts`,import.meta.url),'utf8');const code=ts.transpileModule(source.replace(/^import[\s\S]*?from\s*["'][^"']+["'];\s*/gm,''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;vm.runInNewContext(code,{Deno:{serve(fn){handler=fn;},env:{get(name){return globals.__env?.[name];}}},Request,Response,crypto:webcrypto,btoa,console:{error(){},warn(){}},corsHeaders:{},json:(v,status=200)=>Response.json(v,{status}),errorMessage:e=>e.message||'error',isPerDayBookingPackage,...globals});return body=>handler(new Request('https://fixture.invalid',{method:'POST',headers:{authorization:'Bearer fixture-user','x-razorpay-signature':'valid','x-razorpay-event-id':'evt_fixture'},body:JSON.stringify(body)}));}
// Webhook uses exactly the same payment finalizer as the checkout, rejects mismatches, and retries DB errors.
let entity={id:'pay_fixture',order_id:'order_fixture',amount:50000,currency:'INR',status:'captured',method:'upi',fee:1180,tax:180};
const observedCosts=[];
let refund=null,finalized=0,refunded=0,failDb=false,eventStatus='received',signature='valid',lookupError=false;
const booking={id:'fixture',booking_id:'BK',razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',booking_fee_amount:500,payment_status:'pending',booking_status:'pending_payment'};
const db={from(table){const q={select(){return q;},insert(){return q;},eq(){return q;},in(){return q;},update(v){if('gateway_fee_minor' in v)observedCosts.push(v);if(table==='subscription_webhook_events')eventStatus=v.processing_status;return q;},single:async()=>({data:{id:'evt'},error:null}),maybeSingle:async()=>({data:table==='vendor_bookings'?booking:null,error:lookupError&&table==='vendor_bookings'?{message:'db unavailable'}:null}),then(resolve){return Promise.resolve({data:null,error:null}).then(resolve);}};return q;},async rpc(name){if(name==='finalize_verified_booking_payment')finalized++;else if(name==='reconcile_booking_gateway_refund')refunded++;else throw new Error('wrong RPC');return {data:{success:true},error:failDb?{message:'database unavailable'}:null};}};
const webhook=await load('razorpay-webhook',{serviceClient:()=>db,requireEnv:()=>'',hmacHex:async()=>signature,constantTimeEqual:(a,b)=>a===b,safeProviderPayload:x=>x});
const event=(type='payment.captured')=>({event:type,payload:{payment:{entity},...(refund?{refund:{entity:refund}}:{})}});
signature='invalid';assert.equal((await webhook(event())).status,401);signature='valid';
assert.equal((await webhook(event())).status,200);assert.equal(finalized,1);assert.equal(eventStatus,'processed');assert.equal(observedCosts[0].gateway_fee_minor,1180);assert.equal(observedCosts[0].gateway_tax_minor,180);
entity.amount=1;assert.equal((await webhook(event())).status,500);assert.equal(finalized,1);entity.amount=50000;
entity.currency='USD';assert.equal((await webhook(event())).status,500);entity.currency='INR';
entity.status='authorized';assert.equal((await webhook(event())).status,500);entity.status='captured';
failDb=true;assert.equal((await webhook(event())).status,500);assert.equal(eventStatus,'failed');failDb=false;
assert.equal((await webhook(event())).status,200);
lookupError=true;assert.equal((await webhook(event())).status,500);lookupError=false;
refund={id:'rfnd_fixture',payment_id:'pay_fixture',amount:50000,currency:'INR'};entity=null;
assert.equal((await webhook(event('refund.processed'))).status,200);assert.equal(refunded,1);
console.log('PASS: signed booking webhook — captured payment, mismatch rejection, database failure/retry and refund lookup (mocked providers/database).');
// Order creation uses authoritative package and add-on prices, and never returns checkout after a failed order-ID write.
let extraPackages=[];
let caller='customer',pkg={id:'pkg',title:'Service',price:8000,discounted_price:null,status:'active',is_active:true},addonPrice=200,saveFails=false,claim=true,reserveFails=false,orderCalls=0,payload;
const orderDb={from(table){let update=null;const q={select(){return q;},eq(){return q;},in(){return q;},limit(){return q;},is(){return q;},update(v){update=v;return q;},maybeSingle:async()=>({data:table==='vendors'?{id:'vendor',management_status:'active',is_verified:true}:claim?{id:'reservation'}:null,error:null}),then(resolve){return Promise.resolve({data:table==='vendor_services'?[pkg,...extraPackages]:table==='vendor_service_items'?[{id:'addon',service_id:'pkg',title:'Add-on',price:addonPrice,item_type:'add_on'}]:null,error:update?.razorpay_order_id&&saveFails?{message:'write failure'}:null}).then(resolve);}};return q;},async rpc(name,args){assert.equal(name,'reserve_booking_checkout');payload=args.p_payload;return{data:reserveFails?null:{...payload,id:'reservation',booking_id:'canonical',ticket_id:'ticket'},error:reserveFails?{message:'conflict',code:'23P01'}:null};}};
const order=await load('create-booking-order',{serviceClient:()=>orderDb,resolveCallerUser:async()=>({user:caller?{id:caller}:null,isServiceRole:false}),checkRateLimit:async()=>true,findBookingReferrer:async()=> 'inviter',issueBookingReferralToken:async code=>({code,token:'valid-proof',expiresAt:Date.now()+600000}),verifyBookingReferralToken:async token=>{if(token!=='valid-proof')throw new Error('Invalid referral proof');return 'RLTEST';},razorpayAuthorization:()=>({header:'fixture',keyId:'fixture'}),hmacHex:async()=> 'deterministic-fixture-key',fetch:async()=>{orderCalls++;return Response.json({id:'order_fixture'});}});
const input={vendorId:'vendor',customerId:'customer',customerName:'Fixture',customerPhone:'9876543210',startDate:'2027-06-01',endDate:'2027-06-01',selectedPackageIds:['pkg'],addOns:[{id:'addon',price:-100000}]};
assert.equal((await order({...input,referralCode:'MANUAL'})).status,400,'manual referral without signed link token accepted');
assert.equal((await order(input)).status,200);assert.equal(payload.referral_link_verified,false);assert.equal(payload.booking_referral_policy,2);assert.equal(payload.referral_code,null);assert.equal(payload.total_amount,8200);assert.equal(payload.customer_id,'customer');
assert.equal(payload.add_ons[0].price,200,'client add-on price trusted');
assert.equal((await order({...input,action:'prepare-referral',referralCode:'RLTEST'})).status,200);
assert.equal((await order({...input,referralToken:'bad-proof'})).status,400);
assert.equal((await order({...input,referralToken:'valid-proof',referralCode:'SWAPPED'})).status,400);
assert.equal((await order({...input,referralToken:'valid-proof',referralCode:'RLTEST'})).status,200);assert.equal(payload.referral_code,'RLTEST');assert.equal(payload.referral_link_verified,true);assert.ok(payload.referral_commission_amount>0);

extraPackages=[{...pkg,id:'second',title:'Hourly service',price:2000,duration_label:'10 hours'},{...pkg,id:'fixed',title:'Fixed event',price:5000,price_type:'fixed',duration_label:'per event'}];
assert.equal((await order({...input,endDate:'2027-06-04',selectedPackageIds:['pkg','second','fixed']})).status,200);
assert.equal(payload.total_amount,60200,'every selected package must multiply by event days; add-ons apply once');
assert.equal(payload.selected_packages[0].subtotal,32000);assert.equal(payload.selected_packages[1].subtotal,8000);assert.equal(payload.selected_packages[2].subtotal,20000);extraPackages=[];
caller=null;assert.equal((await order(input)).status,401);caller='other';assert.equal((await order(input)).status,403);caller='customer';
pkg.is_active=false;assert.equal((await order(input)).status,400);pkg.is_active=true;
assert.equal((await order({...input,startDate:'2027-02-30'})).status,400);
assert.equal((await order({...input,endDate:'2027-13-01'})).status,400);
reserveFails=true;const previous=orderCalls;assert.equal((await order(input)).status,409);assert.equal(orderCalls,previous);reserveFails=false;
saveFails=true;assert.equal((await order(input)).status,500);saveFails=false;
pkg.price=1000;const calls=orderCalls;assert.equal((await order({...input,addOns:[]})).status,200);assert.equal(orderCalls,calls,'zero fee called Razorpay');assert.equal(payload.customer_id,'customer');
console.log('PASS: booking order — authoritative pricing, owner validation, inactive package/date/conflict rejection, DB write failure and zero-fee customer ownership (mocked gateway/database).');

// Admin automatic refund calls Razorpay once, records the provider result, and respects an in-flight idempotent claim.
let refundClaimMode='new',providerCalls=0,recordedResult=null;
const refundUserDb={auth:{getUser:async()=>({data:{user:{id:'admin'}},error:null})},rpc:async name=>{assert.equal(name,'claim_booking_refund_for_gateway');return {data:refundClaimMode==='processing'?{already_processing:true,provider_refund_id:'rfnd_existing'}:{request_id:'11111111-1111-4111-8111-111111111111',payment_id:'pay_fixture',amount_minor:50000,receipt:'booking-refund-fixture-1'},error:null};}};
const refundServiceDb={from(){const q={update(){return q;},eq(){return q;},then(resolve){return Promise.resolve({error:null}).then(resolve);}};return q;},rpc:async(name,args)=>{assert.equal(name,'record_booking_gateway_refund_result');recordedResult=args;return {data:{success:true},error:null};}};
const refundFetch=async(url,options={})=>{providerCalls++;if(String(url).endsWith('/refunds'))return Response.json({items:[]});assert.equal(options.method,'POST');const body=JSON.parse(options.body);assert.equal(body.amount,50000);assert.equal(body.speed,'normal');return Response.json({id:'rfnd_fixture',payment_id:'pay_fixture',amount:50000,currency:'INR',status:'pending',receipt:body.receipt});};
const automaticRefund=await load('process-booking-refund',{__env:{SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',RAZORPAY_MODE:'test',RAZORPAY_KEY_ID:'rzp_test_fixture',RAZORPAY_KEY_SECRET:'secret'},createClient:(_url,key)=>key==='service'?refundServiceDb:refundUserDb,fetch:refundFetch});
let refundResponse=await automaticRefund({bookingId:'22222222-2222-4222-8222-222222222222'});assert.equal(refundResponse.status,200);assert.equal((await refundResponse.json()).status,'pending');assert.equal(providerCalls,2);assert.equal(recordedResult.p_refund_id,'rfnd_fixture');
refundClaimMode='processing';providerCalls=0;refundResponse=await automaticRefund({bookingId:'22222222-2222-4222-8222-222222222222'});assert.equal(refundResponse.status,200);assert.equal((await refundResponse.json()).alreadyProcessing,true);assert.equal(providerCalls,0,'in-flight refund called provider again');
console.log('PASS: admin automatic refund — server-side gateway call, provider reconciliation and in-flight idempotency (mocked provider/database).');
