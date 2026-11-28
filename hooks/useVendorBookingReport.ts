import {useCallback,useEffect,useRef,useState} from 'react';
import {loadVendorReportData} from '@/services/vendorReports';
import {subscribeAdminTables} from '@/services/adminRealtime';
import type {VendorBooking} from '@/services/vendorBookings';
import type {VendorExpense} from '@/lib/vendorBookingReport';
export function useVendorBookingReport(vendorId?:string){
  const [data,setData]=useState<{bookings:VendorBooking[];expenses:VendorExpense[]}>({bookings:[],expenses:[]});
  const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const sequence=useRef(0);
  const refresh=useCallback(async()=>{
    const current=++sequence.current;if(!vendorId){setLoading(false);return;}
    setLoading(true);
    try{const result=await loadVendorReportData(vendorId);if(current!==sequence.current)return;setData(result);setError(null);}
    catch(cause){if(current===sequence.current)setError(cause&&typeof cause==='object'&&'message' in cause?String(cause.message):'Unable to load booking report. Please retry.');}
    finally{if(current===sequence.current)setLoading(false);}
  },[vendorId]);
  const invalidate=useCallback(()=>{sequence.current++;},[]);
  useEffect(()=>{setData({bookings:[],expenses:[]});void refresh();if(!vendorId)return;
    // RLS restricts event delivery; every refresh additionally filters by vendor_id.
    const unsubscribe=subscribeAdminTables('vendor-booking-report',['vendor_bookings','booking_refund_requests','subscription_payments','featured_vendor_payments','vendor_expenses'],()=>void refresh());
    return()=>{invalidate();unsubscribe();};
  },[invalidate,refresh,vendorId]);
  return {...data,loading,error,refresh};
}
