'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),Core=require('./scanner-core.js'),A=require('./atlas-import.js');
const hash=async bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
(async()=>{
 const data=new Uint8Array([1,2,3]),name='back-straight.jpg',frame={file:name,side:'back',requested_position:'straight',sha256:await hash(data),cv:{source_size:{width:1080,height:1920},corners_full_res:[[10,10],[1000,10],[1000,1500],[10,1500]]}};
 const manifest={schema:'black-label-360.capture.v0.5',frames:[frame],research_consent:true,grade_claim:10},encode=m=>new TextEncoder().encode(JSON.stringify(m));
 const make=m=>Core.zipStoredBytes([{name,bytes:data},{name:'capture-manifest.json',bytes:encode(m)}]);
 const parsed=await A.parseScan(make(manifest),hash);
 assert.equal(parsed.frames[0].id,'back-straight');assert.equal(parsed.frames[0].seed.sourceSize.width,1080);assert(!('grade_claim' in parsed));assert(!('research_consent' in parsed));
 await assert.rejects(A.parseScan(make({...manifest,frames:[{...frame,sha256:'bad'}]}),hash),/checksum/);
 await assert.rejects(A.parseScan(make({...manifest,frames:[{...frame,file:'../'+name}]}),hash),/slot/);
 assert.throws(()=>A.readStored(Core.zipStoredBytes([{name:'../bad',bytes:data}])),/filename/);
 assert.throws(()=>A.readStored(make(manifest).slice(0,40)),/Truncated|directory/);
 console.log('Local scan ZIP parsing, validated slot/seed, hash mismatch, path traversal, truncation, consent isolation PASS');
})().catch(e=>{console.error(e);process.exit(1)});
