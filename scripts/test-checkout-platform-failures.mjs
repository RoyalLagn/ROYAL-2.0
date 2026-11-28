import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const web=compile(await readFile(new URL('../subscriptions/payments/RazorpayCheckout.web.ts',import.meta.url),'utf8'));
const native=compile(await readFile(new URL('../subscriptions/payments/RazorpayCheckout.native.ts',import.meta.url),'utf8'));
const input={orderId:'order_fixture',keyId:'rzp_fixture',amount:50000,currency:'INR',planName:'Connection fee'};
let script=null,appended=0,removed=0,timerId=0;const timers=new Map(),instances=[],window={};
class SDK {constructor(options){this.options=options;instances.push(this);}on(){}open(){}}
function makeScript(){const listeners={};return {dataset:{},addEventListener(type,fn){listeners[type]=fn;},removeEventListener(type){delete listeners[type];},fire(type){listeners[type]?.();},remove(){removed++;if(script===this)script=null;}};}
const module={exports:{}};
vm.runInNewContext(web,{module,exports:module.exports,window,document:{querySelector:()=>script,createElement:makeScript,head:{appendChild(s){script=s;appended++;}}},setTimeout(fn){timers.set(++timerId,fn);return timerId;},clearTimeout(id){timers.delete(id);}});
const checkout=module.exports.openRazorpayCheckout;
let pending=checkout(input);assert.equal(appended,1);script.fire('error');await assert.rejects(pending,/could not load/);assert.equal(timers.size,0);assert.equal(script,null);
pending=checkout(input);assert.equal(appended,2);[...timers.values()][0]();await assert.rejects(pending,/timed out/);assert.equal(script,null);assert.equal(timers.size,0);
const first=checkout(input),second=checkout(input);assert.equal(appended,3,'concurrent loads injected multiple scripts');window.Razorpay=SDK;script.fire('load');await new Promise(resolve=>setImmediate(resolve));
assert.equal(instances.length,2);
for(const instance of instances)instance.options.handler({razorpay_payment_id:'pay_fixture',razorpay_order_id:'order_fixture'});
assert.equal((await first).razorpay_order_id,input.orderId);assert.equal((await second).razorpay_order_id,input.orderId);assert.equal(timers.size,0);
console.log('PASS: browser SDK load error, timeout, successful retry, shared load, and timer/listener cleanup (isolated DOM/SDK adapters).');
function nativeModule(requireImpl){const m={exports:{}};vm.runInNewContext(native,{module:m,exports:m.exports,require:requireImpl});return m.exports;}
let loads=0;const missing=nativeModule(()=>{loads++;throw new Error('Native module unavailable');});assert.equal(loads,0,'native SDK imported eagerly');await assert.rejects(missing.openRazorpayCheckout(input),/development or production build/);assert.equal(loads,1);
let options;const supported=nativeModule(()=>({default:{async open(o){options=o;return{razorpay_order_id:o.order_id,razorpay_payment_id:'pay_fixture'};}}}));assert.equal((await supported.openRazorpayCheckout(input)).razorpay_order_id,input.orderId);assert.equal(options.amount,50000);
const cancelled=nativeModule(()=>({default:{async open(){throw new Error('Payment cancelled');}}}));await assert.rejects(cancelled.openRazorpayCheckout(input),/cancelled/);
console.log('PASS: native wrapper lazy import, unsupported-runtime failure, SDK options and cancellation propagation (mocked native module; not device execution).');
