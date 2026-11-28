import {VendorNetSummary} from "@/components/vendor/VendorNetSummary";
import React,{useMemo,useState} from 'react';
import {ActivityIndicator,Pressable,ScrollView,Text,View} from 'react-native';
import {useVendorWorkspace} from '@/hooks/useVendorWorkspace';
import {useVendorBookingReport} from '@/hooks/useVendorBookingReport';
import {useAppTheme} from '@/components/ThemeProvider';
import {VendorBookingSummary,VendorPeriodSelector,vendorMoney} from '@/components/vendor/VendorBookingSummary';
import VendorCrmBookingsChart from '@/components/vendor/crm/VendorCrmBookingsChart';
import {bookingDate,inVendorPeriod,validVendorPeriod,summarizeVendorBookings,vendorReportSeries,expensesForPeriod,vendorReportCsv,type VendorPeriodMode} from '@/lib/vendorBookingReport';
import {revenueDateKey} from '@/lib/adminRevenue';
import {downloadVendorReport} from '@/services/vendorReportExport';
export default function VendorReports(){
  const workspace=useVendorWorkspace();const report=useVendorBookingReport(workspace.data.vendor?.id);const {colorScheme}=useAppTheme();const dark=colorScheme==='dark';
  const today=revenueDateKey(new Date().toISOString());const [mode,setMode]=useState<VendorPeriodMode>('monthly');const [period,setPeriod]=useState(today.slice(0,7));
  const [exporting,setExporting]=useState(false);const [exportError,setExportError]=useState<string|null>(null);
  const valid=validVendorPeriod(mode,period);const bookings=useMemo(()=>report.bookings.filter(b=>inVendorPeriod(bookingDate(b),mode,period)),[report.bookings,mode,period]);const summary=summarizeVendorBookings(bookings);const expenses=expensesForPeriod(report.expenses,mode,period);
  const switchMode=(next:VendorPeriodMode)=>{setMode(next);setPeriod(next==='daily'?(period.length===10?period:`${period.length===4?period+'-01':period}-01`):period.slice(0,next==='yearly'?4:7).padEnd(next==='yearly'?4:7,'0'));if(next==='monthly'&&period.length===4)setPeriod(`${period}-01`);};
  const download=async()=>{if(exporting||!valid)return;setExporting(true);setExportError(null);try{await downloadVendorReport(vendorReportCsv(report.bookings,report.expenses,mode,period),`royallagn-vendor-${mode}-${period}.csv`);}catch(cause){setExportError(cause instanceof Error?cause.message:'Unable to export report.');}finally{setExporting(false);}};
  const text={color:dark?'#FFFFFF':'#302737'};
  return <ScrollView style={{flex:1,backgroundColor:dark?'#16131C':'#FCF9FB'}} contentContainerStyle={{padding:20,gap:18,width:'100%',maxWidth:1500,alignSelf:'center',paddingBottom:40}}>
    <Text style={[text,{fontSize:24,fontWeight:'700'}]}>Download Report</Text>
    <Text style={[text,{lineHeight:21}]}>Online and offline bookings, collections, cancellations and recorded platform expenses. CSV opens in Excel; chart data is included.</Text>
    <VendorPeriodSelector daily mode={mode} value={period} onMode={switchMode} onValue={setPeriod}/>
    {!valid?<Text style={text}>Enter a valid {mode} period.</Text>:workspace.error||report.error?<View><Text style={text}>{workspace.error||report.error}</Text><Pressable accessibilityRole="button" onPress={()=>{void workspace.refresh();void report.refresh();}}><Text style={[text,{padding:12}]}>Retry report</Text></Pressable></View>:report.loading||workspace.loading?<ActivityIndicator accessibilityLabel="Loading report" color="#C71654"/>:<>
      <VendorBookingSummary bookings={bookings}/><VendorNetSummary bookings={bookings} expenses={expenses}/>
      <Text style={text}>All bookings: {summary.totalCount} · Confirmed: {summary.confirmed} · Completed: {summary.completed} · Pending: {summary.pending} · Cancelled: {summary.cancelled}</Text>
      <VendorCrmBookingsChart data={vendorReportSeries(bookings,mode,period)} periodLabel={period}/>
      <View style={{gap:12,padding:16,borderWidth:1,borderColor:dark?'#554959':'#E8E3E6',borderRadius:16}}><Text style={[text,{fontWeight:'700',fontSize:18}]}>Recorded expenses{expenses.some(row=>row.review?.length) ? " · Provisional" : ""}</Text><Text style={text}>{vendorMoney(expenses.reduce((sum,r)=>sum+Math.round((r.amount-r.refunded)*100),0)/100)}</Text><Text style={[text,{lineHeight:21}]}>Operating costs plus subscription and featured-listing payments, less recorded refunds (IST). Operating entries use their expense date. Subscription/featured payments are included automatically; do not enter them twice.</Text>{expenses.length===0?<Text style={text}>No recorded platform expenses for this period.</Text>:expenses.map(row=><View key={row.id}><Text style={text}>{row.category||row.source} · {revenueDateKey(row.date)} · {vendorMoney(row.amount-row.refunded)}</Text>{row.review?.length?<Text style={text}>{row.review.join('; ')}</Text>:null}</View>)}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="Download vendor CSV report" disabled={exporting} onPress={()=>void download()} style={{padding:16,borderRadius:12,backgroundColor:'#C71654',alignSelf:'flex-start',minHeight:44}}><Text style={{color:'#FFFFFF',fontWeight:'700'}}>{exporting?'Preparing report…':'Download CSV Report'}</Text></Pressable>
      {exportError?<Text style={text}>{exportError}</Text>:null}
      <Text style={[text,{fontWeight:'700',fontSize:18}]}>Booking tally</Text>
      {bookings.length===0?<Text style={text}>No bookings for this event period.</Text>:bookings.map(b=><View key={b.id} style={{borderBottomWidth:1,borderColor:dark?'#554959':'#E8E3E6',paddingVertical:12,gap:6}}><Text style={[text,{fontWeight:'700'}]}>{b.customer_name} · {b.source}</Text><Text style={text}>{bookingDate(b)} · {b.booking_status} · {vendorMoney(b.total_amount)}</Text></View>)}
    </>}
  </ScrollView>;
}
