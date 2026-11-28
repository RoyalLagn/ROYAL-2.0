import React,{useCallback,useEffect,useState} from 'react';
import {ActivityIndicator,Linking,Pressable,ScrollView,Text,View} from 'react-native';
import {useRouter} from 'expo-router';
import {VideoGuideService,type VideoGuide} from '@/services/videoGuides';
import {guideVideoSource,type GuideAudience} from '@/lib/videoGuides';
import {subscribeAdminTables} from '@/services/adminRealtime';
import {useAppTheme} from '@/components/ThemeProvider';
import PortfolioVideoPlayer from '@/components/vendor/PortfolioVideoPlayer';
import GuideEmbed from './GuideEmbed';
export default function VideoGuidePage({audience}:{audience:GuideAudience}){
 const router=useRouter();const [guide,setGuide]=useState<VideoGuide|null>(null);const [error,setError]=useState<string|null>(null);const [loading,setLoading]=useState(true);const {colorScheme}=useAppTheme();const color=colorScheme==='dark'?'#FFF':'#302737';
 const load=useCallback(async()=>{setLoading(true);try{const next=await VideoGuideService.get(audience);if(next.video_url)guideVideoSource(next.video_url);setGuide(next);setError(null);}catch(cause){setError(cause&&typeof cause==='object'&&'message'in cause?String(cause.message):'Unable to load video guide.');}finally{setLoading(false);}},[audience]);
 useEffect(()=>{void load();return subscribeAdminTables('video-guide',['video_guides'],()=>void load());},[load]);
 const source=guide?.video_url&&!error?guideVideoSource(guide.video_url):null;
 return <ScrollView style={{flex:1,backgroundColor:colorScheme==='dark'?'#16131C':'#FCF9FB'}} contentContainerStyle={{padding:20,gap:18,width:'100%',maxWidth:1100,alignSelf:'center',paddingBottom:100}}><Pressable accessibilityRole="button" onPress={()=>router.back()}><Text style={{color,paddingVertical:12}}>← Back</Text></Pressable><Text style={{color,fontSize:24,fontWeight:'700'}}>{audience==='vendor'?'Vendor Dashboard Video Guide':'Public Site Video Guide'}</Text><Text style={{color}}>{audience==='vendor'?'Learn how to manage your vendor dashboard.':'Learn how to browse vendors and book services on RoyalLagn.'}</Text>{loading?<ActivityIndicator color="#C71654"/>:error?<View><Text style={{color:'#B42318'}}>{error}</Text><Pressable accessibilityRole="button" onPress={()=>void load()}><Text style={{color,padding:12}}>Retry guide</Text></Pressable></View>:!source?<Text style={{color}}>The {audience==='vendor'?'vendor dashboard':'public site'} guide video has not been published yet.</Text>:<><Text style={{color,fontWeight:'700',fontSize:18}}>{guide?.title}</Text><View style={{width:'100%',aspectRatio:16/9,backgroundColor:'#000',borderRadius:14,overflow:'hidden'}}>{source.kind==='file'?<PortfolioVideoPlayer uri={source.url}/>:<GuideEmbed url={source.url}/>}</View><Pressable accessibilityRole="button" onPress={()=>void Linking.openURL(guide!.video_url!)}><Text style={{color:'#C71654',padding:12}}>Open video separately</Text></Pressable></>}</ScrollView>;
}
