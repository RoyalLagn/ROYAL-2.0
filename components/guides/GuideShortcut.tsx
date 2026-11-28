import React from 'react';
import {Pressable,Text} from 'react-native';
import {usePathname,useRouter} from 'expo-router';
import {CirclePlay} from 'lucide-react-native';
import {isProtectedAdminRoute} from '@/admin/navigation';
import {isProtectedVendorRoute} from '@/vendor/navigation';
export default function GuideShortcut(){
 const path=usePathname();const router=useRouter();if(isProtectedAdminRoute(path)||path.startsWith('/team')||/login|signup|otp|password|HowToUse|VendorVideoGuide/i.test(path))return null;
 const vendor=isProtectedVendorRoute(path);return <Pressable accessibilityRole="button" accessibilityLabel={vendor?'Open vendor dashboard video guide':'Open public site video guide'} onPress={()=>router.push(vendor?'/VendorVideoGuide':'/HowToUse')} style={{position:'absolute',right:16,bottom:90,zIndex:50,flexDirection:'row',alignItems:'center',gap:6,minHeight:48,padding:12,borderRadius:24,backgroundColor:'#C71654'}}><CirclePlay size={22} color="#FFF"/><Text style={{color:'#FFF',fontWeight:'700'}}>Video Guide</Text></Pressable>;
}
