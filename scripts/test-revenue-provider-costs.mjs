import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
for(const name of ['verify-booking-payment','verify-featured-placement-payment']){
 let handler,updates=[],failCosts=false;
 const booking={id:'11111111-1111-4111-8111-111111111111',booking_id:'BK',vendor_id:'vendor',customer_id:'customer',source:'online',booking_status:'pending_payment',payment_status:'captured',booking_fee_amount:500,amount_minor:50000,currency:'INR',razorpay_order_id:'order_fixture',placement_id:'placement'};
 const db={from(){const q={select(){return q;},eq(){return q;},in(){return q;},or(){return q;},update(value){updates.push(value);return q;},maybeSingle:async()=>({data:booking,error:null}),then(resolve){return Promise.resolve({error:failCosts?{message:'cost write failed'}:null}).then(resolve);}};return q;},rpc:async()=>({data:{success:true},error:null})};
 const source=await readFile(new URL(`../supabase/functions/${name}/index.ts`,import.meta.url),'utf8');
 const code=ts.transpileModule(source.replace(/^import[\s\S]*?from\s*["'][^"']+["'];\s*/gm,''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 vm.runInNewContext(code,{Deno:{serve(fn){handler=fn;}},Request,Response,console:{error(){},warn(){}},corsHeaders:{},json:(v,status=200)=>Response.json(v,{status}),errorMessage:e=>e.message||'error',serviceClient:()=>db,userClient:()=>({}),requireOwnedVendor:async()=>({vendor:{id:'vendor'}}),checkRateLimit:async()=>true,resolveCallerUser:async()=>({user:{id:'customer'},isServiceRole:false}),razorpayAuthorization:()=>({header:'fixture',keySecret:'fixture'}),hmacHex:async()=> 'a'.repeat(64),constantTimeEqual:(a,b)=>a===b,fetch:async()=>Response.json({id:'pay_fixture',order_id:'order_fixture',amount:50000,currency:'INR',status:'captured',fee:1180,tax:180,method:'upi'})});
 const input={bookingRecordId:booking.id,razorpayOrderId:'order_fixture',razorpayPaymentId:'pay_fixture',razorpaySignature:'a'.repeat(64)};
 const send=()=>handler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(input)}));
 assert.equal((await send()).status,200);assert.ok(updates.some(value=>value.gateway_fee_minor===1180&&value.gateway_tax_minor===180),`${name} lost provider cost fields`);
 failCosts=true;const failure=await send();
 if(name==='verify-booking-payment'){assert.equal(failure.status,200,'reporting-only failure must not undo a persisted paid booking');assert.equal((await failure.json()).reportingPending,true);}
 else assert.ok(failure.status>=400,'capture-record persistence failure was silently reported complete');
 console.log(`PASS: ${name} stores provider fee/GST and handles persistence failure without changing payment truth (mocked gateway/database).`);
}
