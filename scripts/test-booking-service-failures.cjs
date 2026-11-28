const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
let rpcResult={data:null,error:{message:'database unavailable'}},queryFails=false,invokeResult;
let localWrites=0;
const row={id:'11111111-1111-4111-8111-111111111111',vendor_id:'vendor',customer_name:'Fixture',total_amount:1000,advance_amount:0,due_amount:1000,payment_status:'pending',booking_status:'confirmed',source:'offline'};
const query={select(){return this;},eq(){return this;},not(){return this;},order(){return this;},range(){return this;},then(resolve){return Promise.resolve({data:queryFails?null:[row],error:queryFails?new Error('database unavailable'):null}).then(resolve);}};
const client={rpc:async()=>rpcResult,from:()=>query,functions:{invoke:async()=>invokeResult}};
const moduleStub={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('services/vendorBookings.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{
 module:moduleStub,exports:moduleStub.exports,console,require(name){if(name==='@/services/supabase')return{supabase:client};if(name.includes('async-storage'))return{getItem:async()=>null,setItem:async()=>localWrites++};return{};}
});
const service=moduleStub.exports.VendorBookingService;
const input={vendorId:'vendor',customerName:'Fixture',customerPhone:'9876543210',eventDate:'2027-12-01',totalAmount:1000,advanceAmount:0};
(async()=>{
 await assert.rejects(service.createOfflineBooking(input),/not confirmed saved/);
 rpcResult={data:null,error:null};await assert.rejects(service.createOfflineBooking(input),/did not confirm/);
 rpcResult={data:row,error:null};const result=await service.createOfflineBooking(input);assert.equal(result.advance_amount,0);assert.equal(result.due_amount,1000);assert.equal(result.payment_status,'pending');
 await assert.rejects(service.createOfflineBooking({...input,advanceAmount:-1}),/valid booking total/);
 await assert.rejects(service.createOfflineBooking({...input,advanceAmount:1001}),/valid booking total/);
 assert.equal(localWrites,0,'failed saves must not create browser records');
 queryFails=true;await assert.rejects(service.getVendorBookings('vendor'),/database unavailable/);await assert.rejects(service.listAllBookingsForAdmin(),/database unavailable/);queryFails=false;
 invokeResult={data:null,error:{context:Response.json({error:'Booking no longer exists',code:'BOOKING_NOT_FOUND'},{status:404})}};
 await assert.rejects(service.verifyBookingPayment({bookingRecordId:row.id,recover:true}),error=>error.code==='BOOKING_NOT_FOUND'&&error.message==='Booking no longer exists');
 invokeResult={data:null,error:{context:Response.json({error:'Still pending',gatewayStatus:'pending'},{status:409})}};
 await assert.rejects(service.verifyBookingPayment({bookingRecordId:row.id,recover:true}),error=>error.gatewayStatus==='pending');
 invokeResult={data:{success:true,bookingStatus:'ADMIN_PENDING',bookingId:'BK',ticketId:'RL'},error:null};assert.equal((await service.verifyBookingPayment({bookingRecordId:row.id,recover:true})).bookingStatus,'ADMIN_PENDING');
 console.log('PASS: offline database failure/missing confirmation/amount validation, no local writes, dashboard read errors and recovery error-code propagation (isolated service adapters).');
})().catch(error=>{console.error(error);process.exitCode=1;});
