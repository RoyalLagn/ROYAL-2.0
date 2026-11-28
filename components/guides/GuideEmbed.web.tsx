import React from 'react';
export default function GuideEmbed({url}:{url:string}){return React.createElement('iframe',{src:url,title:'RoyalLagn video guide',allow:'fullscreen; picture-in-picture',allowFullScreen:true,referrerPolicy:'strict-origin-when-cross-origin',style:{width:'100%',height:'100%',border:0}});}
