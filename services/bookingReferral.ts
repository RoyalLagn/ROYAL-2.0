import {useSyncExternalStore} from 'react';
import {supabase} from '@/services/supabase';
// Current link visit only. Never read historical account/device first-touch values.
let activeLinkCode='';
const listeners=new Set<()=>void>();
export function setBookingReferralLink(raw:string){const next=raw.trim().toUpperCase();if(next===activeLinkCode)return;activeLinkCode=next;listeners.forEach(fn=>fn());}
export function useBookingReferralLink(){return useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener);},()=>activeLinkCode,()=> '');}
export async function prepareBookingReferral(code:string,vendorId:string){
  const {data,error}=await supabase.functions.invoke('create-booking-order',{body:{action:'prepare-referral',referralCode:code,vendorId}});
  if(error){let message='Referral link could not be verified. Retry before paying.';try{const response=await error.context?.json();if(response?.error)message=String(response.error);}catch{}throw new Error(message);}
  if(!data?.token||data?.code!==code)throw new Error(data?.error||'Referral link could not be verified. Retry before paying.');
  return {code:String(data.code),token:String(data.token),expiresAt:Number(data.expiresAt)};
}
