import React from 'react';
import {Text,View} from 'react-native';
import {useAppTheme} from '@/components/ThemeProvider';
import {summarizeVendorNet,type VendorExpense} from '@/lib/vendorBookingReport';
import type {VendorBooking} from '@/services/vendorBookings';
import {vendorMoney} from './VendorBookingSummary';
export function VendorNetSummary({bookings,expenses}:{bookings:VendorBooking[];expenses:VendorExpense[]}){
 const value=summarizeVendorNet(bookings,expenses);const {colorScheme}=useAppTheme();const dark=colorScheme==='dark';const color=dark?'#FFF':'#302737';
 return <View style={{padding:18,borderRadius:16,borderWidth:1,borderColor:dark?'#554959':'#E8E3E6',backgroundColor:dark?'#201D26':'#FFF',gap:12}}><Text style={{color,fontSize:18,fontWeight:'700'}}>Revenue & expenses</Text>{[['Gross booking revenue',value.gross],['Less platform booking fees (included in gross)',value.platformFees],['Recorded business & platform expenses',value.expenses],['Net booking revenue · before tax',value.net]].map(([label,amount])=><View key={label} style={{flexDirection:'row',flexWrap:'wrap',gap:8,justifyContent:'space-between'}}><Text style={{color,flex:1}}>{label}</Text><Text style={{color,fontWeight:'700'}}>{vendorMoney(Number(amount))}</Text></View>)}<Text style={{color,fontSize:12,lineHeight:18}}>Net = gross booking value − platform booking fees − recorded expenses. Booking value includes pending customer balances; this is not cash received. Do not re-enter subscription/featured payments already listed automatically.{expenses.some(row=>row.review?.length)?' Some payment/refund records need review; this net is provisional.':''}</Text></View>;
}
