/* Automatic post-scan evidence evaluation. No condition-grade calibration. */
(function(root){
'use strict';
const SLOTS=['front','back'].flatMap(s=>['straight','left','top','right','bottom'].map(k=>s+'-'+k));
function evaluatePixels(id,rgba,w,h,quad,core,guide,manual=false){
 const base={id,decoded:true,outline:'unconfirmed',detail:false,lighting:'unknown',quality:null};
 if(!guide.validQuad(quad,w,h))return {...base,outline:'missing'};
 const gray=core.rgbaToGray(rgba,w,h),q=core.qualityMetrics(rgba,gray,w,h,quad),content=core.contentMetrics(rgba,w,h,quad);
 let n=0,sum=0,dark=0;
 for(let y=1;y<h-1;y+=3)for(let x=1;x<w-1;x+=3){
  if(!core.pointInQuad(x,y,quad))continue;
  const v=gray[y*w+x];n++;sum+=v;if(v<30)dark++;
 }
 const det=core.detectCard(rgba,w,h);
 const limit=Math.max(4,Math.min(w,h)*.025);
 const agreement=!!det&&det.corners.every((p,i)=>Math.hypot(p[0]-quad[i][0],p[1]-quad[i][1])<=limit*1.8)&&guide.meanCornerDistance(det.corners,quad)<=limit;
 const lighting=!n?'unknown':q.glareFrac>.10?'bright clip':dark/n>.55?'low light':'no threshold warning';
 return {...base,outline:manual?'user-confirmed':agreement?'detectors agree':'unconfirmed',detail:!content.blankSuspect&&q.blurVariance>=35,lighting,
  quality:{blur_variance:Math.round(q.blurVariance),bright_pixel_fraction:+q.glareFrac.toFixed(4),dark_pixel_fraction:n?+(dark/n).toFixed(4):null,mean_luminance:n?+(sum/n).toFixed(1):null,blank_suspect:!!content.blankSuspect}};
}
function summarize(saved,findings){
 const ids=new Set(saved.filter(x=>SLOTS.includes(x))),r=findings.filter(x=>ids.has(x.id));
 const front=SLOTS.filter(x=>x.startsWith('front')&&ids.has(x)).length,back=ids.size-front;
 const decoded=r.filter(x=>x.decoded).length,agreed=r.filter(x=>['user-confirmed','detectors agree'].includes(x.outline)).length;
 const detail=r.filter(x=>x.detail).length,lightingWarnings=r.filter(x=>['bright clip','low light'].includes(x.lighting)).length;
 const usableLighting=r.filter(x=>x.lighting==='no threshold warning').length;
 const center=r.filter(x=>x.id.endsWith('straight')&&['user-confirmed','detectors agree'].includes(x.outline)).length;
 return {method:'atlas-evidence-v1',automated_grade:null,grade_status:'not_calibrated',saved:ids.size,front,back,coverage_percent:ids.size*10,decoded,outline_agreement:agreed,center_outline_agreement:center,directional_views:[...ids].filter(x=>!x.endsWith('straight')).length,detail_views:detail,lighting_warnings:lightingWarnings,lighting_without_warning:usableLighting,
  evidence_status:ids.size===10&&decoded===10&&agreed===10&&detail===10&&usableLighting===10?'checks_passed':'review_recommended',findings:r};
}
const api={SLOTS,evaluatePixels,summarize};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(root)root.AtlasEvaluation=api;
})(typeof self!=='undefined'?self:globalThis);
