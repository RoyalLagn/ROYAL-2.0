import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
let options,failed;
const module={exports:{}};
const source=await readFile(new URL('../subscriptions/payments/RazorpayCheckout.web.ts',import.meta.url),'utf8');
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
 module,exports:module.exports,window:{Razorpay:class {constructor(value){options=value;}open(){}on(event,handler){assert.equal(event,'payment.failed');failed=handler;}}},
});
const input={orderId:'order_fixture',keyId:'rzp_fixture',amount:50000,currency:'INR',planName:'Booking fee'};
let settled=false;
const promise=module.exports.openRazorpayCheckout(input).then(result=>{settled=true;return result;});
await Promise.resolve();await Promise.resolve();
failed({error:{description:'Bank declined'}});await Promise.resolve();assert.equal(settled,false,'failed attempt must allow retry inside the same Checkout');
options.handler({razorpay_payment_id:'pay_fixture',razorpay_order_id:'order_fixture',razorpay_signature:'fixture'});
assert.equal((await promise).razorpay_payment_id,'pay_fixture');assert.equal(options.order_id,input.orderId);
options.modal.ondismiss(); // Dismissal after success must not reject.
const dismiss=module.exports.openRazorpayCheckout(input);await Promise.resolve();await Promise.resolve();
failed({error:{description:'Bank declined'}});options.modal.ondismiss();await assert.rejects(dismiss,/Bank declined/);
const cancel=module.exports.openRazorpayCheckout(input);await Promise.resolve();await Promise.resolve();options.modal.ondismiss();await assert.rejects(cancel,/Payment cancelled/);
console.log('PASS: Checkout failed-attempt retry can succeed on the same order; failed-dismiss/cancel settle once (mocked Razorpay browser SDK).');
