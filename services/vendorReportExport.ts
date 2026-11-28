import {Platform} from 'react-native';
export async function downloadVendorReport(csv:string,filename:string){
  if(Platform.OS==='web'){
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const anchor=document.createElement('a');anchor.href=url;anchor.download=filename;document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),10_000);return;
  }
  const fs=await import('expo-file-system/legacy');const sharing=await import('expo-sharing');
  if(!await sharing.isAvailableAsync())throw new Error('File sharing is unavailable on this device.');
  if(!fs.cacheDirectory)throw new Error('Temporary file storage is unavailable.');
  const path=fs.cacheDirectory+filename;await fs.writeAsStringAsync(path,csv,{encoding:fs.EncodingType.UTF8});
  try{await sharing.shareAsync(path,{mimeType:'text/csv',UTI:'public.comma-separated-values-text',dialogTitle:'Download booking report'});}finally{await fs.deleteAsync(path,{idempotent:true});}
}
