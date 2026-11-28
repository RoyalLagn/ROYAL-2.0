import React from 'react';
import {Linking} from 'react-native';
import {WebView} from 'react-native-webview';
export type BookingMapProps={html:string;onMessage:(data:unknown)=>void};
export default function BookingMap({html,onMessage}:BookingMapProps){
  return <WebView
    source={{html,baseUrl:'https://royallagn.com/'}}
    originWhitelist={['about:blank','https://royallagn.com']}
    javaScriptEnabled
    allowFileAccess={false}
    mixedContentMode="never"
    userAgent="RoyalLagn/1.0 BookingLocationPicker https://royallagn.com"
    style={{flex:1,minHeight:160}}
    onMessage={event=>{
      try {onMessage(JSON.parse(event.nativeEvent.data));}
      catch {/* Invalid messages never become booking locations. */}
    }}
    onError={()=>onMessage({type:'map-error'})}
    onShouldStartLoadWithRequest={request=>{
      if(['about:blank','https://royallagn.com/','https://royallagn.com'].includes(request.url))return true;
      if(request.url.startsWith('https://www.openstreetmap.org/'))void Linking.openURL(request.url);
      return false;
    }}
  />;
}
