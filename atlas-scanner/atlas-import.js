/* Local reader for Atlas's own stored ZIP exports. No decompression/network.
 * Manifest paths and geometry are untrusted; original SHA-256s are checked.
 */
(function(root){
'use strict';
const MAX=100*1024*1024,MAX_FILE=16*1024*1024,KEY=/^(front|back)-(straight|left|right|top|bottom)$/;
function readStored(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length>MAX||bytes.length<22)throw Error('Invalid or oversized scan ZIP.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),decoder=new TextDecoder('utf-8',{fatal:true}),entries=new Map();
 let offset=0;
 while(offset+4<=bytes.length&&view.getUint32(offset,true)===0x04034b50){
  if(offset+30>bytes.length||entries.size>=32)throw Error('Invalid scan ZIP header.');
  const flags=view.getUint16(offset+6,true),method=view.getUint16(offset+8,true),packed=view.getUint32(offset+18,true),size=view.getUint32(offset+22,true),nl=view.getUint16(offset+26,true),extra=view.getUint16(offset+28,true);
  if(flags&~0x800||method!==0||size!==packed||size>MAX_FILE||nl>120)throw Error('Use an original Atlas scan ZIP (stored format).');
  const start=offset+30+nl+extra,end=start+size;
  if(start>bytes.length||end>bytes.length)throw Error('Truncated scan ZIP.');
  const name=decoder.decode(bytes.subarray(offset+30,offset+30+nl));
  if(!/^[a-zA-Z0-9._-]+$/.test(name)||entries.has(name))throw Error('Invalid or duplicate archive filename.');
  entries.set(name,bytes.subarray(start,end));offset=end;
 }
 if(offset+4>bytes.length||view.getUint32(offset,true)!==0x02014b50)throw Error('Missing ZIP directory.');
 return entries;
}
function safeSeed(frame){
 const source=frame.analysis_seed?.source_size||frame.manual_corners?.source_size||frame.cv?.source_size;
 const q=frame.analysis_seed?.corners_full_res||frame.manual_corners?.corners_full_res||frame.cv?.corners_full_res;
 if(!source||!Number.isInteger(source.width)||!Number.isInteger(source.height)||source.width<80||source.height<80||source.width>12000||source.height>12000||!Array.isArray(q)||q.length!==4||q.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||p[0]<0||p[0]>source.width||p[1]<0||p[1]>source.height))return null;
 return {sourceSize:{width:source.width,height:source.height},cornersFull:q.map(p=>p.slice())};
}
async function parseScan(bytes,hash){
 const entries=readStored(bytes),manifestBytes=entries.get('capture-manifest.json');
 if(!manifestBytes||manifestBytes.length>2*1024*1024)throw Error('Atlas capture manifest is missing.');
 const m=JSON.parse(new TextDecoder().decode(manifestBytes));
 if(typeof m.schema!=='string'||!m.schema.startsWith('black-label-360.capture.')||!Array.isArray(m.frames)||!m.frames.length||m.frames.length>10)throw Error('Unrecognized Atlas capture manifest.');
 const frames=[],seen=new Set();
 for(const f of m.frames){
  const id=f.side+'-'+f.requested_position,name=f.file,ext=typeof name==='string'?name.split('.').pop().toLowerCase():'';
  if(!KEY.test(id)||seen.has(id)||!['jpg','jpeg','png','webp','heic'].includes(ext)||name!==id+'.'+ext)throw Error('Invalid capture slot in scan ZIP.');
  const data=entries.get(name);if(!data||!data.length||typeof f.sha256!=='string'||(await hash(data))!==f.sha256.toLowerCase())throw Error('Image checksum did not match: '+id);
  seen.add(id);
  frames.push({id,name,data,mime:ext==='png'?'image/png':ext==='webp'?'image/webp':ext==='heic'?'image/heic':'image/jpeg',seed:safeSeed(f),capturedAt:typeof f.captured_at==='string'&&Number.isFinite(Date.parse(f.captured_at))?new Date(f.captured_at).toISOString():null,synthetic:f.source==='synthetic-demo'||f.import_source==='synthetic-demo'});
 }
 return {frames,cardName:typeof m.card_name==='string'?m.card_name.slice(0,120):'',variant:typeof m.variant==='string'?m.variant.slice(0,120):''};
}
const api={readStored,parseScan,safeSeed};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(root)root.AtlasImport=api;
})(typeof self!=='undefined'?self:globalThis);
