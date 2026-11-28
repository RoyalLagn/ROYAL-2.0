import type { VendorBooking } from '../services/vendorBookings';
import { isCancelledBooking, isConfirmedBooking, isVendorPendingBooking, isAdminPendingBooking, collectedBookingFee } from './adminBookingMetrics';
import { revenueDateKey } from './adminRevenue';
export type VendorPeriodMode='daily'|'monthly'|'yearly';
export type VendorExpense={id:string;source:string;amount:number;refunded:number;date:string;status:string;reference:string;review?:string[];category?:string};
export const bookingDate=(b:VendorBooking)=>(b.start_date || b.event_date || '').slice(0,10);
export function validVendorPeriod(mode:VendorPeriodMode,key:string){
  if(mode==='yearly')return /^\d{4}$/.test(key)&&Number(key)>=2000&&Number(key)<=2100;
  if(mode==='monthly')return /^\d{4}-(0[1-9]|1[0-2])$/.test(key);
  return /^\d{4}-\d{2}-\d{2}$/.test(key)&&!Number.isNaN(Date.parse(key))&&new Date(`${key}T00:00:00Z`).toISOString().slice(0,10)===key;
}
export function inVendorPeriod(day:string,mode:VendorPeriodMode,key:string){return validVendorPeriod(mode,key)&&day.slice(0,mode==='yearly'?4:mode==='monthly'?7:10)===key;}
const paise=(value:number)=>Math.round(Number(value||0)*100);
export function summarizeVendorBookings(bookings:VendorBooking[]){
  const active=bookings.filter(b=>!isCancelledBooking(b));
  const summarize=(source:string)=>{
    const rows=active.filter(b=>b.source===source);
    const total=rows.reduce((sum,b)=>sum+paise(b.total_amount),0);
    const collected=rows.reduce((sum,b)=>sum+paise(source==='online'?collectedBookingFee(b):b.payment_status==='pending'?0:b.advance_amount),0);
    const pending=rows.reduce((sum,b)=>sum+paise(Math.max(0,b.due_amount ?? b.total_amount-(source==='online'?collectedBookingFee(b):b.advance_amount))),0);
    return {count:rows.length,total:total/100,collected:collected/100,pending:pending/100};
  };
  return {online:summarize('online'),offline:summarize('offline'),totalCount:bookings.length,cancelled:bookings.filter(isCancelledBooking).length,
    confirmed:bookings.filter(b=>isConfirmedBooking(b)&&b.booking_status!=='completed').length,completed:bookings.filter(b=>b.booking_status==='completed').length,
    pending:bookings.filter(b=>isAdminPendingBooking(b)||isVendorPendingBooking(b)).length,
    bookingValue:active.reduce((sum,b)=>sum+paise(b.total_amount),0)/100};
}
export function vendorReportSeries(bookings:VendorBooking[],mode:VendorPeriodMode,key:string){
  if(!validVendorPeriod(mode,key))return [];
  const count=mode==='yearly'?12:mode==='monthly'?new Date(Number(key.slice(0,4)),Number(key.slice(5,7)),0).getDate():1;
  return Array.from({length:count},(_,index)=>{const period=mode==='daily'?key:`${key}-${String(index+1).padStart(2,'0')}`;const rows=bookings.filter(b=>bookingDate(b).startsWith(period)&&!isCancelledBooking(b));return {month:mode==='yearly'?new Intl.DateTimeFormat('en',{month:'short',timeZone:'UTC'}).format(new Date(`${period}-01T00:00:00Z`)):mode==='daily'?key.slice(8,10):String(index+1),value:rows.length};});
}
export function expensesForPeriod(rows:VendorExpense[],mode:VendorPeriodMode,key:string){return rows.filter(row=>inVendorPeriod(revenueDateKey(row.date),mode,key));}
export function vendorReportCsv(bookings:VendorBooking[],expenses:VendorExpense[],mode:VendorPeriodMode,key:string){
  const rows=bookings.filter(b=>inVendorPeriod(bookingDate(b),mode,key));const summary=summarizeVendorBookings(rows);const costs=expensesForPeriod(expenses,mode,key);
  const net=summarizeVendorNet(rows,costs);
  const out:unknown[][]=[['RoyalLagn Vendor Booking Report',mode,key],['Booking basis','Event start date (IST); multi-day bookings counted once'],['Expenses basis','Operating expense incurred date; subscription/featured payment receipt date (IST)'],['Total bookings',summary.totalCount],['Cancelled bookings',summary.cancelled],['Active booking value',summary.bookingValue],['Platform booking fees included in gross',net.platformFees],['Net booking revenue before tax',net.net],['Online bookings',summary.online.count],['Online booking value',summary.online.total],['Collected by platform',summary.online.collected],['Online pending customer balance',summary.online.pending],['Offline bookings',summary.offline.count],['Offline booking value',summary.offline.total],['Offline advance collected',summary.offline.collected],['Offline pending balance',summary.offline.pending],['Total recorded expenses',costs.reduce((sum,r)=>sum+paise(r.amount-r.refunded),0)/100],[],['Booking ID','Source','Event start','Event end','Customer','Booking status','Payment status','Booking value','Platform collected / offline advance','Recorded pending balance','Recorded refund amount','Refund status']];
  rows.forEach(b=>out.push([b.booking_id,b.source,bookingDate(b),b.end_date,b.customer_name,b.booking_status,b.payment_status,b.total_amount,b.source==='online'?collectedBookingFee(b):b.payment_status==='pending'?0:b.advance_amount,b.due_amount,b.refund_amount??'',b.refund_status??'']));
  out.push(['Expense total status',costs.some(r=>r.review?.length)?'Provisional: review incomplete refund/date records':'Based on recorded payments and refunds']);
  out.push([],['Expense reference','Category','Source','Paid date','Gross paid','Recorded refunded','Net recorded expense','Status','Review']);costs.forEach(r=>out.push([r.reference,r.category||r.source,r.source,r.date,r.amount,r.refunded,r.amount-r.refunded,r.status,r.review?.join('; ')||'']));
  out.push([],['Graph bucket','Active bookings']);vendorReportSeries(rows,mode,key).forEach(r=>out.push([r.month,r.value]));
  // Formula injection protection for spreadsheet consumers, without changing numeric fields.
  return '\uFEFF'+out.map(row=>row.map(value=>{const raw=String(value??'');const safe=typeof value==='string'&&/^[\s]*[=+@-]/.test(raw)?`'${raw}`:raw;return `"${safe.replace(/"/g,'""')}"`;}).join(',')).join('\r\n');
}

export function summarizeVendorNet(bookings:VendorBooking[],expenses:VendorExpense[]){
 const active=bookings.filter(b=>!isCancelledBooking(b));
 const gross=active.reduce((sum,b)=>sum+paise(b.total_amount),0);
 const platformFees=active.filter(b=>b.source==='online').reduce((sum,b)=>sum+paise(b.booking_fee_amount??b.advance_amount??0),0);
 const costs=expenses.reduce((sum,row)=>sum+paise(row.amount-row.refunded),0);
 return {gross:gross/100,platformFees:platformFees/100,expenses:costs/100,net:(gross-platformFees-costs)/100};
}
