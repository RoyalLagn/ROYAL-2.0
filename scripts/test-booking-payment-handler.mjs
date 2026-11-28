import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../supabase/functions/verify-booking-payment/index.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source.replace(/^import\s*\{[\s\S]*?\}\s*from\s*"[^"\n]+";/, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
let handler;
let databaseCalls = 0, finalizeCalls = 0, gatewayCalls = 0;
let lookupFails=false,bookingExists=true;
let caller = 'customer1', failFinalize = false, failNetwork = false, captureStatus = 'captured';
const booking = { id: '11111111-1111-4111-8111-111111111111', booking_id: 'BK1', customer_id: 'customer1', source: 'online', razorpay_order_id: 'order_example', booking_status: 'pending_payment', payment_status: 'pending', booking_fee_amount: 1 };
let payment = { id: 'pay_example', order_id: 'order_example', status: 'captured', amount: 100, currency: 'INR', method: 'upi' };
const query = { select() { return this; }, eq() { return this; }, or() { return this; }, async maybeSingle() { return { data: bookingExists ? booking : null, error: lookupFails ? {message:"database offline"} : null }; } };
vm.runInNewContext(code, {
  Deno: { serve(fn) { handler = fn; } }, console:{error(){},warn(){}}, Request, Response,
  corsHeaders: {}, json: (data, status = 200) => Response.json(data, { status }),
  errorMessage: (error, fallback) => error?.message || fallback,
  serviceClient() { databaseCalls++; return { from() { return query; }, async rpc(name) { assert.equal(name,'finalize_verified_booking_payment'); finalizeCalls++; return { data: failFinalize ? null : { success: true }, error: failFinalize ? {message:'database unavailable'} : null }; } }; },
  resolveCallerUser: async () => ({ user: caller ? { id: caller } : null, isServiceRole: false }),
  razorpayAuthorization: () => ({ keySecret: 'fixture-secret', header: 'Basic fixture' }),
  hmacHex: async () => 'expected-signature', constantTimeEqual: (a, b) => a === b,
  fetch: async url => { gatewayCalls++; if(failNetwork) throw new Error('network interruption');
    if(url.endsWith('/payments')) return Response.json({items:payment.status==='failed'?[]:[payment]});
    if(url.endsWith('/capture')) return Response.json({...payment,status:captureStatus});
    return Response.json(payment);
  },
});
const send = body => handler(new Request('https://example.invalid', { method: 'POST', body: typeof body==='string'?body:JSON.stringify(body) }));
for (const body of ['{', 'null', '[]', '{}']) assert.equal((await send(body)).status, 400);
assert.equal(databaseCalls, 0);
const input = { bookingId: 'BK1', razorpayOrderId: 'order_example', razorpayPaymentId: 'pay_example', razorpaySignature: 'expected-signature' };
assert.equal((await send({...input,razorpaySignature:'forged'})).status,400); assert.equal(gatewayCalls,0);assert.equal(finalizeCalls,0);
caller='other';assert.equal((await send(input)).status,403); caller=null;assert.equal((await send(input)).status,401);caller='customer1';
booking.customer_id=null;assert.equal((await send(input)).status,403);booking.customer_id='customer1';
assert.equal((await send({...input,razorpayOrderId:'order_other'})).status,400);
payment.amount=1;assert.equal((await send(input)).status,400);payment.amount=100;
payment.currency='USD';assert.equal((await send(input)).status,400);payment.currency='INR';
payment.order_id='order_other';assert.equal((await send(input)).status,400);payment.order_id='order_example';
payment.status='failed';assert.equal((await send(input)).status,400);
assert.equal((await send({bookingId:'BK1',recover:true})).status,409);
payment.status='authorized';captureStatus='authorized';assert.equal((await send(input)).status,400);
captureStatus='captured';assert.equal((await send(input)).status,200);
payment.status='captured';failFinalize=true;assert.equal((await send(input)).status,500);
failFinalize=false;assert.equal((await send(input)).status,200);
assert.equal((await send({bookingId:'BK1',recover:true})).status,200);
failNetwork=true;assert.equal((await send(input)).status,500);failNetwork=false;
booking.booking_status='ACCEPTED';booking.payment_status='paid_advance';
assert.equal((await send({...input,razorpaySignature:'forged'})).status,400,'paid status must not bypass signature checking');
lookupFails=true;assert.equal((await send(input)).status,503);lookupFails=false;
bookingExists=false;const missing=await send({bookingId:'BK1',recover:true});assert.equal(missing.status,404);assert.equal((await missing.json()).code,'BOOKING_NOT_FOUND');bookingExists=true;
assert.equal((await send({bookingId:'BK1',recover:'true'})).status,400);
console.log('PASS: booking payment handler — malformed/auth/ownership/signature/order/amount/currency/failure/capture/recovery/database-retry/network checks (mocked Razorpay and Supabase).');
