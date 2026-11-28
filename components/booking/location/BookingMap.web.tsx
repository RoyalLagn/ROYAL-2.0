import React,{useLayoutEffect,useRef} from 'react';
import {View} from 'react-native';
export type BookingMapProps={html:string;onMessage:(data:unknown)=>void};
export default function BookingMap({html,onMessage}:BookingMapProps){
  const frame=useRef<HTMLIFrameElement>(null);
  useLayoutEffect(()=>{const listener=(event:MessageEvent)=>{if(event.source===frame.current?.contentWindow)onMessage(event.data);};window.addEventListener('message',listener);return()=>window.removeEventListener('message',listener);},[onMessage]);
  return <View style={{flex:1,minHeight:160}}>{React.createElement('iframe',{ref:frame,title:'Choose service location',srcDoc:html,onLoad:()=>{const ready=!!frame.current?.contentDocument?.querySelector('.leaflet-container');if(!ready)onMessage({type:'map-error'});},sandbox:'allow-scripts allow-same-origin allow-popups',referrerPolicy:'strict-origin-when-cross-origin',style:{width:'100%',height:'100%',minHeight:160,border:0,flex:1}})}</View>;
}
