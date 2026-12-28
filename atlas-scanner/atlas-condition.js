/* Atlas 5.3: measurement-driven research prototype.
 * A dual-border measurement is NOT a grade or a confirmed manufacturing defect.
 * Requires a visible, approximately rectangular light border surrounding a dark
 * printed field. Unknown/full-art designs must abstain rather than invent margins.
 */
(function(root){
'use strict';
const SIDE=['top','right','bottom','left'],CORNER=['top-left','top-right','bottom-right','bottom-left'];
const N=72,R=70,L=2*R+1;
const median=a=>{if(!a.length)return null;const b=[...a].sort((x,y)=>x-y),m=b.length>>1;return b.length%2?b[m]:(b[m-1]+b[m])/2};
const pct=(a,p)=>{const b=[...a].sort((x,y)=>x-y);return b[Math.floor((b.length-1)*p)]};
const round=(x,n=1)=>Number.isFinite(x)?+x.toFixed(n):null;
function valid(q,w,h){
 if(!Array.isArray(q)||q.length!==4||!q.every(p=>p&&p.length===2&&p.every(Number.isFinite)&&p[0]>=2&&p[0]<w-2&&p[1]>=2&&p[1]<h-2))return false;
 for(let i=0;i<4;i++){const a=q[i],b=q[(i+1)%4],c=q[(i+2)%4];if(Math.hypot(b[0]-a[0],b[1]-a[1])<8||(b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0])<=0)return false}
 return true;
}
function sample(data,w,h,x,y,out){
 if(x<0||y<0||x>=w-1||y>=h-1){out[0]=out[1]=out[2]=NaN;return}
 const X=Math.floor(x),Y=Math.floor(y),fx=x-X,fy=y-Y;
 const a=(Y*w+X)*4,b=a+4,c=a+w*4,d=c+4;
 for(let k=0;k<3;k++)out[k]=(data[a+k]*(1-fx)+data[b+k]*fx)*(1-fy)+(data[c+k]*(1-fx)+data[d+k]*fx)*fy;
}
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
function intersect(a,b){const v=sub(a[1],a[0]),u=sub(b[1],b[0]),d=cross(v,u);if(Math.abs(d)<1e-6)return null;const t=cross(sub(b[0],a[0]),u)/d;return [a[0][0]+v[0]*t,a[0][1]+v[1]*t]}
function lineCorners(lines){return lines.map((l,i)=>intersect(lines[(i+3)%4],l))}
function homography(src,dst){
 const a=[];
 for(let i=0;i<4;i++){const [x,y]=src[i],[u,v]=dst[i];a.push([x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v])}
 for(let k=0;k<8;k++){
  let j=k;for(let i=k+1;i<8;i++)if(Math.abs(a[i][k])>Math.abs(a[j][k]))j=i;
  if(Math.abs(a[j][k])<1e-9)return null;[a[k],a[j]]=[a[j],a[k]];
  const d=a[k][k];for(let l=k;l<9;l++)a[k][l]/=d;
  for(let i=0;i<8;i++)if(i!==k){const m=a[i][k];for(let l=k;l<9;l++)a[i][l]-=m*a[k][l]}
 }
 return [...a.map(r=>r[8]),1];
}
function project(h,x,y){const d=h[6]*x+h[7]*y+h[8];return [(h[0]*x+h[1]*y+h[2])/d,(h[3]*x+h[4]*y+h[5])/d]}
function sideProfile(data,w,h,a,b,scale){
 const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy),nx=dy/len,ny=-dx/len;
 const gray=new Float32Array(N*L),strength=new Float32Array(N*L),signed=new Float32Array(N*L),raw=new Float32Array(L*3),smooth=new Float32Array(L*3),pix=[0,0,0];
 const kernel=[.0366,.1113,.2167,.2708,.2167,.1113,.0366];
 for(let i=0;i<N;i++){
  const t=.12+.76*i/(N-1),x=a[0]+dx*t,y=a[1]+dy*t;
  for(let off=-R;off<=R;off++){sample(data,w,h,x+nx*off*scale,y+ny*off*scale,pix);for(let c=0;c<3;c++)raw[(off+R)*3+c]=pix[c]}
  for(let k=0;k<L;k++){
   for(let c=0;c<3;c++){let sum=0;for(let z=-3;z<=3;z++)sum+=kernel[z+3]*raw[Math.max(0,Math.min(L-1,k+z))*3+c];smooth[k*3+c]=sum}
   gray[i*L+k]=(smooth[k*3]+smooth[k*3+1]+smooth[k*3+2])/3;
  }
  for(let k=2;k<L-2;k++){
   let max=0,delta=0;
   for(let c=0;c<3;c++){const d=smooth[(k+2)*3+c]-smooth[(k-2)*3+c];max=Math.max(max,Math.abs(d));delta+=d}
   strength[i*L+k]=max;signed[i*L+k]=delta/3;
  }
 }
 return {gray,strength,signed,a,b,nx,ny,scale};
}
function rankedLines(profile){
 const {strength,signed}=profile,all=[],values=[],deltas=[];
 for(let c=-52;c<=52;c++)for(let slope=-40;slope<=40;slope+=4){
  values.length=0;deltas.length=0;let good=0,valid=0;
  for(let i=0;i<N;i++){
   const t=.12+.76*i/(N-1),k=i*L+Math.round(c+(t-.5)*slope)+R,s=strength[k],d=signed[k];
   if(!Number.isFinite(s)||!Number.isFinite(d))continue;
   values.push(s);deltas.push(d);valid++;if(s>=9)good++;
  }
  if(valid<N*.90)continue;
  values.sort((x,y)=>x-y);deltas.sort((x,y)=>x-y);
  const score=values[Math.floor((valid-1)*.25)]*.8+values[valid>>1]*.2;
  if(score>=10)all.push({c,slope,score,support:good/N,positive:deltas[Math.floor((valid-1)*.25)]});
 }
 all.sort((a,b)=>b.score-a.score);
 const chosen=[];for(const v of all){if(!chosen.some(x=>Math.abs(x.c-v.c)<6))chosen.push(v);if(chosen.length>=9)break}
 return chosen;
}
function pairLines(profile){
 const candidates=rankedLines(profile),pairs=[];
 for(const p of candidates){
  if(p.positive<12||p.support<.85)continue;
  for(const r of candidates){
   const gap=r.c-p.c;
   if(gap<14||gap>55||Math.abs(r.slope-p.slope)>18||r.support<.70||r.score<p.score*.25)continue;
   const light=[];
   for(let i=0;i<N;i++){
    const t=.12+.76*i/(N-1),middle=Math.round((p.c+r.c)/2+(t-.5)*(p.slope+r.slope)/2)+R,inside=Math.round(p.c+(t-.5)*p.slope-8)+R;
    const d=profile.gray[i*L+middle]-profile.gray[i*L+inside];if(Number.isFinite(d))light.push(d);
   }
   const bright=median(light);if(light.length<N*.9||bright<18)continue;
   pairs.push({inner:p,outer:r,gap,score:p.score+r.score+Math.min(30,bright)*.1-Math.abs(r.slope-p.slope)*.3});
  }
 }
 return pairs.sort((a,b)=>b.score-a.score)[0]||null;
}
function linePoints(profile,candidate){
 const {a,b,nx,ny,scale}=profile,k=(candidate.c-candidate.slope/2)*scale,m=(candidate.c+candidate.slope/2)*scale;
 return [[a[0]+nx*k,a[1]+ny*k],[b[0]+nx*m,b[1]+ny*m]];
}
// Test the physical edge, not its printing, in eight localized windows;
// residuals are observations of a fitted line and not damage classification.
function edgeObservation(profile,p){
 const segments=Array.from({length:8},()=>({samples:0,supported:0,deviant:0}));
 for(let i=0;i<N;i++){
  const t=.12+.76*i/(N-1),expected=p.c+(t-.5)*p.slope,seg=segments[Math.min(7,Math.floor(t*8))];seg.samples++;
  let peak=-1,at=0;
  for(let j=-6;j<=6;j++){
   const k=i*L+Math.round(expected+j)+R;if(k<i*L||k>=(i+1)*L)continue;
   const s=profile.strength[k];if(Number.isFinite(s)&&s>peak){peak=s;at=j}
  }
  if(peak>=9){seg.supported++;if(Math.abs(at)>=4)seg.deviant++}
 }
 return segments.map(s=>({samples:s.samples,support:s.samples?round(s.supported/s.samples,3):null,deviation:s.supported?round(s.deviant/s.supported,3):null}));
}
// Candidate corner bright flecks compared with the neighboring border.
// These are luminance anomalies only: light, artwork and foil may create them.
function cornerSignals(data,w,h,H){
 if(!H)return [];
 const out=[],p=[0,0,0],lum=(u,v)=>{const [x,y]=project(H,u,v);sample(data,w,h,x,y,p);return {v:(p[0]+p[1]+p[2])/3,s:Math.max(...p)-Math.min(...p)}};
 for(let i=0;i<4;i++){
  const px=i===1||i===2?1:0,py=i>=2?1:0,signX=px?-1:1,signY=py?-1:1;
  const reference=[],corner=[];
  for(let a=0;a<10;a++)for(let b=0;b<10;b++){
   const u=.010+a*.0017,v=.010+b*.0017;
   corner.push(lum(px+signX*u,py+signY*v));
   reference.push(lum(px+signX*(.065+a*.003),py+signY*v));
   reference.push(lum(px+signX*u,py+signY*(.065+b*.003)));
  }
  const ref=median(reference.map(x=>x.v).filter(Number.isFinite)),values=corner.filter(x=>Number.isFinite(x.v));
  const flecks=values.filter(x=>x.v>Math.max(185,(ref??255)+40)&&x.s<32).length;
  out.push({corner:CORNER[i],samples:values.length,bright_outlier_fraction:values.length?round(flecks/values.length,3):null,reference_luminance:round(ref)});
 }
 return out;
}
// Inspect the actual surface under the captured lighting, registered to card
// coordinates. Identify near-black/near-white clipping and local contrast by
// region; a dark printed card can be dark without being damaged.
function surfaceSignals(data,w,h,H){
 if(!H)return [];
 const samples=[],p=[0,0,0];
 for(let row=0;row<3;row++)for(let col=0;col<3;col++){
  let v=[],clip=0,dark=0;
  for(let y=0;y<18;y++)for(let x=0;x<18;x++){
   const u=.08+.84*(col+(x+.5)/18)/3,t=.08+.84*(row+(y+.5)/18)/3,xy=project(H,u,t);
   sample(data,w,h,xy[0],xy[1],p);if(!p.every(Number.isFinite))continue;
   v.push((p[0]+p[1]+p[2])/3);if(Math.min(...p)>245)clip++;if(Math.max(...p)<30)dark++;
  }
  if(!v.length){samples.push({region:row*3+col,observable:false});continue}
  const contrast=pct(v,.9)-pct(v,.1);
  samples.push({region:row*3+col,observable:clip/v.length<.18&&dark/v.length<.70&&contrast>=12,bright_clip:round(clip/v.length,3),dark_fraction:round(dark/v.length,3),contrast:round(contrast)});
 }
 return samples;
}
function measureFrame(id,data,w,h,q){
 const base={id,status:'unavailable',reason:'missing outline',centering:null,edges:[],corners:[],surface:[]};
 if(!valid(q,w,h)||data.length!==w*h*4)return base;
 const short=Math.min(Math.hypot(...sub(q[1],q[0])),Math.hypot(...sub(q[2],q[3])));
 if(short<240)return {...base,reason:'card too small for border measurement'};
 const scale=short/650,profiles=[],pairs=[];
 for(let i=0;i<4;i++){const p=sideProfile(data,w,h,q[i],q[(i+1)%4],scale);profiles.push(p);pairs.push(pairLines(p))}
 if(pairs.some(p=>!p)){
  // Candidate-only interior is still useful for retake guidance; it cannot
  // support condition conclusions or certify a physical outline.
  const H=homography([[0,0],[1,0],[1,1],[0,1]],q);
  return {...base,status:'candidate_only',reason:'distinct printed and physical borders not supported',surface:surfaceSignals(data,w,h,H)};
 }
 const outer=lineCorners(profiles.map((p,i)=>linePoints(p,pairs[i].outer))),inner=lineCorners(profiles.map((p,i)=>linePoints(p,pairs[i].inner)));
 if(!valid(outer,w,h)||!valid(inner,w,h))return {...base,reason:'border intersection outside image'};
 const H=homography(outer,[[0,0],[630,0],[630,880],[0,880]]);if(!H)return {...base,reason:'perspective transform failed'};
 const v=inner.map(p=>project(H,...p)),l=(v[0][0]+v[3][0])/2,r=630-(v[1][0]+v[2][0])/2,t=(v[0][1]+v[1][1])/2,b=880-(v[2][1]+v[3][1])/2;
 if(![l,r,t,b].every(n=>Number.isFinite(n)&&n>6&&n<85)||Math.max(l,r)/Math.min(l,r)>3||Math.max(t,b)/Math.min(t,b)>3)return {...base,reason:'implausible paired border geometry'};
 const inv=homography([[0,0],[1,0],[1,1],[0,1]],outer);
 return {id,status:'paired_border',reason:null,outer_quad:outer.map(p=>p.map(x=>round(x,2))),inner_quad:inner.map(p=>p.map(x=>round(x,2))),
  centering:{left:round(l/(l+r)*100,2),right:round(r/(l+r)*100,2),top:round(t/(t+b)*100,2),bottom:round(b/(t+b)*100,2),units:'percent_of_opposing_printed_margins',side_support:pairs.map(p=>({outer:round(p.outer.support,3),inner:round(p.inner.support,3)}))},
  edges:profiles.map((p,i)=>({edge:SIDE[i],segments:edgeObservation(p,pairs[i].outer)})),
  corners:cornerSignals(data,w,h,inv),surface:surfaceSignals(data,w,h,inv)};
}
function sideSummary(frames,side){
 const rs=frames.filter(r=>r.id.startsWith(side+'-')),measured=rs.filter(r=>r.status==='paired_border'&&r.centering);
 const left=measured.map(x=>x.centering.left),top=measured.map(x=>x.centering.top);
 const lr=median(left),tb=median(top),range=a=>a.length?round(Math.max(...a)-Math.min(...a),2):null;
 // Do not treat one good-looking image as consistent physical measurement.
 const consistent=measured.length>=3&&range(left)<=5&&range(top)<=5;
 const centering=consistent?{status:'measured',views:measured.length,left:round(lr),right:round(100-lr),top:round(tb),bottom:round(100-tb),left_range:range(left),top_range:range(top)}:{status:measured.length?'inconsistent':'unmeasured',views:measured.length,left:null,right:null,top:null,bottom:null,left_range:range(left),top_range:range(top)};
 // Only report a possible anomaly if the same spatial area recurs in >=3
 // frames with paired borders. A lack of flags never establishes mint.
 const edgeFlags=[],cornerFlags=[];let edgeWindows=0,cornerWindows=0;
 for(let k=0;k<4;k++){
  for(let j=0;j<8;j++){
   const seg=measured.map(r=>r.edges[k]?.segments[j]).filter(x=>x&&x.samples>=3);
   if(seg.filter(x=>x.support>=.6).length>=3)edgeWindows++;
   if(seg.filter(x=>x.support>=.6&&x.deviation>=.4).length>=3)edgeFlags.push({edge:SIDE[k],segment:j+1,reason:'repeatable fitted-edge deviation'});
  }
  const c=measured.map(r=>r.corners[k]).filter(x=>x&&x.samples>=80);
  if(c.length>=3)cornerWindows++;
  if(c.filter(x=>x.bright_outlier_fraction>.08).length>=3)cornerFlags.push({corner:CORNER[k],reason:'repeatable bright outlier; may be print or reflection'});
 }
 let surfaceRegions=0;const surfaceUnobservable=[];
 for(let k=0;k<9;k++){
  const n=rs.filter(r=>r.surface?.[k]?.observable).length;
  if(n>=2)surfaceRegions++;else surfaceUnobservable.push(k+1);
 }
 return {centering,edge_windows_observed:edgeWindows,edge_flags:edgeFlags,corner_windows_observed:cornerWindows,corner_flags:cornerFlags,surface_regions_observed:surfaceRegions,surface_unobservable:surfaceUnobservable,surface_defects_classified:false};
}
function summarize(frames){
 const front=sideSummary(frames,'front'),back=sideSummary(frames,'back');
 return {method:'atlas-condition-v1-dual-border',front,back,overall_grade:null,grade_status:'no_calibrated_condition_model',limitations:['Measurements of visible printed margins, not a professional centering subgrade.','Full-art or nonmatching card designs may lack a measurable frame.','Repeatable bright/edge features are inspection candidates, not verified damage.','Surface region visibility may use an advisory outline; it does not detect scratches or dents. No numerical overall grade is inferred.']};
}
const api={measureFrame,summarize,homography,project};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(root)root.AtlasCondition=api;
})(typeof self!=='undefined'?self:globalThis);
