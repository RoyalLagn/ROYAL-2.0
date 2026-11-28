import {VendorExpenseService} from "@/services/vendorExpenses";
import {supabase} from '@/services/supabase';
import {VendorBookingService} from '@/services/vendorBookings';
import {normalizeRevenue} from '@/lib/adminRevenue';
import type {VendorExpense} from '@/lib/vendorBookingReport';
export async function loadVendorReportData(vendorId:string){
  const readPayments=async(table:string,source:'subscription'|'featured')=>{
    const rows:VendorExpense[]=[];
    for(let from=0;;from+=500){
      const {data,error}=await supabase.from(table).select('*').eq('vendor_id',vendorId).in('payment_status',['verified','captured','partially_refunded','refunded']).order('created_at').order('id').range(from,from+499);
      if(error)throw error;
      for(const row of data??[]){const receipt=normalizeRevenue(source,row);if(!receipt)continue;rows.push({id:receipt.id,source,amount:receipt.amount,refunded:receipt.refunded_amount,date:receipt.revenue_date,status:receipt.payment_status,reference:receipt.razorpay_payment_id||receipt.id,review:receipt.issues.filter(issue=>!issue.toLowerCase().includes("gateway"))});}
      if((data??[]).length<500)return rows;
    }
  };
  const [bookings,subscriptions,featured,operating]=await Promise.all([VendorBookingService.getVendorBookings(vendorId),readPayments('subscription_payments','subscription'),readPayments('featured_vendor_payments','featured'),VendorExpenseService.list(vendorId)]);
  return {bookings,expenses:[...subscriptions,...featured,...operating.map(row=>({id:row.id,source:'operating',amount:row.amount,refunded:0,date:row.incurred_on+'T00:00:00+05:30',status:'recorded',reference:row.description||row.category,category:row.category}))]};
}
