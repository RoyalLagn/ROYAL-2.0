import React from 'react';
import {WebView} from 'react-native-webview';
export default function GuideEmbed({url}:{url:string}){return <WebView source={{uri:url}} originWhitelist={['https://www.youtube-nocookie.com','https://player.vimeo.com']} allowsInlineMediaPlayback mediaPlaybackRequiresUserAction allowFileAccess={false} mixedContentMode="never" style={{flex:1}}/>;}
