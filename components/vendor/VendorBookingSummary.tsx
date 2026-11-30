import React,{useState} from 'react';
import {Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {Plus,Download} from 'lucide-react-native';
import {useAppTheme} from '@/components/ThemeProvider';
import type {VendorPeriodMode} from '@/lib/vendorBookingReport';
import {summarizeVendorBookings} from '@/lib/vendorBookingReport';
import type {VendorBooking} from '@/services/vendorBookings';
export const vendorMoney=(value:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(value);
export const vendorPeriodDisplay=(mode:VendorPeriodMode,value:string)=>{
  if(mode!=='monthly') return value;
  const match=/^(\d{4})-(\d{2})$/.exec(value);
  if(!match) return value;
  const year=Number(match[1]);
  const month=Number(match[2]);
  if(month<1||month>12) return value;
  return new Date(Date.UTC(year,month-1,1)).toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
};
export function VendorPeriodSelector({mode,value,onMode,onValue,daily=false,compact=false}:{mode:VendorPeriodMode;value:string;onMode:(mode:VendorPeriodMode)=>void;onValue:(key:string)=>void;daily?:boolean;compact?:boolean}){
  const {colorScheme}=useAppTheme();const dark=colorScheme==='dark';const [editing,setEditing]=useState(false);
  const shownValue=mode==='monthly'&&!editing?vendorPeriodDisplay(mode,value):value;
  return <View style={[styles.controls,compact&&styles.controlsCompact,dark&&styles.dark]}>
    <View style={styles.row}>{(daily?['daily','monthly','yearly']:['monthly','yearly']).map(key=><Pressable key={key} accessibilityRole="tab" aria-selected={key===mode} onPress={()=>{setEditing(false);onMode(key as VendorPeriodMode);}} style={[styles.tab,key===mode&&styles.selected]}><Text style={[styles.text,dark&&styles.white,key===mode&&styles.white]}>{key[0].toUpperCase()+key.slice(1)}</Text></Pressable>)}</View>
    <View><Text style={[styles.caption,dark&&styles.white]}>{mode==='monthly'?'Month':mode==='yearly'?'Year (YYYY)':'Date (YYYY-MM-DD)'}</Text><TextInput accessibilityLabel="Report period" accessibilityHint={mode==='monthly'?'Shows the month name. Enter a month as YYYY-MM to change it.':undefined} value={shownValue} onFocus={()=>setEditing(true)} onBlur={()=>setEditing(false)} onChangeText={onValue} placeholder={mode==='monthly'?'November 2026':mode==='yearly'?'2026':'2026-11-28'} style={[styles.input,dark&&styles.white]} /></View>
    {!compact?<Text style={[styles.caption,dark&&styles.white]}>Bookings are grouped by event start date (IST), counted once across multiple days.</Text>:null}
  </View>;
}
export function VendorBookingSummary({bookings,onAdd,onReport}:{bookings:VendorBooking[];onAdd?:()=>void;onReport?:()=>void}){
  const summary=summarizeVendorBookings(bookings);const {colorScheme}=useAppTheme();const dark=colorScheme==='dark';
  return <View style={{gap:14}}><View style={styles.cards}>{(['online','offline'] as const).map(source=>{const data=summary[source];return <View key={source} style={[styles.card,dark&&styles.dark]}><Text style={[styles.title,dark&&styles.white]}>{source==='online'?'Bookings From App':'Bookings From Offline'}</Text><Text style={[styles.count,dark&&styles.white]}>{data.count}</Text><Text style={[styles.caption,dark&&styles.white]}>Active bookings · cancellations excluded</Text>{[['Total booking value',data.total],[source==='online'?'Collected by Platform':'Advance collected',data.collected],['Pending customer balance',data.pending]].map(([label,value])=><View key={label} style={styles.line}><Text style={[styles.text,dark&&styles.white,{flex:1}]}>{label}</Text><Text style={[styles.value,dark&&styles.white]}>{vendorMoney(Number(value))}</Text></View>)}</View>;})}</View><View style={styles.row}>{onAdd?<Pressable accessibilityRole="button" onPress={onAdd} style={styles.button}><Plus size={18} color="#FFF"/><Text style={styles.white}>Add Offline Booking</Text></Pressable>:null}{onReport?<Pressable accessibilityRole="button" onPress={onReport} style={styles.button}><Download size={18} color="#FFF"/><Text style={styles.white}>Download Report</Text></Pressable>:null}</View><Text style={[styles.caption,dark&&styles.white]}>Booking value is contracted service value, not received profit. Pending balance uses recorded booking dues; unrecorded direct payments are not assumed.</Text></View>;
}
const styles=StyleSheet.create({controls:{padding:16,borderRadius:16,backgroundColor:'#FFFFFF',borderWidth:1,borderColor:'#E8E3E6',gap:10},controlsCompact:{padding:10,gap:8},row:{flexDirection:'row',flexWrap:'wrap',gap:8,alignItems:'center'},tab:{paddingHorizontal:14,paddingVertical:10,minHeight:44,borderRadius:12,backgroundColor:'#F3EEF1'},selected:{backgroundColor:'#C71654'},input:{paddingHorizontal:12,paddingVertical:9,borderWidth:1,borderColor:'#B8AFB5',borderRadius:10,minHeight:44,maxWidth:240,color:'#25202B'},cards:{flexDirection:'row',flexWrap:'wrap',gap:14},card:{flexGrow:1,flexBasis:300,minWidth:0,padding:20,borderWidth:1,borderColor:'#E8E3E6',borderRadius:18,backgroundColor:'#FFFFFF',gap:10},dark:{backgroundColor:'#201D26',borderColor:'#554959'},white:{color:'#FFFFFF'},text:{fontSize:14,color:'#3D3341',lineHeight:21},title:{fontSize:18,fontWeight:'700',color:'#25202B'},count:{fontSize:30,fontWeight:'700',color:'#25202B'},caption:{fontSize:12,lineHeight:18,color:'#625768'},value:{fontSize:14,fontWeight:'700',color:'#25202B'},line:{flexDirection:'row',flexWrap:'wrap',gap:8,justifyContent:'space-between',paddingVertical:6},button:{flexDirection:'row',alignItems:'center',gap:8,padding:14,borderRadius:12,backgroundColor:'#C71654',minHeight:44}});
