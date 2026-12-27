/* Atlas 4.8 — experimental outer-edge draft. Never used by the auto-capture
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
const api={guidedCornerProposal};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(root)root.AtlasGuide=api;
// In a dedicated Worker, use exactly the same algorithm as frozen-photo review.
if(typeof WorkerGlobalScope!=='undefined'&&root instanceof WorkerGlobalScope){
 root.onmessage=event=>{
  const {data,w,h,id}=event.data;
  let proposal=null;
  try{proposal=guidedCornerProposal(data,w,h)}catch(e){}
  root.postMessage({id,proposal});
 };
}
})(typeof self!=='undefined'?self:typeof globalThis!=='undefined'?globalThis:null);
