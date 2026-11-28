import {hmacHex,constantTimeEqual,requireEnv} from './subscriptions.ts';
type Claims={v:1;code:string;customerId:string;vendorId:string;expiresAt:number};
export async function issueBookingReferralToken(code:string,customerId:string,vendorId:string){
  const claims:Claims={v:1,code,customerId,vendorId,expiresAt:Date.now()+30*60_000};
  const payload=btoa(JSON.stringify(claims)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const signature=await hmacHex(requireEnv('SUPABASE_SERVICE_ROLE_KEY'),`booking-referral-v1:${payload}`);
  return {token:`${payload}.${signature}`,code,expiresAt:claims.expiresAt};
}
export async function verifyBookingReferralToken(token:string,customerId:string,vendorId:string){
  if(token.length>2048)throw new Error('Invalid referral link token');
  const [payload,signature,...extra]=token.split('.');
  if(!payload||!signature||extra.length||!/^[A-Za-z0-9_-]+$/.test(payload)||!/^[a-f0-9]{64}$/.test(signature))throw new Error('Invalid referral link token');
  const expected=await hmacHex(requireEnv('SUPABASE_SERVICE_ROLE_KEY'),`booking-referral-v1:${payload}`);
  if(!constantTimeEqual(expected,signature))throw new Error('Invalid referral link signature');
  const claims=JSON.parse(atob(payload.replace(/-/g,'+').replace(/_/g,'/'))) as Claims;
  if(claims.v!==1||claims.customerId!==customerId||claims.vendorId!==vendorId||!Number.isFinite(claims.expiresAt)||claims.expiresAt<=Date.now()||claims.expiresAt>Date.now()+31*60_000||!/^[A-Z0-9_-]{3,64}$/.test(claims.code))throw new Error('Referral link expired or belongs to a different booking. Refresh it before paying.');
  return claims.code;
}
export async function findBookingReferrer(admin:any,code:string,customerId:string){
  const {data:ref,error}=await admin.from('referral_profiles').select('customer_id').eq('referral_code',code).maybeSingle();if(error)throw error;
  let owner=ref?.customer_id;
  if(!owner){const {data:profile,error:profileError}=await admin.from('profiles').select('id').eq('referral_code',code).maybeSingle();if(profileError)throw profileError;owner=profile?.id;}
  if(!owner||owner===customerId)throw new Error('Referral link is invalid or refers to your own account. Open the vendor directly to book without a referral.');
  return owner;
}
