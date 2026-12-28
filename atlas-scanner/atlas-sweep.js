/* Atlas 5.0 — continuous, coverage-based image sampling.
   These are advisory image observations, not calibrated pose measurements
   or grading evidence accepted without human review. */
(function(root){
const ORDER=['straight','left','top','right','bottom'];
const LABELS={straight:'Center',left:'Left',top:'Top',right:'Right',bottom:'Bottom'};
function area(p){return Math.abs(p.reduce((sum,a,i)=>{const b=p[(i+1)%4];return sum+a[0]*b[1]-a[1]*b[0]},0))/2}
function sector(orientation,baseline){
 if(!orientation||!Number.isFinite(orientation.rollDeg)||Math.abs(orientation.rollDeg)>14)return null;
 const x=orientation.tiltX-(baseline?.tiltX||0),y=orientation.tiltY-(baseline?.tiltY||0);
 if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>.30||Math.abs(y)>.30)return null;
 if(Math.abs(x)<.045&&Math.abs(y)<.045)return 'straight';
 const m=Math.max(Math.abs(x),Math.abs(y)),n=Math.min(Math.abs(x),Math.abs(y));
 // Use broad directional sectors rather than exact degree values.
 if(m<.055||n>m*.86)return null;
 return Math.abs(x)>=Math.abs(y)?(x>0?'left':'right'):(y>0?'top':'bottom');
}
function assess(observation,baseline,covered){
 if(!observation||!observation.p)return {key:null,reason:'finding'};
 const {p,w,h,orientation,quality,content}=observation;
 if(!w||!h||p.length!==4||p.some(q=>!q.every(Number.isFinite)||q[0]<w*.025||q[0]>w*.975||q[1]<h*.025||q[1]>h*.975))return {key:null,reason:'margin'};
 if(area(p)/(w*h)<.10)return {key:null,reason:'close'};
 if(area(p)/(w*h)>.85)return {key:null,reason:'margin'};
 if(!content||content.blankSuspect)return {key:null,reason:'finding'};
 if(!quality||!Number.isFinite(quality.blurVariance)||quality.blurVariance<35)return {key:null,reason:'focus'};
 const key=sector(orientation,baseline);
 if(!key)return {key:null,reason:'pose'};
 if(!Number.isFinite(quality.glareFrac)||quality.glareFrac>(key==='straight'?.10:.24))return {key:null,reason:'glare'};
 if(!covered.has('straight')&&key!=='straight')return {key:null,reason:'center'};
 if(covered.has(key))return {key:null,reason:'covered'};
 return {key,reason:'candidate'};
}
class Observer{
 constructor(){this.clear()}
 clear(){this.key=null;this.since=0;this.last=0;this.frames=0;this.previous=null}
 observe(obs,baseline,covered,now){
  const result=assess(obs,baseline,covered);
  if(!result.key){this.clear();return {...result,ready:false}}
  const move=this.previous?obs.p.reduce((sum,p,i)=>sum+Math.hypot(p[0]-this.previous[i][0],p[1]-this.previous[i][1]),0)/4:Infinity;
  // No requirement to stop at a photo button: accept a brief sequence
  // of sharp, consistent observations in the same sector.
  if(this.key!==result.key||now-this.last>550||move>Math.min(obs.w,obs.h)*.045){
   this.key=result.key;this.since=now;this.frames=1;
  }else this.frames++;
  this.last=now;this.previous=obs.p.map(p=>p.slice());
  return {...result,ready:this.frames>=2&&now-this.since>=180};
 }
}
function nextMissing(covered){return ORDER.find(k=>!covered.has(k))||null}
function progress(covered){return ORDER.filter(k=>covered.has(k)).length/ORDER.length}
// Keep the requested position visible even when tracking is briefly lost.
function direction(key){
 return ({straight:'Center card',left:'Tilt left',top:'Tilt up',right:'Tilt right',bottom:'Tilt down'})[key]||'Side complete';
}
function guidance(key,reason){
 const hints={finding:'Hold steady. Avoid strong reflections.',margin:'Back up to show all four corners.',close:'Move a little closer.',focus:'Hold steady for a sharp image.',glare:'Tilt slightly away from bright glare.',candidate:'Hold briefly — view detected.',saving:'Capturing view…',obstructed:'Keep the whole card above the controls.',saved:'View saved. Continue slowly.'};
 return {title:direction(key),hint:hints[reason]||(key==='straight'?'Keep all four corners visible.':'Tilt slowly; keep all corners visible.')};
}
// Screen-space limits for a card fully visible between the top tools and
// compact bottom dock. Coordinates are local to the overlay.
function clearViewport(w,h,top=0,bottom=h,margin=10){
 return {left:margin,right:w-margin,top:Math.max(margin,top+margin),bottom:Math.min(h-margin,bottom-margin)};
}
function fitsViewport(points,rect,w,h,bounds){
 return !!points&&points.length===4&&w>0&&h>0&&points.every(p=>{
  const x=rect.x+p[0]/w*rect.w,y=rect.y+p[1]/h*rect.h;
  return x>=bounds.left&&x<=bounds.right&&y>=bounds.top&&y<=bounds.bottom;
 });
}
const api={ORDER,LABELS,sector,assess,Observer,nextMissing,progress,direction,guidance,clearViewport,fitsViewport};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(root)root.AtlasSweep=api;
})(typeof self!=='undefined'?self:typeof globalThis!=='undefined'?globalThis:null);
