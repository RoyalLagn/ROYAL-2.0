export type GuideAudience='public'|'vendor';
export function guideVideoSource(raw:string):{kind:'embed'|'file';url:string}|null{
 if(!raw.trim())return null;const url=new URL(raw.trim());if(url.protocol!=='https:'||url.username||url.password)throw new Error('Use a secure HTTPS video URL.');
 const host=url.hostname.toLowerCase();
 if(['youtube.com','www.youtube.com','m.youtube.com','youtu.be','www.youtube-nocookie.com'].includes(host)){
  const id=host==='youtu.be'?url.pathname.slice(1):url.searchParams.get('v')||url.pathname.match(/^\/(?:embed|shorts)\/([\w-]+)/)?.[1];if(!id||!/^[-\w]{11}$/.test(id))throw new Error('Enter a valid YouTube video URL.');return {kind:'embed',url:`https://www.youtube-nocookie.com/embed/${id}`};
 }
 if(['vimeo.com','www.vimeo.com','player.vimeo.com'].includes(host)){const id=url.pathname.match(/\/(?:video\/)?(\d+)(?:\/|$)/)?.[1];if(!id)throw new Error('Enter a valid Vimeo video URL.');return {kind:'embed',url:`https://player.vimeo.com/video/${id}`};}
 if(/\.(mp4|webm|m3u8)$/i.test(url.pathname))return {kind:'file',url:url.toString()};
 throw new Error('Use a YouTube/Vimeo link or a direct MP4, WebM or HLS video URL.');
}
