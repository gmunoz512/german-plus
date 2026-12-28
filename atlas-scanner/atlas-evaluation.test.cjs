'use strict';
const assert=require('node:assert/strict'),C=require('./scanner-core.js'),G=require('./atlas-guide.js'),E=require('./atlas-evaluation.js');
const w=160,h=240,rgba=new Uint8ClampedArray(w*h*4).fill(25);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;rgba[i+3]=255;if(x>=34&&x<=125&&y>=55&&y<=183){rgba[i]=(Math.floor(x/6)+Math.floor(y/6))%2?220:50;rgba[i+1]=(x*7+y*3)%180+40;rgba[i+2]=(x*3+y*5)%160+50;}}
const q=[[34,55],[125,55],[125,183],[34,183]];
const observation=E.evaluatePixels('front-straight',rgba,w,h,q,C,G,true);
assert.equal(observation.decoded,true);assert.equal(observation.outline,'user-confirmed');assert(observation.detail);
assert.equal(E.evaluatePixels('front-left',rgba,w,h,null,C,G).outline,'missing');
const partial=E.summarize(['front-straight'],[observation]);assert.equal(partial.coverage_percent,10);assert.equal(partial.automated_grade,null);assert.equal(partial.evidence_status,'review_recommended');
const all=E.summarize(E.SLOTS,E.SLOTS.map(id=>({...observation,id,lighting:'no threshold warning'})));
assert.equal(all.coverage_percent,100);assert.equal(all.evidence_status,'checks_passed');assert.equal(all.automated_grade,null);
const dark=new Uint8ClampedArray(w*h*4).fill(15);assert.equal(E.evaluatePixels('front-top',dark,w,h,q,C,G).lighting,'low light');
console.log('Evaluation evidence: partial, complete, missing outline, lighting warning, and mandatory grade abstention PASS');
