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
