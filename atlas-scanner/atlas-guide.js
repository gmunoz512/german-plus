/* Atlas 4.9 — experimental outer-edge acquisition and local tracking. Never used alone by the auto-capture
 * gate. It proposes lines across a broad search region, uses spatially
 * distinct alternatives and checks the whole four-sided contour.
 * All drafts require explicit user confirmation on the frozen photograph.
 */
(function(root){
function guidedCornerProposal(rgba,w,h) {
 if(!rgba||w<40||h<40||rgba.length!==4*w*h)return null;
 const cx=w/2,cy=h/2,aspect=63/88;
 const gh=Math.min(h*.76,w*.86/aspect),gw=gh*aspect;
 const gx=new Float32Array(w*h),gy=new Float32Array(w*h);
 for(let y=3;y<h-3;y++)for(let x=3;x<w-3;x++){
  let i=(y*w+x)*4,hc=0,vc=0;
  for(let c=0;c<3;c++){
   let l=0,r=0,u=0,d=0;for(let k=1;k<=3;k++){l+=rgba[i-k*4+c];r+=rgba[i+k*4+c];u+=rgba[i-k*w*4+c];d+=rgba[i+k*w*4+c]}
   hc=Math.max(hc,Math.abs(l-r)/3);vc=Math.max(vc,Math.abs(u-d)/3);
  }
  gx[y*w+x]=Math.min(hc,55);gy[y*w+x]=Math.min(vc,55);
 }
 const contrast=(x,y,vert)=>{x=Math.round(x);y=Math.round(y);if(x<3||y<3||x>=w-3||y>=h-3)return 0;return (vert?gx:gy)[y*w+x]};
 function scan(vert,side){
  let center=vert?cx:cy,along=vert?cy:cx,dim=vert?w:h,span=(vert?gh:gw)*.34;
  let result=[];
  // Search out to the actual frame boundary, not just near the nominal guide.
  for(let off=dim*.16;off<=dim*.48;off+=2){
   let intercept=center+side*off;
   for(let slope=-.23;slope<=.23;slope+=.025){
    let arr=[],strong=0,sum=0;
    for(let v=-span;v<=span;v+=4){
     let coord=intercept+slope*v;
     let val=vert?contrast(coord,along+v,true):contrast(along+v,coord,false);
     arr.push(val);strong+=val>=10;sum+=val;
    }
    arr.sort((a,b)=>a-b);
    result.push({intercept,slope,score:sum/arr.length*.55+arr[Math.floor(arr.length*.25)]*.45+strong/arr.length*7});
   }
  }
  result.sort((a,b)=>b.score-a.score);
  // Nonmaximum suppression so alternatives are distinct lines, not six
  // nearly identical samples describing one printed stroke.
  let kept=[], bandUsed=new Set();
  const bandSize=Math.max(13,dim*.055);
  for(const p of result){
   if(kept.some(q=>Math.abs(q.intercept-p.intercept)<7&&Math.abs(q.slope-p.slope)<.06)) continue;
   kept.push(p);if(kept.length===7)break;
  }
  for(const p of result){
   const band=Math.floor(p.intercept/bandSize);
   if(bandUsed.has(band))continue;
   bandUsed.add(band);
   if(!kept.some(q=>Math.abs(q.intercept-p.intercept)<7&&Math.abs(q.slope-p.slope)<.06))kept.push(p);
  }
  return kept
 }
 let sides=[scan(false,-1),scan(true,1),scan(false,1),scan(true,-1)];
 function intersection(H,V){let x=(V.intercept+V.slope*(H.intercept-cy-H.slope*cx))/(1-V.slope*H.slope);return [x,H.intercept+H.slope*(x-cx)]}
 function segments(p){
  let res=[];
  for(let i=0;i<4;i++){
   let a=p[i],b=p[(i+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy),n=Math.max(8,Math.round(len/5)),vals=[],strong=0,sum=0,vert=i%2===1;
   for(let k=1;k<n;k++){
    let t=.05+.9*k/n,x=a[0]+dx*t,y=a[1]+dy*t;
    // Allow a narrow tolerance for anti-aliased edge, not printed band.
    let value=contrast(x,y,vert);vals.push(value);sum+=value;strong+=value>=10;
   }
   vals.sort((a,b)=>a-b);
   const coverage=strong/vals.length;
   res.push({score:sum/vals.length*.56+vals[Math.floor(vals.length*.2)]*.44+coverage*8,coverage})
  }
  return res
 }
 let preliminary=[];
 for(let T of sides[0])for(let R of sides[1])for(let B of sides[2])for(let L of sides[3]){
  let p=[intersection(T,L),intersection(T,R),intersection(B,R),intersection(B,L)];
  if(p.some(q=>q[0]<2||q[0]>w-3||q[1]<2||q[1]>h-3)) continue;
  let dw=(R.intercept-L.intercept),dh=(B.intercept-T.intercept),a=dw/dh;
  if(a<.52||a>.93)continue;
  const lens=p.map((a,i)=>Math.hypot(a[0]-p[(i+1)%4][0],a[1]-p[(i+1)%4][1]));
  if(Math.min(lens[0],lens[2])/Math.max(lens[0],lens[2])<.75||Math.min(lens[1],lens[3])/Math.max(lens[1],lens[3])<.75)continue;
  let area=dw*dh/(w*h);
  if(area<.20||area>.90)continue;
  // Prioritise actual trading-card aspect and larger supported outlines;
  // prints are nested inside actual edges.
  let rank=T.score+R.score+B.score+L.score-95*Math.abs(Math.log(a/aspect))-15*(Math.abs(T.slope-B.slope)+Math.abs(L.slope-R.slope))+area*45;
  preliminary.push({p,rank,area,a});
 }
 preliminary.sort((a,b)=>b.rank-a.rank);
 let best=null;
 for(let cand of preliminary.slice(0,200)){
  let edges=segments(cand.p),min=Math.min(...edges.map(e=>e.coverage)),avg=edges.reduce((a,e)=>a+e.coverage,0)/4;
  let score=cand.rank*.35+edges.reduce((a,e)=>a+e.score,0)-80*Math.abs(Math.log(cand.a/aspect))+cand.area*90;
  if(min<.50||avg<.66)continue;
  if(!best||score>best.score)best={...cand,score,edges}
 }
 return best
}
// Local independent edge fit: sample the pixels on every side of a
// proposed quadrilateral. Fit offsets to a line using robust consensus,
// not a smoothed old polygon. This is advisory, never an auto gate.
function quadArea(p){return Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%4];return s+a[0]*b[1]-a[1]*b[0]},0)/2)}
function validQuad(p,w,h,minArea=.045){
 if(!p||p.length!==4||p.some(q=>!q||!q.every(Number.isFinite)||q[0]<2||q[1]<2||q[0]>w-3||q[1]>h-3))return false;
 for(let i=0;i<4;i++){
  const a=p[i],b=p[(i+1)%4],c=p[(i+2)%4];
  if(Math.hypot(b[0]-a[0],b[1]-a[1])<Math.min(w,h)*.08||(b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0])<=0)return false;
 }
 const area=quadArea(p)/(w*h);
 return area>=minArea&&area<.92;
}
function meanCornerDistance(a,b){return !a||!b?Infinity:a.reduce((s,p,i)=>s+Math.hypot(p[0]-b[i][0],p[1]-b[i][1]),0)/4}
function refineQuad(rgba,w,h,p,options={}){
 if(!rgba||rgba.length!==w*h*4||!validQuad(p,w,h))return null;
 const short=Math.min(w,h),radius=options.radius||Math.max(5,Math.round(short*.022));
 const stride=Math.max(1,Math.floor(radius/12)),gap=Math.max(1,Math.round(short*.004));
 const hitMin=options.hitMin||11, n=36, lines=[],edges=[];
 const gradient=(x,y,nx,ny)=>{
  const x1=Math.round(x-nx*gap),y1=Math.round(y-ny*gap),x2=Math.round(x+nx*gap),y2=Math.round(y+ny*gap);
  if(x1<0||y1<0||x2<0||y2<0||x1>=w||x2>=w||y1>=h||y2>=h)return 0;
  const a=4*(y1*w+x1),b=4*(y2*w+x2);
  return Math.max(...[0,1,2].map(c=>Math.abs(rgba[a+c]-rgba[b+c])));
 };
 for(let side=0;side<4;side++){
  const a=p[side],b=p[(side+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy),nx=dy/len,ny=-dx/len,obs=[];
  for(let i=0;i<n;i++){
   const t=.09+.82*i/(n-1),x=a[0]+dx*t,y=a[1]+dy*t;let best=null;
   for(let off=-radius;off<=radius;off+=stride){
    const v=gradient(x+nx*off,y+ny*off,nx,ny);
    // A close, continuous physical boundary beats a distant bright print line.
    const score=Math.min(v,65)-Math.abs(off)/radius*15;
    if(v>=hitMin&&(!best||score>best.score))best={t,off,score,v};
   }
   if(best)obs.push(best);
  }
  if(obs.length<n*.60)return null;
  // Fit candidate offset-vs-position lines with deterministic RANSAC-like consensus.
  const tol=Math.max(1.5,stride*2.2,radius*.18);
  let best=null;
  for(let i=0;i<obs.length;i+=2)for(let j=i+2;j<obs.length;j+=2){
   const u=obs[i],v=obs[j];if(v.t-u.t<.28)continue;
   const m=(v.off-u.off)/(v.t-u.t),k=u.off-m*u.t;
   if(Math.abs(k)>radius*1.3||Math.abs(k+m)>radius*1.3)continue;
   const inliers=obs.filter(q=>Math.abs(q.off-(k+m*q.t))<=tol);
   const score=inliers.length-inliers.reduce((s,q)=>s+Math.abs(q.off)/radius,0)*.12;
   if(!best||score>best.score)best={inliers,score};
  }
  if(!best||best.inliers.length<n*.57)return null;
  const ls=best.inliers;
  // Require support across all three regions of the side; avoid a single artwork stroke.
  if([0,1,2].some(k=>ls.filter(q=>Math.min(2,Math.floor(q.t*3))===k).length<4))return null;
  const mt=ls.reduce((s,q)=>s+q.t,0)/ls.length,mo=ls.reduce((s,q)=>s+q.off,0)/ls.length;
  const den=ls.reduce((s,q)=>s+(q.t-mt)**2,0);
  const m=den?ls.reduce((s,q)=>s+(q.t-mt)*(q.off-mo),0)/den:0,k=mo-m*mt;
  if(Math.abs(k)>radius*1.25||Math.abs(k+m)>radius*1.25)return null;
  const edgeStart=[a[0]+nx*k,a[1]+ny*k],edgeEnd=[b[0]+nx*(k+m),b[1]+ny*(k+m)];
  lines.push([edgeStart,edgeEnd]);
  edges.push({coverage:ls.length/n,strength:ls.reduce((s,q)=>s+q.v,0)/ls.length});
 }
 const intersection=(a,b)=>{
  const u=[a[1][0]-a[0][0],a[1][1]-a[0][1]],v=[b[1][0]-b[0][0],b[1][1]-b[0][1]],d=u[0]*v[1]-u[1]*v[0];
  if(Math.abs(d)<1e-6)return null;
  const z=[b[0][0]-a[0][0],b[0][1]-a[0][1]],t=(z[0]*v[1]-z[1]*v[0])/d;
  return [a[0][0]+u[0]*t,a[0][1]+u[1]*t];
 };
 const q=lines.map((l,i)=>intersection(lines[(i+3)%4],l));
 if(!validQuad(q,w,h)||meanCornerDistance(p,q)>radius*1.55)return null;
 const ratio=quadArea(q)/quadArea(p);
 if(ratio<.72||ratio>1.35)return null;
 return {p:q,edges,source:'local-edge-fit'};
}
// Secondary acquisition for a smaller card on a contrasting flat mat.
// Estimate a foreground component at quarter resolution first, then verify
// all four sides independently. No assumption that the card fills the guide.
function contrastProposal(rgba,w,h){
 const step=4,sw=Math.floor(w/step),sh=Math.floor(h/step);
 if(sw<12||sh<12)return null;
 const med=a=>{a.sort((x,y)=>x-y);return a[Math.floor(a.length/2)]};
 const border=[[],[],[]];
 for(let y=1;y<sh-1;y++)for(let x=1;x<sw-1;x++){
  if(x>sw*.12&&x<sw*.88&&y>sh*.12&&y<sh*.88)continue;
  const i=(y*step*w+x*step)*4;for(let c=0;c<3;c++)border[c].push(rgba[i+c]);
 }
 const bg=border.map(med),mask=new Uint8Array(sw*sh),seen=new Uint8Array(sw*sh);
 for(let y=1;y<sh-1;y++)for(let x=1;x<sw-1;x++){
  const i=(y*step*w+x*step)*4;
  if(Math.max(...[0,1,2].map(c=>Math.abs(rgba[i+c]-bg[c])))>=25)mask[y*sw+x]=1;
 }
 // Close one-cell holes to avoid splitting textured/holographic areas.
 const closed=mask.slice();for(let y=2;y<sh-2;y++)for(let x=2;x<sw-2;x++){
 const i=y*sw+x;if(!mask[i]&&mask[i-1]+mask[i+1]+mask[i-sw]+mask[i+sw]>=2)closed[i]=1;
 }
 let best=null;
 for(let seed=0;seed<closed.length;seed++){
  if(!closed[seed]||seen[seed])continue;
  const queue=[seed];seen[seed]=1;let minx=sw,miny=sh,maxx=0,maxy=0;
  for(let i=0;i<queue.length;i++){
   const q=queue[i],x=q%sw,y=Math.floor(q/sw);minx=Math.min(minx,x);maxx=Math.max(maxx,x);miny=Math.min(miny,y);maxy=Math.max(maxy,y);
   for(const k of [q-1,q+1,q-sw,q+sw])if(k>=0&&k<closed.length&&closed[k]&&!seen[k]){seen[k]=1;queue.push(k)}
  }
  const bw=maxx-minx+1,bh=maxy-miny+1,area=bw*bh/(sw*sh),aspect=bw/bh,fill=queue.length/(bw*bh);
  if(minx<=1||miny<=1||maxx>=sw-2||maxy>=sh-2||area<.06||area>.75||aspect<.43||aspect>1.15||fill<.44)continue;
  const p=[[minx*step,miny*step],[(maxx+1)*step,miny*step],[(maxx+1)*step,(maxy+1)*step],[minx*step,(maxy+1)*step]];
  const fit=refineQuad(rgba,w,h,p,{radius:Math.max(7,Math.round(Math.min(w,h)*.05))});
  if(!fit)continue;
  const m=Math.min(...fit.edges.map(e=>e.coverage));
  const score=m+fill*.4-Math.abs(Math.log(aspect/(63/88)))*.2+area*.08;
  if(!best||score>best.score)best={...fit,score,source:'contrast-component'};
 }
 return best;
}
function acquireProposal(rgba,w,h){
 const g=guidedCornerProposal(rgba,w,h);
 if(g&&validQuad(g.p,w,h)){
  const min=Math.min(...g.edges.map(e=>e.coverage)),avg=g.edges.reduce((s,e)=>s+e.coverage,0)/4;
  if(min>=.55&&avg>=.69)return {...g,source:'broad-edge'};
 }
 return contrastProposal(rgba,w,h);
}
// Guidance for the *requested* view, not the competitor's always-flat scan.
// tiltX/Y are dimensionless perspective cues, not calibrated physical angles.
function poseCue(slot,orient,reference=null){
 if(!slot||!orient)return null;
 const dx=slot.tiltX+(reference?.tiltX||0)-orient.tiltX,dy=slot.tiltY+(reference?.tiltY||0)-orient.tiltY;
 if(Math.abs(orient.rollDeg)>9)return {title:orient.rollDeg>0?'Rotate counterclockwise':'Rotate clockwise',hint:'Keep all four corners visible.',arrow:orient.rollDeg>0?'↶':'↷'};
 if(Math.abs(dx)>slot.tol&&Math.abs(dx)>=Math.abs(dy))return {title:dx>0?'Bring left edge closer':'Bring right edge closer',hint:'Keep the light source fixed.',arrow:dx>0?'←':'→'};
 if(Math.abs(dy)>slot.tol)return {title:dy>0?'Bring top edge closer':'Bring bottom edge closer',hint:'Keep the whole card visible.',arrow:dy>0?'↑':'↓'};
 return null;
}

const api={guidedCornerProposal, acquireProposal, contrastProposal, refineQuad, meanCornerDistance, validQuad, poseCue};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(root)root.AtlasGuide=api;
// In a dedicated Worker, use exactly the same algorithm as frozen-photo review.
if(typeof WorkerGlobalScope!=='undefined'&&root instanceof WorkerGlobalScope){
 root.onmessage=event=>{
  const {data,w,h,id}=event.data;
  let proposal=null;
  try{proposal=acquireProposal(data,w,h)}catch(e){}
  root.postMessage({id,proposal});
 };
}
})(typeof self!=='undefined'?self:typeof globalThis!=='undefined'?globalThis:null);
