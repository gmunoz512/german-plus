'use strict';
const assert=require('node:assert/strict'),s=require('./atlas-sweep.js');
const p=[[65,85],[250,85],[250,345],[65,345]];
const test=(tiltX=0,tiltY=0,rollDeg=0,extra={})=>({p,w:320,h:474,orientation:{tiltX,tiltY,rollDeg},quality:{blurVariance:120,glareFrac:.02},content:{blankSuspect:false},...extra});
const covered=new Set(),engine=new s.Observer();
assert.equal(s.assess(test(.1,0),null,covered).reason,'center');
assert.equal(engine.observe(test(),null,covered,0).ready,false);
assert.equal(engine.observe(test(),null,covered,220).ready,true);
covered.add('straight');engine.clear();
for(const [key,x,y] of [['left',.09,0],['top',0,.09],['right',-.09,0],['bottom',0,-.09]]){
 const t=1000+covered.size*1000;
 assert.equal(engine.observe(test(x,y),null,covered,t).ready,false);
 assert.equal(engine.observe(test(x,y),null,covered,t+240).ready,true);
 assert.equal(s.assess(test(x,y),null,covered).key,key);
 covered.add(key);engine.clear();
}
assert.equal(s.progress(covered),1);assert.equal(s.nextMissing(covered),null);
assert.equal(s.assess(test(),null,covered).reason,'covered');
assert.equal(s.assess(null,null,new Set()).reason,'finding');
assert.equal(s.assess(test(0,0,0,{content:{blankSuspect:true}}),null,new Set()).reason,'finding');
assert.equal(s.assess(test(0,0,0,{p:[[1,10],[200,10],[200,350],[1,350]]}),null,new Set()).reason,'margin');
assert.equal(s.assess(test(0,0,0,{quality:{blurVariance:1,glareFrac:0}}),null,new Set()).reason,'focus');
assert.equal(s.assess(test(0,0,0,{quality:{blurVariance:100,glareFrac:.9}}),null,new Set()).reason,'glare');
assert.equal(s.assess(test(.1,.1),null,new Set(['straight'])).reason,'pose');
assert.equal(s.sector({tiltX:.1,tiltY:0,rollDeg:25},null),null);
const e=new s.Observer();e.observe(test(),null,new Set(),0);e.observe(null,null,new Set(),220);
assert.equal(e.observe(test(),null,new Set(),440).ready,false,'loss resets progression');
e.clear();e.observe(test(),null,new Set(),0);
assert.equal(e.observe(test(),null,new Set(),700).ready,false,'missed interval resets progression');
assert.equal(s.sector({tiltX:.08,tiltY:.01,rollDeg:0},{tiltX:.02,tiltY:.01}),'left');
console.log('Sweep coverage: center-first, four sectors, stable sample, loss, gap, low quality, blank, margin and relative baseline PASS');
// Direction labels stay unambiguous even while the tracker loses the card.
for(const [key,title] of [['straight','Center card'],['left','Tilt left'],['right','Tilt right'],['top','Tilt up'],['bottom','Tilt down']]){
 for(const reason of ['finding','candidate','saving','glare','focus','obstructed','covered']){
  assert.equal(s.guidance(key,reason).title,title);
  assert(s.guidance(key,reason).hint.length>0);
 }
}
// A full-bleed camera may show pixels behind the controls. Those corners
// must not count as visible; the actual dock and toolbar edges matter.
const bounds=s.clearViewport(390,650,100,540);
const rect={x:0,y:0,w:390,h:650};
const visible=[[65,140],[325,140],[325,510],[65,510]];
const hiddenBottom=[[65,210],[325,210],[325,575],[65,575]];
const hiddenTop=[[65,90],[325,90],[325,460],[65,460]];
assert(s.fitsViewport(visible,rect,390,650,bounds));
assert(!s.fitsViewport(hiddenBottom,rect,390,650,bounds));
assert(!s.fitsViewport(hiddenTop,rect,390,650,bounds));
assert(!s.fitsViewport([[1,140],[325,140],[325,510],[1,510]],rect,390,650,bounds));
assert(s.fitsViewport(hiddenBottom,rect,390,650,s.clearViewport(390,650,100,610)),'shorter dock frees usable card space');
console.log('Clear-view controls: directional prompts through tracking loss and unoccluded corner rules PASS');
