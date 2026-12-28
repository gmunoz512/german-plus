'use strict';
const assert=require('node:assert/strict'),C=require('./atlas-condition.js');
const w=900,h=1250,rgba=new Uint8ClampedArray(w*h*4);
function paint(x0,y0,x1,y1,color){
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){let i=(y*w+x)*4;rgba.set([...color,255],i)}
}
paint(0,0,w,h,[40,31,24]);paint(130,180,760,1060,[146,146,143]);paint(166,205,726,1025,[29,24,22]);
for(let i=0;i<7;i++)paint(290+(i%3)*82,380+Math.floor(i/3)*130,345+(i%3)*82,434+Math.floor(i/3)*130,[218,126,32]);
const q=[[130,205],[725,205],[725,1060],[130,1060]],r=C.measureFrame('back-straight',rgba,w,h,q);
assert.equal(r.status,'paired_border',JSON.stringify(r));
assert(Math.abs(r.centering.left-51.4)<3);assert(Math.abs(r.centering.top-41.7)<3);
const repeats=['straight','left','top','right','bottom'].map(key=>({...r,id:'back-'+key}));
const s=C.summarize(repeats);assert.equal(s.back.centering.status,'measured');assert.equal(s.back.centering.views,5);assert.equal(s.back.corner_windows_observed,4);assert.equal(s.overall_grade,null);
const diff={...r,id:'back-top',centering:{...r.centering,left:60,right:40}};
assert.equal(C.summarize([r,{...r,id:'back-left'},diff]).back.centering.status,'inconsistent');
assert.equal(C.summarize([r]).back.centering.status,'inconsistent');
paint(130,180,760,1060,[55,75,102]);for(let x=130;x<760;x+=30)paint(x,180,Math.min(x+13,760),1060,[115,65,94]);
assert.notEqual(C.measureFrame('front-straight',rgba,w,h,q).status,'paired_border','full-art single outer edge must abstain');
assert.equal(C.measureFrame('front-straight',rgba,w,h,null).status,'unavailable');
assert.equal(C.summarize([]).overall_grade,null);
console.log('Dual-border correction, known asymmetric margins, repeatability, borderless abstention, missing geometry, no invented grade PASS');
