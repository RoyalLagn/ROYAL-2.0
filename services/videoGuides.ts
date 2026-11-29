import {supabase} from '@/services/supabase';
import {guideVideoSource,type GuideAudience} from '@/lib/videoGuides';
export type VideoGuide={audience:GuideAudience;title:string;video_url:string|null;updated_at:string};
export const VideoGuideService={
 async get(audience:GuideAudience){const {data,error}=await supabase.from('video_guides').select('audience,title,video_url,updated_at').eq('audience',audience).single();if(error)throw error;if(!data)throw new Error("Video guide configuration is unavailable. Please retry.");return data as VideoGuide;},
 async save(audience:GuideAudience,title:string,url:string){if(!title.trim()||title.trim().length>120)throw new Error('Enter a guide title (up to 120 characters).');guideVideoSource(url);const {data,error}=await supabase.from('video_guides').update({title:title.trim(),video_url:url.trim()||null,updated_at:new Date().toISOString()}).eq('audience',audience).select('audience,title,video_url,updated_at').single();if(error)throw error;if(!data)throw new Error('Guide update was not confirmed.');return data as VideoGuide;}
};
