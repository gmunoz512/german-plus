'use strict';
const assert = require('node:assert/strict');
const { guidedCornerProposal } = require('./atlas-guide.js');
const width = 320, height = 569;
// Off-centre, close-up, textured printed rectangle. The old guide search
// could not reach the true top edge when it lay this high in the frame.
// These are synthetic regression inputs, not physical-card validation.
const truth = [[16,24],[302,24],[302,426],[16,426]];
function pixels(kind) {
  const bytes = new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    const v=36+((x*11+y*3)%9);
    let c=[v+20,v+13,v+8];
    if(kind==='card'&&x>=16&&x<302&&y>=24&&y<426){
      const print=(x*3+y*5)%67<7||(x-y+1000)%55<7;
      c=print?[177,139,65]:[27+x%9,30+y%5,39];
      if(x<20||x>297||y<28||y>420)c=[176,147,72];
    }
    if(kind==='blank')c=[42,42,42];
    bytes.set([...c,255],i);
  }
  return bytes;
}
const proposal=guidedCornerProposal(pixels('card'),width,height);
assert(proposal,'expected an off-centre proposal');
for(let i=0;i<4;i++)assert(Math.hypot(proposal.p[i][0]-truth[i][0],proposal.p[i][1]-truth[i][1])<7,'corner outside tolerance');
assert.equal(guidedCornerProposal(pixels('empty'),width,height),null);
assert.equal(guidedCornerProposal(pixels('blank'),width,height),null);
assert.equal(guidedCornerProposal([],width,height),null);
console.log('Atlas guide: off-center outer boundary, empty field, blank field, invalid input PASS');

// v4.9: varied scale, off-center, tilted synthetic cards; no card artwork,
// no screenshots from competitors in fixtures or committed test data.
const g=require('./atlas-guide.js');
const w=320,h=474;
function scene(quad,blank=false) {
 const bytes=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const inside=quad&&quad.every((a,i)=>{const b=quad[(i+1)%4];return (b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0])>=0});
  const v=20+(x*7+y*3)%6;
  const rgb=inside?(blank?[181,160,120]:(x*3+y*5)%37<10?[223,189,90]:[104,142,173]):[v,v,v];
  bytes.set([...rgb,255],(y*w+x)*4);
 }
 return bytes;
}
const truths=[
 [[85,154],[235,154],[235,364],[85,364]],
 [[128,120],[218,120],[218,246],[128,246]],
 [[70,100],[208,112],[204,320],[65,325]],
 [[42,178],[155,178],[155,336],[42,336]],
 [[48,140],[210,158],[204,371],[43,390]]
];
for(const truth of truths){
 const acquisition=g.acquireProposal(scene(truth),w,h);
 assert(acquisition,'expected a proposal');
 assert(g.meanCornerDistance(acquisition.p,truth)<5,'acquisition differs from actual edge');
 const moved=truth.map(([x,y])=>[x+3,y+2]);
 const fit=g.refineQuad(scene(moved),w,h,acquisition.p);
 assert(fit,'local tracking should re-find the shifted edges');
 assert(g.meanCornerDistance(fit.p,moved)<5,'local tracking differs from shifted edges');
 assert.equal(g.refineQuad(scene(null),w,h,fit.p),null,'must clear on card loss');
}
assert.equal(g.acquireProposal(scene(null),w,h),null);
const blank=g.acquireProposal(scene(truths[0],true),w,h);
if(blank)assert(require('./scanner-core.js').contentMetrics(scene(truths[0],true),w,h,blank.p).blankSuspect,'blank should be blocked by content guard');
const core=require('./scanner-core.js'),straight=core.SLOTS[0],left=core.SLOTS[1],right=core.SLOTS[2],top=core.SLOTS[3],bottom=core.SLOTS[4];
const flat={tiltX:0,tiltY:0,rollDeg:0};
assert.equal(g.poseCue(straight,flat),null);
assert.equal(g.poseCue(left,flat).arrow,'←');
assert.equal(g.poseCue(right,flat).arrow,'→');
assert.equal(g.poseCue(top,flat).arrow,'↑');
assert.equal(g.poseCue(bottom,flat).arrow,'↓');
assert.equal(g.poseCue(straight,{...flat,rollDeg:15}).arrow,'↶');
assert.equal(g.poseCue(left,{tiltX:.12,tiltY:0,rollDeg:0},{tiltX:.02,tiltY:0}),null);
console.log('Atlas 4.9: 5 small/off-center/tilted acquisitions, five moving-card fits, five loss checks, blank check, all direction cues PASS');
