import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
async function load(path, dependencies={}) {
 const exports={};const code=ts.transpileModule(await readFile(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>dependencies[name]??{},console});return exports;
}
const revenue=await load('lib/adminRevenue.ts');
const periods=await load('lib/adminDashboardPeriod.ts',{'./adminRevenue':revenue});
for(const [mode,day,start,end] of [
 ['daily','2026-11-28','2026-11-27T18:30:00.000Z','2026-11-28T18:30:00.000Z'],
 ['monthly','2026-12-31','2026-11-30T18:30:00.000Z','2026-12-31T18:30:00.000Z'],
 ['yearly','2026-06-02','2025-12-31T18:30:00.000Z','2026-12-31T18:30:00.000Z'],
 ['monthly','2028-02-29','2028-01-31T18:30:00.000Z','2028-02-29T18:30:00.000Z']]){
 const period=periods.dashboardPeriod(mode,day);assert.equal(period.start.toISOString(),start);assert.equal(period.endExclusive.toISOString(),end);assert.equal(periods.inDashboardPeriod(start,period),true);assert.equal(periods.inDashboardPeriod(end,period),false);assert.equal(periods.inDashboardPeriod(null,period),false);
}
assert.throws(()=>periods.dashboardPeriod('daily','2026-02-30'));
const transactions=await load('services/vendorTransactions.ts');
const base={type:'offline_booking',direction:'inflow',status:'completed',totalBookingAmount:10000,amount:0};
let summary=transactions.VendorTransactionsService.getFinancialSummary([base]);assert.equal(summary.offlineAdvance,0);assert.equal(summary.offlineBookingAmount,10000);
summary=transactions.VendorTransactionsService.getFinancialSummary([{...base,amount:1700,advanceAmount:1700,dueAmount:8300}]);assert.equal(summary.offlineAdvance,1700);assert.equal(summary.offlineBookingAmount,8300);
summary=transactions.VendorTransactionsService.getFinancialSummary([{...base,type:'royallagn_advance',amount:500,advanceAmount:500,dueAmount:9500}]);assert.equal(summary.onlineAdvance,500);assert.equal(summary.onlineBookingAmount,9500);assert.equal(summary.totalInflow,0,'platform fee must not become vendor cash income');
console.log('PASS: IST daily/monthly/yearly boundaries, leap year, exclusive ends and recorded amounts without percentage fallback.');
