'use strict';
/*
 * Black Label 360 v3.9 app (evolved in place from v3.7/v3.8).
 *
 * Interface, 10-slot sequence, review, consent and ZIP export concepts
 * reused from GPT v0.1 (commit 810f714). Added here: live 4-corner
 * tracking, pose estimation, stability, in-quad blur/glare, auto-capture
 * gate, original imported-byte preservation, rectified derivatives, and
 * per-frame CV metadata in the manifest (schema v0.3, v0.1/v0.2 fields kept).
 * v3.8: auto capture defaults OFF (explicit opt-in, unvalidated on real
 * cards), content/blankness + inner-frame reliability checks, captured
 * image and CV metadata taken from the same synchronous frame snapshot
 * (frame_id), tracking loss clears overlay/state immediately.
 * v3.9: capture transaction lock (slot frozen at transaction start,
 * overlapping captures blocked, navigation during async processing
 * cannot misassign a slot), illumination-invariant print evidence and
 * ring-profile inner-frame checks in the core, device performance
 * logging in the manifest for the 10-card physical pilot.
 *
 * No automated grade or probability is estimated. User-entered condition assessments are separate.
 */
const $ = id => document.getElementById(id);
const core = window.ScannerCore;

const views = [
  { key: 'straight', name: 'Straight on', cue: '', instruction: 'Align the entire card inside the frame. Keep all four corners visible.' },
  { key: 'left', name: 'Left tilt', cue: '↶', instruction: 'Tilt the left edge toward the camera. Keep the card visible and watch reflections move.' },
  { key: 'right', name: 'Right tilt', cue: '↷', instruction: 'Tilt the right edge toward the camera. Keep the light source fixed.' },
  { key: 'top', name: 'Top tilt', cue: '↑', instruction: 'Tilt the top edge toward the camera until the reflection changes.' },
  { key: 'bottom', name: 'Bottom tilt', cue: '↓', instruction: 'Tilt the bottom edge toward the camera. Keep all four corners in view.' }
];
const stages = ['front', 'back'].flatMap(side =>
  views.map(v => ({ ...v, side, id: side + '-' + v.key })));
const slotFor = stage => core.SLOTS.find(s => s.id === stage.id);

const state = {
  mode: 'sweep',
  index: 0,
  frames: new Map(),
  pending: null,
  stream: null,
  starting: false,
  demo: false,
  sessionId: new Date().toISOString().replace(/[:.]/g, '-')
};
const video = $('video'), preview = $('preview'), demoCanvas = $('demoCanvas');
const current = () => stages[state.index];
const DETECT_W = 320;
const HOLD_MS = 750;
const guideCore = window.AtlasGuide;

const tracker = new core.Tracker();
let previousDraft = null, draftStableFrames = 0, lastGateFrame = null;
const captureLock = new core.CaptureLock();
// Device performance logging for the physical pilot: detector ms per
// live frame and live-loop fps, exported in the manifest. No grading.
const perf = new core.PerfTracker();
let lastCameraSettings = null; // snapshot taken before stream stops
let lastCV = null;       // {cornersDetect, cornersFull, orientation, quality, jitterPx, gate, detectMs, sourceSize}
let gatePassSince = null;
let detectMsAvg = null;
let demoStart = null;
let frameCounter = 0; // monotonic frame_id for image/metadata sync

// ---------- continuous sweep controller ----------
const sweepCore=window.AtlasSweep;
const sweepObserver=new sweepCore.Observer();
const sweepState={side:'front',phase:'active',finished:{front:false,back:false},used:false};
function sweepMode(){return state.mode==='sweep'}
function sweepSession(){return sweepMode()||sweepState.used}
function coveredOn(side){return new Set(stages.filter(s=>s.side===side&&state.frames.has(s.id)).map(s=>s.key))}
function sweepSideName(side){return side==='front'?'Front':'Back'}
function sideBaseline(side){
 const f=state.frames.get(side+'-straight');
 const o=f?.manualCorners?core.orientation(f.manualCorners):f?.cv?.orientation;
 return o&&Math.abs(o.tiltX)<=.045&&Math.abs(o.tiltY)<=.045?{tiltX:o.tiltX,tiltY:o.tiltY}:null;
}
function setSweepStage(){
 const key=sweepCore.nextMissing(coveredOn(sweepState.side))||'straight';
 state.index=stages.findIndex(s=>s.side===sweepState.side&&s.key===key);
 demoStart=performance.now();
}
function saySweep(title,hint){
 if($('sweepTitle').textContent!==title)$('sweepTitle').textContent=title;
 if($('sweepHint').textContent!==hint)$('sweepHint').textContent=hint;
}
function cueSweep(reason){
 const next=sweepCore.nextMissing(coveredOn(sweepState.side));
 const cue=sweepCore.guidance(next,reason);saySweep(cue.title,cue.hint);
}
function updateSweepUI(){
 const on=sweepMode(),live=!!state.stream||state.demo,pending=!!state.pending;
 $('atlasApp').classList.toggle('immersive',on&&live&&!pending&&!$('scanScreen').hidden);
 $('cameraBox').dataset.sweep=String(on);
 $('countSuffix').textContent=on?'/2':'/10';
 $('legacyAutoRow').hidden=on;
 $('switchScanMode').textContent=on?'Use manual photos':'Use continuous scan';
 $('steps').hidden=on;
 $('progressLabel').textContent=on?'Sweep coverage':'Views saved';
 setHidden('sweepPanel',!on||pending||(!live&&sweepState.phase!=='flip'));
 setHidden('captureControls',on||!live||pending);
 setHidden('liveFeedback',on||!live||pending);
 if(!on)return;
 const side=sweepState.side,covered=coveredOn(side),next=sweepCore.nextMissing(covered);
 $('sweepTarget').textContent=sweepState.phase==='flip'?'FRONT COMPLETE':sweepSideName(side).toUpperCase();
 $('cameraBox').dataset.target=next||'done';
 const total=coveredOn('front').size+coveredOn('back').size;
 const completeSides=Number(sweepState.finished.front)+Number(sweepState.finished.back);
 const pct=Math.round(sweepCore.progress(covered)*100);
 $('count').textContent=completeSides;
 $('stageKicker').textContent=side==='front'?'Side 1 of 2':'Side 2 of 2';
 $('stageTitle').textContent=sweepState.phase==='flip'?'Flip the card':'Scan the '+side;
 $('stageInstruction').textContent=sweepState.phase==='flip'?'Turn the card over, then begin the back scan.':'Move your phone slowly around the card. Keep all four corners visible.';
 $('progressText').textContent=Math.round(total/10*100)+'%';$('progressBar').style.width=Math.round(total/10*100)+'%';
 $('reviewBtn').textContent='Review scan evidence';
 $('sweepPercent').textContent=pct+'%';$('sweepDialCenter').dataset.done=String(covered.has('straight'));
 for(const el of $('sweepDial').querySelectorAll('.sweep-sector')){
  const key=el.dataset.sector;el.dataset.done=String(covered.has(key));el.dataset.next=String(key===next);
 }
 $('sweepDial').setAttribute('aria-label',sweepSideName(side)+' scan coverage '+pct+' percent; '+Array.from(covered).map(k=>sweepCore.LABELS[k]).join(', '));
 $('sweepCoverage').textContent=sweepSideName(side)+' · '+(covered.size===5?'full directional coverage':covered.has('straight')?pct+'% directional coverage':'awaiting center view');
 $('sweepFinish').disabled=covered.size===0&&sweepState.phase!=='flip';
 $('sweepFinish').textContent=sweepState.phase==='flip'?'Scan back':side==='front'?'Finish front':'Finish scan';
 $('sweepManual').hidden=sweepState.phase==='flip';
 $('sweepStop').hidden=sweepState.phase==='flip';
 if(sweepState.phase==='flip')saySweep('Flip card','Tap Scan back when ready.');
 else cueSweep();
}
function startSweepMode(){
 if(captureLock.isBusy()||state.starting)return;
 if(state.pending){if(!confirm('Discard this unsaved manual photo and resume the continuous scan?'))return;clearPending();}
 state.mode='sweep';sweepState.used=true;
 if(sweepState.phase==='done'){
  const missing=coveredOn('front').size<5?'front':coveredOn('back').size<5?'back':null;
  if(!missing){showReview();return}
  sweepState.side=missing;sweepState.finished[missing]=false;sweepState.phase='active';
 }
 if(sweepState.phase!=='flip')setSweepStage();
 tracker.reset();resetGuidedLive();sweepObserver.clear();showScan();
 if(!state.stream&&!state.demo){if(isDemoSession())startDemo();else startCamera();}
}
function manualMode(){
 if(captureLock.isBusy())return;
 state.mode='manual';sweepObserver.clear();resetGuidedLive();
 // Resume a missing view on the current side instead of starting over.
 if(sweepState.phase==='flip')state.index=5;
 else setSweepStage();
 update();updateCamera();
}
function finishSweepSide(force=false){
 if(!sweepMode()||captureLock.isBusy()||sweepState.phase!=='active')return;
 const side=sweepState.side,count=coveredOn(side).size;
 if(!count)return;
 if(count<5&&!force&&!confirm('Some directional coverage is missing. Finish this side with partial scan evidence?'))return;
 sweepState.finished[side]=true;
 sweepObserver.clear();tracker.reset();resetGuidedLive();clearOverlay();
 if(side==='front'){
  sweepState.phase='flip';updateSweepUI();if(navigator.vibrate)navigator.vibrate(40);
 }else{
  sweepState.phase='done';showReview();
 }
}
function startBackSweep(){
 if(!sweepMode()||sweepState.phase!=='flip'||captureLock.isBusy())return;
 sweepState.side='back';sweepState.phase='active';setSweepStage();
 sweepObserver.clear();tracker.reset();resetGuidedLive();clearOverlay();updateSweepUI();
 cueSweep();
 if(!state.stream&&!state.demo){if(isDemoSession())startDemo();else startCamera();}
}
function sweepObservation(rgba,w,h,p){
 if(!guideCore.validQuad(p,w,h))return null;
 const gray=core.rgbaToGray(rgba,w,h);
 return {p,w,h,orientation:core.orientation(p),quality:core.qualityMetrics(rgba,gray,w,h,p),content:core.contentMetrics(rgba,w,h,p)};
}
function handleSweepFrame(src,srcW,srcH,img,w,h,p,now,synthetic){
 if(!sweepMode()||sweepState.phase!=='active'||captureLock.isBusy())return;
 const side=sweepState.side,covered=coveredOn(side),baseline=sideBaseline(side);
 const obs=p?sweepObservation(img.data,w,h,p):null;
 const result=sweepObserver.observe(obs,baseline,covered,now);
 const next=sweepCore.nextMissing(covered);
 if(!next){finishSweepSide(true);return}
 if(result.ready){
  cueSweep('saving');
  sweepObserver.clear();captureSweepCandidate(src,srcW,srcH,obs,result.key,synthetic);return;
 }
 cueSweep(result.reason);
}
// Freeze and recheck a frame on acceptance, without opening a manual
// confirmation dialog. A selected sample is unverified research evidence.
async function captureSweepCandidate(src,w,h,observation,key,synthetic){
 const side=sweepState.side,stageId=side+'-'+key,txn=captureLock.tryBegin({slotId:stageId,source:'sweep-candidate',startedAt:new Date().toISOString()});
 if(!txn)return;
 let saved=false;
 try{
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  canvas.getContext('2d').drawImage(src,0,0,w,h);
  const sw=320,sh=Math.max(1,Math.round(sw*h/w)),dc=document.createElement('canvas');
  dc.width=sw;dc.height=sh;const cc=dc.getContext('2d',{willReadFrequently:true});cc.drawImage(canvas,0,0,sw,sh);
  const pixels=cc.getImageData(0,0,sw,sh).data;
  let points=null;
  if(synthetic){
   points=core.detectCard(pixels,sw,sh)?.corners||null;
  }else{
   const seed=observation.p.map(p=>[p[0]*sw/observation.w,p[1]*sh/observation.h]);
   // Independent current snapshot reconstruction; never just save live coordinates.
   const fit=guideCore.refineQuad(pixels,sw,sh,seed);
   const fresh=fit||guideCore.acquireProposal(pixels,sw,sh);
   points=fresh?.p||null;
  }
  if(!synthetic&&points&&!visibleInPreview(points,displayedRect(w,h),sw,sh))return;
  const checked=sweepObservation(pixels,sw,sh,points);
  const verdict=sweepCore.assess(checked,sideBaseline(side),coveredOn(side));
  if(verdict.key!==key)return;
  const metrics=captureMetrics(canvas),frameId=++frameCounter,capturedAt=new Date().toISOString();
  const blob=await canvasBlob(canvas,'image/jpeg',.95);
  if(!sweepMode()||sweepState.side!==side||sweepState.phase!=='active'||state.frames.has(stageId))return;
  const cv={cornersDetect:points,cornersFull:points.map(p=>[p[0]*w/sw,p[1]*h/sh]),detectSize:{width:sw,height:sh},sourceSize:{width:w,height:h},
   orientation:checked.orientation,quality:checked.quality,content:checked.content,score:null,plane:'advisory-sweep',jitterPx:null,
   gate:{pass:false,reasons:['directional coverage sample; not strict capture gate']},
   reliability:{state:'abstain',reliable:false,reasons:['unverified sweep candidate; review image and corners manually']},
   independentBoundaryAgreement:null,frameId,capturedAt};
  state.frames.set(stageId,{blob,url:URL.createObjectURL(blob),rectifiedBlob:null,rectifiedUrl:null,rectifiedSource:null,manualCorners:null,
   metrics,cv,method:synthetic?'synthetic-demo':'camera',acquisition:'continuous_sweep',originalBytesPreserved:false,auto:true,
   frameId,capturedAt,stage:stageId,transactionId:txn.transactionId,angle_confirmed_manually:false});
  sweepState.used=true;saved=true;
 }catch(e){alertCamera('Could not save this sample. Keep scanning or use manual capture.');}
 finally{captureLock.end(txn);}
 if(saved){
  setSweepStage();updateSweepUI();cueSweep('saved');
  if(navigator.vibrate)navigator.vibrate(20);
  if(coveredOn(side).size===5)finishSweepSide(true);
 }
}
function drawSweepRails(ctx,corners,rect,w,h){
 if(!sweepMode()||sweepState.phase!=='active'||!corners)return;
 const covered=coveredOn(sweepState.side),next=sweepCore.nextMissing(covered),keys=['top','right','bottom','left'];
 const points=corners.map(p=>[rect.x+p[0]/w*rect.w,rect.y+p[1]/h*rect.h]);
 ctx.save();ctx.lineWidth=3;ctx.lineCap='round';ctx.setLineDash([]);
 for(let i=0;i<4;i++){
  const a=points[i],b=points[(i+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);if(length<10)continue;
  const nx=dy/length*7,ny=-dx/length*7;
  const active=keys[i]===next;
  ctx.strokeStyle=active?'#d6fa61':covered.has(keys[i])?'#9fe8ae':'#ffffff66';
  ctx.lineWidth=active?4:2;
  ctx.shadowColor='transparent';ctx.shadowBlur=0;
  ctx.beginPath();ctx.moveTo(a[0]+dx*.08+nx,a[1]+dy*.08+ny);ctx.lineTo(a[0]+dx*.92+nx,a[1]+dy*.92+ny);ctx.stroke();

 }
 ctx.restore();
}
function initGradeReview(){
 for(const id of ['gradeCentering','gradeCorners','gradeEdges','gradeSurface','gradeOverall']){
  const sel=$(id);
  const none=document.createElement('option');none.value='';none.textContent='Not assessed';sel.append(none);
  for(let val=10;val>=1;val-=.5){
   const opt=document.createElement('option');opt.value=String(val);opt.textContent=String(val);sel.append(opt);
  }
  sel.onchange=updateGradeReview;
 }
 $('gradeNotes').oninput=updateGradeReview;
}
function gradeAssessment(){
 const number=id=>{const v=$(id).value;if(v==='')return null;const n=Number(v);return Number.isFinite(n)&&n>=1&&n<=10&&Number.isInteger(n*2)?n:null;};
 return {source:'user_self_assessment',centering:number('gradeCentering'),corners:number('gradeCorners'),edges:number('gradeEdges'),surface:number('gradeSurface'),overall:number('gradeOverall'),notes:$('gradeNotes').value.trim(),automated_grade:null};
}
function updateGradeReview(){
 const a=gradeAssessment();
 $('manualGradeResult').textContent=a.overall==null?'':String(a.overall)+' · self-assessed';
}
function resetGradeReview(){
 for(const id of ['gradeCentering','gradeCorners','gradeEdges','gradeSurface','gradeOverall','gradeNotes'])$(id).value='';
 updateGradeReview();
}

function setHidden(id, val) { $(id).hidden = val; }
function stageLabel(s) { return (s.side === 'front' ? 'Front' : 'Back') + ' · ' + s.name; }

function update() {
  const s = current(), n = state.frames.size;
  $('stageTitle').textContent = stageLabel(s);
  $('stageInstruction').textContent =
    (s.side === 'back' && s.key === 'straight' ? 'Flip the card over. ' : '') + s.instruction;
  $('count').textContent = n;
  $('stageKicker').textContent = 'View ' + (state.index + 1) + ' of 10';
  resetLivePresentation();
  resetGuidedLive();
  $('progressText').textContent = n * 10 + '%';
  $('progressBar').style.width = n * 10 + '%';
  const steps = $('steps'); steps.replaceChildren();
  ['front', 'back'].forEach(side => {
    const group = document.createElement('div'); group.className = 'step-group';
    const title = document.createElement('div');
    title.className = 'side-group';
    title.textContent = side === 'front' ? 'Front' : 'Back';
    group.append(title); steps.append(group);
    stages.forEach((v, i) => {
      if (v.side !== side) return;
      const button = document.createElement('button');
      button.className = 'step' + (i === state.index ? ' active' : '') +
        (state.frames.has(v.id) ? ' done' : '');
      button.type = 'button';
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.textContent = state.frames.has(v.id) ? '✓' : String(i % 5 + 1);
      const name = document.createElement('span'); name.textContent = v.name;
      const tail = document.createElement('span');
      tail.className = 'step-tail';
      tail.textContent = state.frames.has(v.id) ? 'Saved' : i === state.index ? 'Current' : '';
      button.append(dot, name, tail);
      button.setAttribute('aria-label', stageLabel(v) + (state.frames.has(v.id) ? ', saved' : i === state.index ? ', current' : ''));
      if (i === state.index) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => { chooseStage(i); $('progressDialog').close(); });
      group.append(button);
    });
  });
  $('reviewBtn').textContent = n === 10 ? 'Review complete scan' : 'Review captures (' + n + '/10)';
  updateCardDetailsState();
  updateSweepUI();
}

function updateCamera() {
  const live = !!state.stream || state.demo, pending = !!state.pending;
  $('cameraBox').dataset.mode = pending ? 'photo' : live ? 'live' : 'empty';
  $('cameraBox').dataset.feed = 'waiting';
  updateShutterLabel();
  setHidden('video', !state.stream || pending);
  setHidden('demoCanvas', !state.demo || pending);
  setHidden('liveCanvas', !live || pending);
  resetGuidedLive();
  sweepObserver.clear();
  setHidden('preview', !pending);
  setHidden('empty', live || pending);
  setHidden('cameraBadge', !live || pending);
  setHidden('guide', !live || pending);
  setHidden('photoBadge', !pending);
  setHidden('captureControls', !live || pending);
  setHidden('liveFeedback', !live || pending);
  resetLivePresentation();
  setHidden('confirmControls', !pending);
  $('cameraState').textContent = state.demo ? 'SYNTHETIC DEMO' : 'LIVE CAMERA';
  if (pending || !live) clearOverlay();
  if (!pending) closeCornerEditor();
  updateSweepUI();
}

// UI only: render the existing CV decisions, never create another capture gate.
function setLiveCheck(id, status, label) {
  const el = $(id);
  if (el.dataset.state === status && el.querySelector('b').textContent === label) return;
  el.dataset.state = status;
  el.querySelector('.check-dot').textContent = status === 'pass' ? '✓' : status === 'warn' ? '!' : '—';
  el.querySelector('b').textContent = label;
}
function setLiveMessage(status, title, hint) {
  const el = $('liveMessage');
  if (el.dataset.state !== status) el.dataset.state = status;
  if ($('liveTitle').textContent !== title) $('liveTitle').textContent = title;
  if ($('liveHint').textContent !== hint) $('liveHint').textContent = hint;
  $('cameraBox').dataset.ready = String(status === 'pass');
}
function resetLivePresentation() {
  resetHold();
  ['checkCorners','checkFocus','checkGlare','checkPose'].forEach(id => setLiveCheck(id, 'idle', 'Waiting'));
  $('cameraBox').dataset.outline = 'guide';
  setLiveMessage('idle', 'Finding your card…', 'Keep all four corners visible.');
}
// Presentation only: classify existing detector reasons, not a new capture gate.
function liveGeometryIssue(reasons) {
  if (reasons.some(r => /holder/.test(r))) return 'holder';
  if (reasons.some(r => /coverage/.test(r))) return 'coverage';
  if (reasons.some(r => /inner printed frame|detection score|edge support|content not checked|blank|boundary verification|detector disagreement/.test(r))) return 'edge';
  if (reasons.some(r => /stable|jitter/.test(r))) return 'unstable';
  return '';
}

function updateShutterLabel() {
  $('shutterLabel').textContent = $('autoCapture').checked ? 'Auto on · tap' : 'Tap to capture';
}

function resetHold() {
  gatePassSince=null;lastGateFrame=null;
  $('holdProgress').hidden=true;
  $('holdProgress').style.setProperty('--hold','0%');
}
function referencePoseFor(stage) {
  if(stage.key==='straight')return null;
  const f=state.frames.get(stage.side+'-straight');
  const points=f?.manualCorners||(f&&hasTrustedGeometry(f.cv)?f.cv.cornersFull:null);
  if(!points||!f.angle_confirmed_manually)return null;
  const o=core.orientation(points);
  // Reject a skewed reference; apply only a small advisory baseline.
  return Math.abs(o.tiltX)<=.045&&Math.abs(o.tiltY)<=.045&&Math.abs(o.rollDeg)<=9
    ? {tiltX:o.tiltX,tiltY:o.tiltY} : null;
}
function renderDraft(draft,quality,jitter,w,h) {
  const box=$('cameraBox'),p=draft.p,orient=core.orientation(p);
  box.dataset.outline='suggested';
  setLiveCheck('checkCorners','warn','Estimated');
  setLiveCheck('checkFocus',quality?.blurVariance>=60?'pass':'warn',quality?.blurVariance>=60?'Detail found':'Refocus');
  setLiveCheck('checkGlare',quality?.glareFrac<=.06?'pass':'warn',quality?.glareFrac<=.06?'Within limit':'Check glare');
  const cue=guideCore.poseCue(slotFor(current()),orient,referencePoseFor(current()));
  setLiveCheck('checkPose',cue?'warn':'idle',cue?'Adjust':'Estimated');
  if(p.some(q=>q[0]<w*.025||q[0]>w*.975||q[1]<h*.025||q[1]>h*.975)){
    setLiveMessage('warn','Move back slightly','Leave space around every card edge.');
  }else if(core.polygonArea(p)/(w*h)<.10) {
    setLiveMessage('warn','Move closer','Keep the whole card visible.');
  }else if(!quality||quality.blurVariance<60){
    setLiveMessage('warn','Keep the image sharp','Hold still and let the camera focus.');
  }else if(current().key==='straight'&&quality.glareFrac>.06){
    setLiveMessage('warn','Reduce glare','Adjust the light, not the card angle.');
  }else if(cue){
    setLiveMessage('warn',cue.title,cue.hint);
  }else if(jitter==null||jitter>4||draftStableFrames<2){
    setLiveMessage('warn','Hold steady','Estimated outline · keep every edge visible.');
  }else{
    setLiveMessage('warn','Ready to review','Tap the shutter to verify the estimated corners.');
  }
}
function boundariesAgree(a,b,w,h){
  if(!a||!b||a.length!==4||b.length!==4)return false;
  const limit=Math.max(4,Math.min(w,h)*.025);
  return guideCore.meanCornerDistance(a,b)<=limit&&a.every((p,i)=>Math.hypot(p[0]-b[i][0],p[1]-b[i][1])<=limit*1.8);
}
function renderLivePresentation(corners, quality, gate, reliability, orient) {
  const box = $('cameraBox');
  if (!corners || !quality) {
    box.dataset.outline = 'guide';
    ['checkFocus','checkGlare','checkPose'].forEach(id => setLiveCheck(id, 'idle', 'Waiting'));
    setLiveCheck('checkCorners', 'warn', 'Not found');
    setLiveMessage('warn', 'Finding your card…', 'Use a contrasting matte background. Manual shutter is available.');
    return;
  }
  const reasons = gate.reasons.concat(reliability.reasons);
  const includes = pattern => reasons.some(reason => pattern.test(reason));
  const geometry = liveGeometryIssue(reasons);
  const blur = includes(/blurry/), glare = includes(/glare/);
  const pose = includes(/tilt [XY]|rotated/);
  const pass = gate.pass && reliability.reliable;
  box.dataset.outline = geometry ? 'guide' : pass ? 'ready' : 'candidate';
  setLiveCheck('checkCorners', geometry ? 'warn' : 'pass', geometry === 'unstable' ? 'Unstable' : geometry ? 'Uncertain' : '4 detected');
  setLiveCheck('checkFocus', geometry ? 'idle' : blur ? 'warn' : 'pass', geometry ? 'Waiting' : blur ? 'Refocus' : 'Detail found');
  setLiveCheck('checkGlare', geometry ? 'idle' : glare ? 'warn' : 'pass', geometry ? 'Waiting' : glare ? 'Reduce glare' : 'Within limit');
  setLiveCheck('checkPose', geometry ? 'idle' : pose ? 'warn' : 'pass', geometry ? 'Waiting' : pose ? 'Adjust tilt' : 'In window');
  if (pass) {
    setLiveMessage('pass', $('autoCapture').checked ? 'Hold steady' : 'Ready to capture', $('autoCapture').checked ? 'Auto capture checks passed.' : 'Tap the shutter to review the photo.');
  } else if (geometry === 'holder') {
    setLiveMessage('warn', 'Possible holder edge', 'The scanner may be seeing the sleeve instead of the card. Keep the card safe; capture manually if needed.');
  } else if (geometry === 'coverage') {
    setLiveMessage('warn', 'Adjust card size', 'Center the whole card in the guide with space around every edge.');
  } else if (geometry === 'edge') {
    setLiveMessage('warn', 'Card border uncertain', 'Tap the shutter now. You can set the four corners on the photo.');
  } else if (geometry === 'unstable') {
    setLiveMessage('warn', 'Card outline unstable', 'Hold steady, or take a photo and set the corners manually.');
  } else if (blur) {
    setLiveMessage('warn', 'Adjust focus', 'Keep the card sharp and avoid movement.');
  } else if (glare) {
    setLiveMessage('warn', 'Reduce glare', 'Adjust the lighting while keeping the requested position.');
  } else if (pose) {
    const cue=guideCore.poseCue(slotFor(current()),orient,referencePoseFor(current()));
    setLiveMessage('warn',cue?.title||'Adjust card position',cue?.hint||current().instruction);
  } else {
    setLiveMessage('warn', 'Manual verification needed', 'See advanced diagnostics. Manual capture is available.');
  }
}

function alertCamera(message) {
  $('cameraError').textContent = message;
  setHidden('cameraError', !message);
}

async function startCamera() {
  if (state.stream || state.starting) return;
  alertCamera('');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    alertCamera('Camera access is unavailable here. Open this site in a standalone browser over HTTPS, use a photo, or run the synthetic demo.');
    return;
  }
  state.starting = true;
  $('startBtn').disabled = true;
  $('startBtn').textContent = 'Opening camera…';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });
    state.stream = stream;
    lastCameraSettings = core.snapshotTrackSettings(stream.getVideoTracks()[0]);
    state.demo = false;
    video.srcObject = stream;
    await video.play();
    stream.getVideoTracks().forEach(t => t.addEventListener('ended', () => {
      if (state.stream === stream) {
        stopCamera();
        alertCamera('Camera stopped. Enable it again or use a photo.');
      }
    }));
    tracker.reset();
  } catch (e) {
    if (state.stream) stopCamera();
    alertCamera(e.name === 'NotAllowedError'
      ? 'Camera permission was denied. Allow it in your browser, or use a photo instead.'
      : 'Unable to open the camera. Try using your browser or upload a photo.');
  } finally {
    state.starting = false;
    $('startBtn').disabled = false;
    $('startBtn').textContent = 'Enable camera';
    updateCamera();
  }
}

function stopCamera() {
  if (state.stream) {
    // Preserve settings BEFORE stopping: getSettings() after stop may
    // return {} or throw, which would lose pilot device telemetry.
    const snap = core.snapshotTrackSettings(state.stream.getVideoTracks()[0]);
    if (snap && Object.keys(snap).length) lastCameraSettings = snap;
    state.stream.getTracks().forEach(t => t.stop());
  }
  state.stream = null;
  video.srcObject = null;
  updateCamera();
}

function startDemo() {
  if(state.frames.size&&!isDemoSession()){alertCamera('Start a new session to try the synthetic demo.');return;}
  stopCamera();
  state.demo = true;
  demoStart = performance.now();
  tracker.reset();
  gatePassSince = null;
  alertCamera('');
  updateCamera();
}

function clearPending() {
  if (state.pending) {
    URL.revokeObjectURL(state.pending.url);
    if (state.pending.rectifiedUrl) URL.revokeObjectURL(state.pending.rectifiedUrl);
    state.pending = null;
  }
  preview.removeAttribute('src');
  $('angleConfirm').checked = false;
  $('acceptBtn').disabled = true;
  gatePassSince = null;
  updateCamera();
}

function chooseStage(i) {
  if (captureLock.isBusy()) {
    $('cvStatus').innerHTML = '<strong>Capture in progress.</strong> ' +
      'Wait for it to finish before changing position, so the frame ' +
      'cannot be assigned to the wrong slot.';
    return;
  }
  if (state.pending && !confirm('Discard this unsaved frame?')) return;
  clearPending();
  state.mode='manual';
  state.index = i;
  tracker.reset();
  demoStart = performance.now();
  update();
}

// Whole-frame heuristics from GPT v0.1, kept as a secondary signal.
function captureMetrics(canvas) {
  const sample = document.createElement('canvas');
  const ratio = Math.min(1, 260 / Math.max(canvas.width, canvas.height));
  sample.width = Math.max(1, Math.round(canvas.width * ratio));
  sample.height = Math.max(1, Math.round(canvas.height * ratio));
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
  const data = ctx.getImageData(0, 0, sample.width, sample.height).data;
  const w = sample.width, h = sample.height;
  let sum = 0, dark = 0, bright = 0;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < gray.length; i++) {
    const j = i * 4;
    const g = 0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2];
    gray[i] = g; sum += g;
    if (g < 16) dark++;
    if (g > 247) bright++;
  }
  let lsum = 0, lsq = 0, k = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const l = gray[i] * 4 - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
    lsum += l; lsq += l * l; k++;
  }
  const focus = k ? lsq / k - Math.pow(lsum / k, 2) : 0;
  return {
    width: canvas.width, height: canvas.height,
    mean_luminance: Math.round(sum / gray.length * 10) / 10,
    dark_percent: Math.round(dark / gray.length * 1000) / 10,
    bright_percent: Math.round(bright / gray.length * 1000) / 10,
    focus_variance: Math.round(focus * 10) / 10
  };
}

function showQuality(m, cv) {
  const q = $('quality'); q.replaceChildren();
  const rows = [
    ['Resolution', m.width + ' × ' + m.height, Math.min(m.width, m.height) < 720],
    ['Exposure observation',
      m.mean_luminance < 38 ? 'Dark frame' :
      m.bright_percent > 30 ? 'High highlight clipping' : 'No gross exposure warning',
      m.mean_luminance < 38 || m.bright_percent > 30],
    ['Focus observation',
      m.focus_variance < 18 ? 'Low image detail · check focus' : 'Image detail detected',
      m.focus_variance < 18]
  ];
  if (cv && cv.cornersFull) {
    rows.push(['Card corners', hasTrustedGeometry(cv) ? '4 automatic corners found' : 'Automatic corners uncertain; check manually', !hasTrustedGeometry(cv)]);
    rows.push(['Relative orientation (uncalibrated)',
      'tiltX ' + cv.orientation.tiltX.toFixed(3) +
      ', tiltY ' + cv.orientation.tiltY.toFixed(3) +
      ', roll ' + (cv.orientation.rollDeg / 90).toFixed(3) + ' relative units', false]);
    rows.push(['In-card blur / glare',
      'blur variance ' + Math.round(cv.quality.blurVariance) +
      ', glare ' + (cv.quality.glareFrac * 100).toFixed(1) + '%',
      cv.quality.glareFrac > 0.06]);
    rows.push(['Capture gate', cv.gate.pass ? 'Passed' : 'Manual capture: ' + cv.gate.reasons.join(', '), !cv.gate.pass]);
    if (cv.content) {
      rows.push(['Print content',
        cv.content.blankSuspect ? 'Blank or near-uniform, no print detected' :
        cv.content.innerFrameSuspect ? 'Possible inner frame, outer border may be cropped' :
        'Print content detected',
        cv.content.blankSuspect || cv.content.innerFrameSuspect]);
    }
    if (cv.reliability) {
      rows.push(['Reliability', cv.reliability.reliable ? 'Reliable' :
        'Abstain: ' + cv.reliability.reasons.join(', '), !cv.reliability.reliable]);
    }
  } else {
    rows.push(['Card corners', 'Not detected. Check background contrast and framing.', true]);
  }
  rows.forEach(([title, val, warn]) => {
    const r = document.createElement('div'); r.className = 'quality-row';
    const a = document.createElement('span'); a.textContent = title;
    const b = document.createElement('strong');
    b.className = warn ? 'warn' : 'ok'; b.textContent = val;
    r.append(a, b); q.append(r);
  });
  const note = document.createElement('div');
  note.className = 'fine';
  note.textContent = 'Pose and quality are estimates from detected corners. Verify card sharpness, glare and position yourself.';
  q.append(note);
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => b ? resolve(b) : reject(Error('Could not encode image.')), type, quality));
}

// Run the CV detector once on a full-size canvas (import path).
function analyzeCanvas(canvas, stageId, synthetic=false) {
  const detectH = Math.max(1, Math.round(DETECT_W * canvas.height / canvas.width));
  const dc = document.createElement('canvas');
  dc.width = DETECT_W; dc.height = detectH;
  const dctx = dc.getContext('2d', { willReadFrequently: true });
  dctx.drawImage(canvas, 0, 0, DETECT_W, detectH);
  const img = dctx.getImageData(0, 0, DETECT_W, detectH);
  const t0 = performance.now();
  const det = core.detectCard(img.data, DETECT_W, detectH);
  const draft = !synthetic ? guideCore.acquireProposal(img.data,DETECT_W,detectH) : null;
  const ms = performance.now() - t0;
  if (!det) return null;
  const orient = core.orientation(det.corners);
  const quality = core.qualityMetrics(img.data, det.gray, DETECT_W, detectH, det.corners);
  const sx = canvas.width / DETECT_W, sy = canvas.height / detectH;
  const reliability=core.assessReliability(det,0,quality);
  if(!synthetic&&!boundariesAgree(det.corners,draft?.p,DETECT_W,detectH)){
    reliability.reasons.push(draft?'detector disagreement; verify corners':'boundary verification unavailable');
    reliability.reliable=false;reliability.state='abstain';
  }
  return {
    cornersDetect: det.corners,
    cornersFull: det.corners.map(c => [c[0] * sx, c[1] * sy]),
    detectSize: { width: DETECT_W, height: detectH },
    sourceSize: { width: canvas.width, height: canvas.height },
    score: det.score,
    plane: det.plane,
    orientation: orient,
    quality,
    jitterPx: null,
    detectMs: ms,
    content: det.content,
    holderSuspect: det.holderSuspect,
    gate: core.slotGate(core.SLOTS.find(s => s.id === (stageId || current().id)), orient, quality, 0),
    reliability,
    draftFull: draft ? draft.p.map(c=>[c[0]*sx,c[1]*sy]) : null,
    independentBoundaryAgreement: synthetic ? null : boundariesAgree(det.corners,draft?.p,DETECT_W,detectH)
  };
}

async function makeRectified(canvas, cv) {
  if (!cv || !cv.cornersFull) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const warped = core.warpQuad(img.data, canvas.width, canvas.height, cv.cornersFull, 315, 440);
  if (!warped) return null;
  const rc = document.createElement('canvas');
  rc.width = 315; rc.height = 440;
  rc.getContext('2d').putImageData(new ImageData(warped, 315, 440), 0, 0);
  return canvasBlob(rc, 'image/png');
}

/*
 * Pending frame. blob is the stored original:
 * - import: the untouched file bytes (originalBytesPreserved true)
 * - camera/demo: a JPEG encode of the camera frame, labeled as such.
 *   Browsers do not expose raw sensor files through getUserMedia.
 */
async function makePending(opts) {
  const { blob, analysisCanvas, method, originalBytesPreserved, originalFileName, auto, frameId, capturedAt, stageId, transactionId } = opts;
  const metrics = captureMetrics(analysisCanvas);
  const cv = opts.cv !== undefined ? opts.cv : analyzeCanvas(analysisCanvas, stageId);
  // An abstaining detector is useful diagnostics, not an authorized crop.
  // Only use a trusted geometry or a user's explicitly applied corner set.
  const geometryTrusted = hasTrustedGeometry(cv);
  const rectifiedBlob = geometryTrusted ? await makeRectified(analysisCanvas, cv) : null;
  clearPending();
  state.pending = {
    blob,
    url: URL.createObjectURL(blob),
    rectifiedBlob,
    rectifiedSource: rectifiedBlob ? 'automatic_detection' : null,
    manualCorners: null,
    analysisCanvas,
    rectifiedUrl: rectifiedBlob ? URL.createObjectURL(rectifiedBlob) : null,
    metrics,
    cv,
    method,
    originalBytesPreserved,
    originalFileName: originalFileName || null,
    auto: !!auto,
    frameId: frameId != null ? frameId : null,
    capturedAt: capturedAt || new Date().toISOString(),
    // Slot comes from the capture transaction token, frozen at start.
    // Never read current() here: async completion must not follow UI
    // navigation to a different slot (v3.9 transaction lock).
    stage: stageId || current().id,
    transactionId: transactionId != null ? transactionId : null
  };
  preview.src = state.pending.url;
  showQuality(metrics, cv);
  updateCamera();
  prepareCornerReview();
  if (navigator.vibrate) navigator.vibrate(30);
}

async function capture(auto) {
  const isDemo = state.demo;
  if (!isDemo && (!state.stream || video.readyState < 2)) {
    alertCamera('Wait for the camera preview before capturing.');
    return;
  }
  // v3.9 transaction lock: slot frozen in the token now. A second
  // capture (double tap, auto during manual, manual during auto) is
  // blocked and dropped, never queued under a stale slot label.
  const txn = captureLock.tryBegin({
    slotId: current().id,
    source: auto ? 'auto' : 'manual',
    startedAt: new Date().toISOString()
  });
  if (!txn) {
    $('cvStatus').innerHTML = '<strong>Capture already in progress.</strong> ' +
      'Overlapping capture blocked.';
    return;
  }
  $('captureBtn').disabled = true;
  try {
    // Same-frame snapshot (v3.8 sync fix): draw the source once, in this
    // tick, then run detection on that exact canvas. The stored image,
    // corners, quality, content and rectified derivative all derive from
    // this one snapshot, tagged with one frame_id. Previously capture
    // reused lastCV from an earlier live-loop frame while encoding a
    // newer video frame, so image and metadata could disagree.
    const src = isDemo ? demoCanvas : video;
    const w = isDemo ? demoCanvas.width : video.videoWidth;
    const h = isDemo ? demoCanvas.height : video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(src, 0, 0, w, h);
    const frameId = ++frameCounter;
    const capturedAt = new Date().toISOString();
    const cv = analyzeCanvas(canvas, txn.slotId, isDemo);
    if (cv) { cv.frameId = frameId; cv.capturedAt = capturedAt; }
    if (auto) {
      // Auto capture re-validates the actual snapshot, not the live-loop
      // frame that passed the gate. If this frame is unreliable, abort
      // with no pending frame instead of saving questionable data.
      const gateOk = cv && cv.gate.pass;
      const reliable = cv && cv.reliability && cv.reliability.reliable;
      if (!gateOk || !reliable) {
        gatePassSince = null;
        $('cvStatus').innerHTML = '<strong>Auto capture skipped:</strong> ' +
          (!cv ? 'no card detected in capture frame.' :
            cv.reliability.reasons.concat(cv.gate.reasons).join(', ') + '.') +
          ' Manual shutter still works.';
        return;
      }
    }
    // Encode from the snapshot canvas. Encoding is async, but the canvas
    // is never redrawn, so bytes still represent frame_id's frame.
    const blob = await canvasBlob(canvas, 'image/jpeg', 0.95);
    await makePending({
      blob,
      analysisCanvas: canvas,
      method: isDemo ? 'synthetic-demo' : 'camera',
      originalBytesPreserved: false,
      auto,
      cv,
      frameId,
      capturedAt,
      stageId: txn.slotId,
      transactionId: txn.transactionId
    });
    alertCamera('');
  } catch (e) {
    alertCamera(e.message);
  } finally {
    captureLock.end(txn);
    $('captureBtn').disabled = false;
  }
}

async function importPhoto(file) {
  if (!file) return;
  state.mode='manual';updateSweepUI();
  const txn = captureLock.tryBegin({
    slotId: current().id,
    source: 'import',
    startedAt: new Date().toISOString()
  });
  if (!txn) {
    $('cvStatus').innerHTML = '<strong>Capture already in progress.</strong> ' +
      'Import blocked until it finishes.';
    $('fileInput').value = '';
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    // Store the original file itself, byte for byte. The canvas copy is
    // used only for metrics, detection and the rectified derivative.
    const frameId = ++frameCounter;
    const capturedAt = new Date().toISOString();
    const cv = analyzeCanvas(canvas, txn.slotId);
    if (cv) { cv.frameId = frameId; cv.capturedAt = capturedAt; }
    await makePending({
      blob: file,
      analysisCanvas: canvas,
      method: 'file',
      originalBytesPreserved: true,
      originalFileName: file.name,
      cv,
      frameId,
      capturedAt,
      stageId: txn.slotId,
      transactionId: txn.transactionId
    });
    alertCamera('');
  } catch (e) {
    alertCamera('Could not read this image. Try a JPEG, PNG or WebP photo.');
  } finally {
    captureLock.end(txn);
    URL.revokeObjectURL(url);
    $('fileInput').value = '';
  }
}

// ---------- captured-photo corner correction ----------
let editPoints = null;
function hasTrustedGeometry(cv) {
  // Crop only when the detector actually trusts the boundary. Blur/glare
  // are still reported separately, and never bypass the automatic gate.
  return !!(cv && cv.cornersFull && cv.reliability &&
    !liveGeometryIssue(cv.reliability.reasons) &&
    cv.cornersFull.every(p => p[0] >= 0 && p[1] >= 0 &&
      p[0] < cv.sourceSize.width && p[1] < cv.sourceSize.height));
}
function refineFullPhoto(canvas,points) {
  if(!validManualCorners(points,canvas.width,canvas.height))return null;
  // Read directly from the immutable captured canvas, not live video or a
  // warped derivative. Limit huge imports to preserve mobile memory.
  if(canvas.width*canvas.height>18000000)return points;
  try{
    const rgba=canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,canvas.width,canvas.height).data;
    const r=guideCore.refineQuad(rgba,canvas.width,canvas.height,points,
      {radius:Math.max(5,Math.round(Math.min(canvas.width,canvas.height)*.018))});
    if(r&&validManualCorners(r.p,canvas.width,canvas.height))return r.p;
  }catch(e){}
  return points;
}
function proposeManualCorners(frame) {
  const canvas=frame.analysisCanvas;
  let points=frame.cv?.draftFull;
  if(!points){
    const scale=Math.min(1,320/Math.min(canvas.width,canvas.height),580/Math.max(canvas.width,canvas.height));
    const dc=document.createElement('canvas');
    dc.width=Math.max(1,Math.round(canvas.width*scale));dc.height=Math.max(1,Math.round(canvas.height*scale));
    const ctx=dc.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(canvas,0,0,dc.width,dc.height);
    const draft=guideCore.acquireProposal(ctx.getImageData(0,0,dc.width,dc.height).data,dc.width,dc.height);
    points=draft&&draft.p.map(p=>[p[0]*canvas.width/dc.width,p[1]*canvas.height/dc.height]);
  }
  return refineFullPhoto(canvas,points);
}
function defaultCorners(frame) {
  const {width:w,height:h} = frame.analysisCanvas;
  const ch = Math.min(h * .90, w * .90 / core.CARD_ASPECT);
  const cw = ch * core.CARD_ASPECT;
  return [[(w-cw)/2,(h-ch)/2],[(w+cw)/2,(h-ch)/2],[(w+cw)/2,(h+ch)/2],[(w-cw)/2,(h+ch)/2]];
}
function validManualCorners(points, w, h) {
  if (!points || points.length !== 4 || points.some(p => p.length !== 2 ||
      !p.every(Number.isFinite) || p[0]<0 || p[1]<0 || p[0]>=w || p[1]>=h)) return false;
  let sum = 0;
  for (let i=0;i<4;i++) {
    const a=points[i],b=points[(i+1)%4],c=points[(i+2)%4];
    if (Math.hypot(b[0]-a[0], b[1]-a[1]) < Math.min(w,h)*.025) return false;
    if ((b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]) <= 0) return false;
    sum += a[0]*b[1]-a[1]*b[0];
  }
  return sum/2 >= w*h*.025;
}
function updateAcceptText() {
  $('acceptBtn').textContent = state.pending && state.pending.rectifiedBlob ? 'Save & continue →' : 'Save photo only →';
}
function closeCornerEditor() {
  editPoints = null;
  $('cornerEditor').hidden = true;
  $('cornerLoupe').hidden = true;
  $('cameraBox').dataset.editing = 'false';
  $('cornerEditButtons').hidden = true;
  $('editCornersBtn').hidden = false;
  clearOverlay();
}
function drawCornerEditor() {
  const f = state.pending;
  if (!f || !editPoints) return;
  const {width:w,height:h} = f.analysisCanvas;
  const r = displayedRect(w,h);
  if (!r.w || !r.h) return;
  const canvas = $('overlay');
  canvas.width = Math.round(r.boxW); canvas.height = Math.round(r.boxH);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const points = editPoints.map(p => [r.x+p[0]/w*r.w,r.y+p[1]/h*r.h]);
  const valid = validManualCorners(editPoints,w,h);
  ctx.beginPath(); points.forEach((p,i)=>i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath();
  ctx.strokeStyle = valid ? '#f5d695' : '#ef7777'; ctx.lineWidth=2; ctx.stroke();
  points.forEach((p,i)=>{
    const button=$('corner'+i);
    button.style.left=p[0]+'px';button.style.top=p[1]+'px';
  });
  $('applyCornersBtn').disabled = !valid;
}
function openCornerEditor(reset=false) {
  const f=state.pending;
  if (!f || !f.analysisCanvas) return;
  editPoints = (reset ? defaultCorners(f) : f.manualCorners || f.guidedDraft || (hasTrustedGeometry(f.cv) ? f.cv.cornersFull : defaultCorners(f))).map(p=>p.slice());
  $('cornerEditor').hidden=false;
  $('cameraBox').dataset.editing='true';
  $('cornerEditButtons').hidden=false;
  $('editCornersBtn').hidden=true;
  $('cornerNotice').textContent=f.guidedDraft||f.manualCorners||hasTrustedGeometry(f.cv) ? 'Check the suggested outline. Drag any dot to the real corner, then tap Use corners.' : 'No reliable outline. Place each gold dot on the real corner, then tap Use corners.';
  drawCornerEditor();
}
function prepareCornerReview() {
  closeCornerEditor();
  const f=state.pending;
  $('confirmTitle').textContent='Review photo';
  $('confirmHint').textContent='Check all four corners, sharpness and the requested angle.';
  $('cornerNotice').textContent=f.rectifiedBlob ? 'Automatic outline found. Adjust corners if needed.' : 'Automatic corners not verified. Set them manually, or save the original without a crop.';
  updateAcceptText();
  if (!f.rectifiedBlob) {
    try { f.guidedDraft=proposeManualCorners(f); } catch(e) { f.guidedDraft=null; }
    openCornerEditor();
  }
  else {
    // Show the automatic outline on the picture when entering review.
    f.guidedDraft=refineFullPhoto(f.analysisCanvas,f.cv.cornersFull);
    editPoints=f.cv.cornersFull.map(p=>p.slice());
    drawCornerEditor(); editPoints=null;
  }
}
async function applyManualCorners() {
  const f=state.pending;
  if (!f || !editPoints || !validManualCorners(editPoints,f.analysisCanvas.width,f.analysisCanvas.height)) return;
  const txn=captureLock.tryBegin({slotId:f.stage,source:'manual-corners',startedAt:new Date().toISOString()});
  if (!txn) return;
  const points=editPoints.map(p=>p.slice());
  $('applyCornersBtn').disabled=true; $('acceptBtn').disabled=true; $('retakeBtn').disabled=true;
  try {
    const blob=await makeRectified(f.analysisCanvas,{cornersFull:points});
    if (!blob) throw Error('Could not apply these corners.');
    if (state.pending!==f) return;
    if (f.rectifiedUrl) URL.revokeObjectURL(f.rectifiedUrl);
    f.rectifiedBlob=blob;f.rectifiedUrl=URL.createObjectURL(blob);f.rectifiedSource='manual_user_confirmed';f.manualCorners=points;
    closeCornerEditor();
    $('cornerNotice').textContent='Manual corners applied. The full original photo is also preserved.';
    updateAcceptText();
  } catch (e) {
    $('cornerNotice').textContent='Could not apply corners. Adjust them or save the original only.';
  } finally {
    captureLock.end(txn);
    $('retakeBtn').disabled=false;
    $('applyCornersBtn').disabled=false;
    $('acceptBtn').disabled=!$('angleConfirm').checked;
  }
}
function moveCorner(i,x,y) {
  if (!editPoints || !state.pending) return;
  const {width:w,height:h}=state.pending.analysisCanvas;
  editPoints[i]=[Math.max(0,Math.min(w-1,x)),Math.max(0,Math.min(h-1,y))];
  drawCornerEditor();
}
function pointAtPointer(e) {
  const box=$('overlay').getBoundingClientRect(), {width:w,height:h}=state.pending.analysisCanvas;
  const r=displayedRect(w,h);
  return [(e.clientX-box.left-r.x)/r.w*w,(e.clientY-box.top-r.y)/r.h*h];
}
function showCornerLoupe(i) {
  const f=state.pending, loupe=$('cornerLoupe');
  if(!f||!editPoints)return;
  const src=f.analysisCanvas,p=editPoints[i],ctx=loupe.getContext('2d');
  const size=Math.max(24,Math.min(src.width,src.height)*.125);
  loupe.hidden=false;
  // Keep the magnifier away from the corner being adjusted.
  loupe.style.left=p[0]>src.width/2?'8px':'auto';
  loupe.style.right=p[0]>src.width/2?'auto':'8px';
  ctx.fillStyle='#111';ctx.fillRect(0,0,120,120);
  ctx.drawImage(src,p[0]-size/2,p[1]-size/2,size,size,0,0,120,120);
  ctx.strokeStyle='#f5d695';ctx.lineWidth=1.5;
  ctx.beginPath();ctx.moveTo(60,44);ctx.lineTo(60,76);ctx.moveTo(44,60);ctx.lineTo(76,60);ctx.stroke();
}
for(let i=0;i<4;i++) {
  const el=$('corner'+i);
  let offset=null;
  el.onpointerdown=e=>{
    if(!editPoints||!state.pending)return;
    const p=pointAtPointer(e);offset=[editPoints[i][0]-p[0],editPoints[i][1]-p[1]];
    el.setPointerCapture(e.pointerId);e.preventDefault();showCornerLoupe(i);
  };
  el.onpointermove=e=>{
    if(!offset||!el.hasPointerCapture(e.pointerId)||!editPoints||!state.pending)return;
    const p=pointAtPointer(e);moveCorner(i,p[0]+offset[0],p[1]+offset[1]);showCornerLoupe(i);
  };
  el.onpointerup=el.onpointercancel=el.onlostpointercapture=()=>{offset=null;$('cornerLoupe').hidden=true;};
  el.onkeydown=e=>{
    if(!editPoints)return;
    const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(!dir)return;e.preventDefault();const step=e.shiftKey?10:2;
    moveCorner(i,editPoints[i][0]+dir[0]*step,editPoints[i][1]+dir[1]*step);
  };
}
$('editCornersBtn').onclick=()=>openCornerEditor();
$('resetCornersBtn').onclick=()=>openCornerEditor(true);
$('applyCornersBtn').onclick=applyManualCorners;
window.addEventListener('resize',()=>{ if(editPoints) drawCornerEditor(); });
preview.addEventListener('load',()=>{ if(editPoints) drawCornerEditor(); });

function accept() {
  if (!state.pending || !$('angleConfirm').checked || captureLock.isBusy()) return;
  if (editPoints && state.pending.rectifiedBlob && !confirm('Save using the previously applied corners? Tap Use corners first to apply your current edits.')) return;
  // Save under the transaction slot frozen at capture start, even if
  // UI state moved during async processing.
  const pendingStage = state.pending.stage;
  const old = state.frames.get(pendingStage);
  if (old) {
    URL.revokeObjectURL(old.url);
    if (old.rectifiedUrl) URL.revokeObjectURL(old.rectifiedUrl);
  }
  const frame = state.pending;
  closeCornerEditor();
  frame.angle_confirmed_manually = true;
  delete frame.guidedDraft;
  delete frame.analysisCanvas; // retained only while editing, not for all saved views
  state.frames.set(pendingStage, frame);
  state.pending = null;
  preview.removeAttribute('src');
  $('angleConfirm').checked = false;
  $('acceptBtn').disabled = true;
  tracker.reset();
  demoStart = performance.now();
  const pendingIndex = stages.findIndex(s => s.id === pendingStage);
  const next = stages.findIndex((s, i) => i > pendingIndex && !state.frames.has(s.id));
  const missing = stages.findIndex(s => !state.frames.has(s.id));
  if (next !== -1) state.index = next;
  else if (missing !== -1) state.index = missing;
  else { showReview(); return; }
  update();
  updateCamera();
  if (navigator.vibrate) navigator.vibrate([40, 30, 40]);
}

// Re-open original saved bytes to measure image evidence, independently of
// live capture. A report is not a condition grade; calibration is absent.
const evaluationCore=window.AtlasEvaluation,conditionCore=window.AtlasCondition;
let evaluationRun=0,evaluationCache=null;
function evaluationSignature(){return state.sessionId+'|'+Array.from(state.frames,([id,f])=>id+':'+f.frameId+':'+f.blob.size).sort().join('|')}
async function decodeEvaluationFrame(id,f){
 let image=null;
 try{
  if(typeof createImageBitmap==='function'){try{image=await createImageBitmap(f.blob)}catch(e){}}
  if(!image){image=new Image();image.src=f.url;await image.decode()}
  const iw=image.width||image.naturalWidth,ih=image.height||image.naturalHeight;
  const scale=Math.min(1,320/iw,560/ih),w=Math.max(1,Math.round(iw*scale)),h=Math.max(1,Math.round(ih*scale));
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
  const source=f.manualCorners?{width:f.metrics.width,height:f.metrics.height}:f.cv?.sourceSize||f.evaluationSeed?.sourceSize;
  const corners=f.manualCorners||f.cv?.cornersFull||f.evaluationSeed?.cornersFull;
  // Never use a seed associated with different source dimensions.
  const compatible=source&&source.width===iw&&source.height===ih&&corners;
  const quad=compatible?corners.map(p=>[p[0]*w/iw,p[1]*h/ih]):null;
  const result=evaluationCore.evaluatePixels(id,ctx.getImageData(0,0,w,h).data,w,h,quad,core,guideCore,!!f.manualCorners);
  // Measurement needs much more spatial detail than live tracking. Cap long
  // dimension at 1920 to avoid unbounded mobile memory use.
  const ratio=Math.min(1,1920/Math.max(iw,ih)),mw=Math.max(1,Math.round(iw*ratio)),mh=Math.max(1,Math.round(ih*ratio));
  c.width=mw;c.height=mh;const full=c.getContext('2d',{willReadFrequently:true});full.drawImage(image,0,0,mw,mh);
  const seed=compatible?corners.map(p=>[p[0]*mw/iw,p[1]*mh/ih]):null;
  try{result.condition=conditionCore.measureFrame(id,full.getImageData(0,0,mw,mh).data,mw,mh,seed)}
  catch(e){result.condition={id,status:'unavailable',reason:'condition analysis failed',centering:null,edges:[],corners:[],surface:[]}}
  c.width=1;c.height=1;
  return result;
 }catch(e){return {id,decoded:false,outline:'unavailable',detail:false,lighting:'unknown',quality:null}}
 finally{image?.close?.()}
}
function renderEvaluation(r){
 $('evaluationStatus').textContent=r.saved===10?'Evaluation complete':'Partial evaluation complete';
 $('evaluationCoverage').textContent=r.coverage_percent+'% coverage';
 $('evaluationProgress').style.width='100%';
 const condition=r.condition_measurements,front=condition.front,back=condition.back,fc=front.centering,bc=back.centering;
 const measured=[fc,bc].filter(c=>c.status==='measured').length;
 $('gradeStatus').textContent='CONDITION MEASUREMENTS';
 $('gradeResult').textContent=measured?'Measurements ready':'Measurement incomplete';
 $('evaluationNotice').textContent='Overall grade: not scored. '+(measured?'Measured printed margins from multiple views. ':'No consistent paired printed and physical outlines. ')+'The overall numerical grade requires front reference measurement and calibrated defect scoring.';
 const format=v=>Math.round(v);
 $('frontMeasureStatus').textContent=fc.status==='measured'?fc.views+' views':'Reference needed';
 $('frontMeasureText').textContent=fc.status==='measured'?format(fc.left)+' / '+format(fc.right)+' L/R · '+format(fc.top)+' / '+format(fc.bottom)+' T/B':'No consistent printed frame; full-art designs require a card-specific reference.';
 $('backMeasureStatus').textContent=bc.status==='measured'?bc.views+' views':'Unmeasured';
 $('backMeasureRatios').hidden=bc.status!=='measured';
 if(bc.status==='measured'){
  $('backLR').textContent=format(bc.left)+' / '+format(bc.right);$('backTB').textContent=format(bc.top)+' / '+format(bc.bottom);
  $('backLRBar').style.width=bc.left+'%';$('backTBBar').style.width=bc.top+'%';
 }
 $('backMeasureText').textContent=bc.status==='measured'?'View-to-view spread: '+bc.left_range.toFixed(1)+' pp horizontal · '+bc.top_range.toFixed(1)+' pp vertical.':'No consistent paired border measurement.';
 $('centeringMeasurements').hidden=false;
 const corners=front.corner_windows_observed+back.corner_windows_observed,edges=front.edge_windows_observed+back.edge_windows_observed,surface=front.surface_regions_observed+back.surface_regions_observed;
 const cornerFlags=front.corner_flags.length+back.corner_flags.length,edgeFlags=front.edge_flags.length+back.edge_flags.length;
 $('resultCentering').textContent=measured+'/2 sides measured';
 $('resultCenteringDetail').textContent='Printed-frame balance, not a graded subscore.';
 $('resultCorners').textContent=corners+'/8 regions observed';
 $('resultCornerDetail').textContent=cornerFlags+' repeatable bright signal'+(cornerFlags===1?'':'s')+' · no defect verdict';
 $('resultEdges').textContent=edges+'/64 windows supported';
 $('resultEdgeDetail').textContent=edgeFlags+' repeatable line deviation'+(edgeFlags===1?'':'s')+' · no defect verdict';
 $('resultSurface').textContent=surface+'/18 regions observable';
 $('resultLighting').textContent='Estimated regions; scratches and dents not classified.';
 const flags=[...front.corner_flags.map(x=>'Front '+x.corner+': '+x.reason),...back.corner_flags.map(x=>'Back '+x.corner+': '+x.reason),...front.edge_flags.map(x=>'Front '+x.edge+' segment '+x.segment+': '+x.reason),...back.edge_flags.map(x=>'Back '+x.edge+' segment '+x.segment+': '+x.reason)];
 $('measurementObservations').textContent=(flags.length?flags.join(' · '):'No repeatable corner or edge candidate flags in the supported regions.')+' '+(surface<18?'Some surface regions lack two usable views. ':'')+'Printed-frame measurement is not a condition grade.';
 $('measurementDetails').hidden=false;
 $('evaluationFindings').hidden=false;
}
async function evaluateScan(){
 const token=++evaluationRun,signature=evaluationSignature(),frames=Array.from(state.frames);
 if(evaluationCache?.signature===signature){renderEvaluation(evaluationCache.report);return}
 $('evaluationStatus').textContent='Analyzing scan…';
 $('evaluationCoverage').textContent='0/'+frames.length+' checked';
 $('evaluationProgress').style.width='0%';$('gradeStatus').textContent='CHECKING EVIDENCE';$('gradeResult').textContent='Evaluating…';
 $('evaluationNotice').textContent='Atlas is checking the original scan images on this device.';
 $('evaluationFindings').hidden=true;$('centeringMeasurements').hidden=true;$('measurementDetails').hidden=true;
 const findings=[];
 for(const [id,f] of frames){
  await new Promise(resolve=>setTimeout(resolve,0));
  if(token!==evaluationRun||$('reviewScreen').hidden)return;
  findings.push(await decodeEvaluationFrame(id,f));
  if(token!==evaluationRun||$('reviewScreen').hidden)return;
  $('evaluationCoverage').textContent=findings.length+'/'+frames.length+' checked';
  $('evaluationProgress').style.width=Math.round(findings.length/frames.length*100)+'%';
 }
 if(token!==evaluationRun||signature!==evaluationSignature())return;
 const report=evaluationCore.summarize(frames.map(([id])=>id),findings);
 report.condition_measurements=conditionCore.summarize(findings.map(f=>f.condition).filter(Boolean));
 evaluationCache={signature,report};renderEvaluation(report);
}

function showReview() {
  if (captureLock.isBusy()) {
    $('cvStatus').innerHTML = '<strong>Capture in progress.</strong> ' +
      'Wait for it to finish before reviewing.';
    return;
  }
  if (state.pending && !confirm('Discard this unsaved frame?')) return;
  if ($('progressDialog').open) $('progressDialog').close();
  clearPending();
  stopCamera();
  state.demo = false;
  setHidden('homeScreen', true);
  $('atlasApp').classList.remove('home-mode');
  setHidden('homeBtn', false);
  setHidden('scanScreen', true);
  setHidden('reviewScreen', false);
  $('atlasApp').classList.remove('immersive');
  const continuous=sweepSession();
  $('reviewTitle').textContent='Card evaluation.';
  $('reviewDesc').textContent=(isDemoSession()?'Synthetic demo · ':Array.from(state.frames.values()).some(f=>f.importSource)?'Imported scan · ':'')+(state.frames.size===10?'Front and back captured.':state.frames.size+' of 10 evidence views collected · partial scan.');
  $('backBtn').hidden=state.frames.size===10;
  $('reviewEvidence').open=false;
  updateGradeReview();
  const grid = $('reviewGrid'); grid.replaceChildren();
  ['front', 'back'].forEach(side => {
    const section = document.createElement('section'); section.className = 'review-side';
    const header = document.createElement('div'); header.className = 'review-side-header';
    const title = document.createElement('h2'); title.textContent = side === 'front' ? 'Front side' : 'Back side';
    const count = document.createElement('span');
    count.textContent = continuous?Math.round(sweepCore.progress(coveredOn(side))*100)+'% coverage':stages.filter(s => s.side === side && state.frames.has(s.id)).length + ' views saved';
    header.append(title, count);
    const row = document.createElement('div'); row.className = 'review-side-grid';
    stages.forEach((s, i) => {
      if (s.side !== side) return;
      const f = state.frames.get(s.id);
      if(continuous&&!f)return;
      const b = document.createElement('button');
      b.className = 'review-card'; b.type = 'button';
      b.setAttribute('aria-label', (f ? 'View ' : 'Capture ') + stageLabel(s));
      const t = document.createElement('div'); t.className = 'thumb';
      if (f) {
        const img = document.createElement('img');
        img.src = f.rectifiedUrl || f.url; img.alt = stageLabel(s); t.append(img);
      } else {
        t.classList.add('missing');
        const placeholder = document.createElement('span'); placeholder.textContent = 'Not captured'; t.append(placeholder);
      }
      const c = document.createElement('div'); c.className = 'caption';
      const name = document.createElement('strong'); name.textContent = s.name;
      const tag = document.createElement('span');
      tag.textContent = f ? (f.acquisition==='continuous_sweep'?'Sweep sample':'Saved · view') : 'Capture view';
      if (f) tag.className = 'saved';
      c.append(name, tag); b.append(t, c);
      b.onclick = () => { if (f) openImageViewer(s, i, f); else { state.mode='manual'; state.index = i; showScan(); } };
      row.append(b);
    });
    if(continuous&&coveredOn(side).size===0){const empty=document.createElement('p');empty.textContent='No scan images collected.';empty.className='muted';row.append(empty);}
    section.append(header, row); grid.append(section);
  });
  $('exportBtn').disabled = state.frames.size === 0;
  window.scrollTo({ top: 0, behavior: 'instant' });
  requestAnimationFrame(()=>{if(!$('reviewScreen').hidden){$('reviewTitle').focus?.({preventScroll:true});window.scrollTo(0,0);}});
  evaluateScan();
}

// Local-only saved frame viewer. Never changes the image or its metadata.
function openImageViewer(s, i, frame) {
  const dialog = $('imageDialog'), img = $('imageDetail'), viewport = $('imageViewport');
  $('imageTitle').textContent = stageLabel(s);
  $('imageObservation').textContent = (frame.manualCorners ? 'Four corners set manually.' : frame.rectifiedSource === 'automatic_detection' ? 'Automatic corners accepted.' : frame.acquisition==='continuous_sweep'?'Continuous-scan candidate; not manually verified.':'Original photo only; no verified crop.') +
    ' Original and rectified images are capture evidence, not grading results.';
  const zoom = (on) => {
    viewport.classList.toggle('zoomed', on);
    $('imageZoom').setAttribute('aria-pressed', String(on));
    $('imageZoom').textContent = on ? 'Fit image' : 'Zoom';
    viewport.scrollTo(0, 0);
  };
  const display = (rectified) => {
    img.src = rectified && frame.rectifiedUrl ? frame.rectifiedUrl : frame.url;
    img.alt = stageLabel(s) + (rectified ? ' · rectified derivative' : ' · original capture');
    $('imageOriginal').setAttribute('aria-pressed', String(!rectified));
    $('imageRectified').setAttribute('aria-pressed', String(rectified));
    zoom(false);
  };
  $('imageRectified').disabled = !frame.rectifiedUrl;
  $('imageOriginal').onclick = () => display(false);
  $('imageRectified').onclick = () => display(true);
  $('imageZoom').onclick = () => zoom(!viewport.classList.contains('zoomed'));
  $('imageRetake').onclick = () => { dialog.close(); state.mode='manual'; state.index = i; showScan(); };
  display(false); dialog.showModal();
}
$('closeImage').onclick = () => $('imageDialog').close();
$('imageDialog').addEventListener('close', () => $('imageDetail').removeAttribute('src'));

function showScan() {
  evaluationRun++;
  setHidden('homeScreen', true);
  $('atlasApp').classList.remove('home-mode');
  setHidden('homeBtn', false);
  setHidden('reviewScreen', true);
  setHidden('scanScreen', false);
  update();
  updateCamera();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// UI navigation only. Returning home retains saved captures and stops the camera.
function isDemoSession() {
  return state.frames.size > 0 && Array.from(state.frames.values()).every(f => f.method === 'synthetic-demo');
}
function showHome() {
  if (state.starting || captureLock.isBusy()) {
    alertCamera('Please wait for the current camera or capture action to finish.');
    return;
  }
  if (state.pending && !confirm('Discard this unsaved frame? Your saved views will stay.')) return;
  evaluationRun++;
  clearPending();
  state.demo = false;
  stopCamera();
  const n = state.frames.size;
  const done=n===10||(sweepState.finished.front&&sweepState.finished.back);
  $('homeTitle').textContent = done ? (n===10?'Scan complete.':'Review your scan.') : n > 0 ? 'Continue your scan.' : 'Let’s get grails.';
  $('homeSubtitle').textContent = n ? 'Scan evidence saved on your device' : 'Continuous scan · Front and back';
  $('homeStartBtn').textContent = done ? 'View evaluation' : isDemoSession() ? 'Resume demo' : n > 0 ? 'Resume scan' : 'Start scan';
  setHidden('homeUploadBtn', done || isDemoSession());
  setHidden('homeDemoBtn', n > 0);
  setHidden('homeReviewBtn', n === 0 || done);
  setHidden('scanScreen', true);
  setHidden('reviewScreen', true);
  setHidden('homeBtn', true);
  $('atlasApp').classList.remove('immersive');
  $('atlasApp').classList.add('home-mode');
  setHidden('homeScreen', false);
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function reset() {
  if (captureLock.isBusy()) return;
  if (state.frames.size && !confirm('Start a new scan? Export this one first if you want to keep it.')) return;
  state.frames.forEach(f => {
    URL.revokeObjectURL(f.url);
    if (f.rectifiedUrl) URL.revokeObjectURL(f.rectifiedUrl);
  });
  state.frames.clear();evaluationRun++;evaluationCache=null;
  state.mode='sweep';sweepState.side='front';sweepState.phase='active';sweepState.finished={front:false,back:false};sweepState.used=false;sweepObserver.clear();resetGradeReview();
  perf.reset(); // per-card/session telemetry, never carry samples over
  clearPending();
  state.index = 0;
  state.sessionId = new Date().toISOString().replace(/[:.]/g, '-');
  $('cardName').value = '';
  $('variant').value = '';
  $('researchConsent').checked = false;
  $('rightsConsent').checked = false;
  $('exportStatus').textContent = '';
  showHome();
}

// ---------- live CV loop ----------

function clearOverlay() {
  const overlay = $('overlay');
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, overlay.width, overlay.height);
}

// Displayed rect of an object-fit:contain source inside the camera box.
function displayedRect(srcW, srcH) {
  // The overlay and source share the same inner box, excluding the outer border.
  const box = $('overlay').getBoundingClientRect();
  const cover=$('atlasApp').classList.contains('immersive')&&!state.demo;
  const scale = (cover?Math.max:Math.min)(box.width / srcW, box.height / srcH);
  const w = srcW * scale, h = srcH * scale;
  // Measure the actual controls, including wrapped text and safe-area insets.
  const immersive=$('atlasApp').classList.contains('immersive');
  const top=immersive?$('scanTools').getBoundingClientRect().bottom-box.top:0;
  const bottom=immersive&&!$('sweepPanel').hidden?$('sweepPanel').getBoundingClientRect().top-box.top:box.height;
  const clear=sweepCore.clearViewport(box.width,box.height,top,bottom);
  return { x: (box.width - w) / 2, y: (box.height - h) / 2, w, h, boxW: box.width, boxH: box.height, clear };
}

// Do not accept a card hidden by the preview crop OR by live UI controls.
function visibleInPreview(points,rect,w,h){
 return sweepCore.fitsViewport(points,rect,w,h,rect.clear);
}
// Center the target in the unobstructed camera region, not the whole viewport.
function syncFrameGuide(rect) {
  if (!rect.w || !rect.h) return;
  const c=rect.clear;
  const left=Math.max(c.left,rect.x),right=Math.min(c.right,rect.x+rect.w);
  const top=Math.max(c.top,rect.y),bottom=Math.min(c.bottom,rect.y+rect.h);
  const height=Math.floor(Math.min((bottom-top)*.83,(right-left)*.80/core.CARD_ASPECT));
  if(height<=0)return;
  const guide=$('guideCard'),width=Math.floor(height*core.CARD_ASPECT);
  if (guide.style.width !== width+'px')guide.style.width=width+'px';
  if (guide.style.height !== height+'px')guide.style.height=height+'px';
  const transform='translate('+Math.round((left+right-rect.boxW)/2)+'px,'+Math.round((top+bottom-rect.boxH)/2)+'px)';
  if(guide.style.transform!==transform)guide.style.transform=transform;
  $('cameraBox').dataset.feed = 'ready';
}

function drawDemo(now) {
  const ctx = demoCanvas.getContext('2d');
  const w = demoCanvas.width, h = demoCanvas.height;
  ctx.fillStyle = '#23232c';
  ctx.fillRect(0, 0, w, h);
  // Ease toward the current slot pose, then hold, so the auto gate can fire.
  const slot = slotFor(current());
  const t = (now - demoStart) / 1000;
  const ease = Math.min(1, t / 1.4);
  const tiltX = slot.tiltX * ease;
  const tiltY = slot.tiltY * ease;
  const cardH = h * 0.74, cardW = cardH * core.CARD_ASPECT;
  const cx = w / 2, cy = h / 2;
  const leftH = cardH * (1 + tiltX), rightH = cardH * (1 - tiltX);
  const topW = cardW * (1 + tiltY), botW = cardW * (1 - tiltY);
  const pts = [
    [cx - topW / 2, cy - leftH / 2],
    [cx + topW / 2, cy - rightH / 2],
    [cx + botW / 2, cy + rightH / 2],
    [cx - botW / 2, cy + leftH / 2]
  ];
  function quadPath(scale) {
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = cx + (p[0] - cx) * scale;
      const y = cy + (p[1] - cy) * scale;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
  quadPath(1); ctx.fillStyle = '#c49e34'; ctx.fill();
  quadPath(0.9); ctx.fillStyle = '#181822'; ctx.fill();
  quadPath(0.8);
  const grad = ctx.createLinearGradient(cx - cardW / 2, cy - cardH / 2, cx + cardW / 2, cy + cardH / 2);
  grad.addColorStop(0, '#2c5aa8');
  grad.addColorStop(0.55, '#7fb2e8');
  grad.addColorStop(1, '#1d3a6e');
  ctx.fillStyle = grad; ctx.fill();
  ctx.fillStyle = '#e8e2cd';
  ctx.fillRect(cx - cardW * 0.34, cy + cardH * 0.16, cardW * 0.68, cardH * 0.24);
  ctx.fillStyle = '#46423c';
  for (let i = 0; i < 5; i++) {
    ctx.fillRect(cx - cardW * 0.3, cy + cardH * (0.19 + i * 0.045), cardW * 0.6, 4);
  }
}

// Draw the video pixels ourselves; the native iOS video compositor can
// display a smaller intrinsic image than its CSS box. Both the image and
// the guide now use the exact same measured display rectangle.
function drawLivePreview(src,srcW,srcH,rect) {
  if(!rect.w||!rect.h)return;
  const c=$('liveCanvas'), ratio=Math.min(1,960/Math.max(srcW,srcH));
  const w=Math.max(1,Math.round(srcW*ratio)),h=Math.max(1,Math.round(srcH*ratio));
  if(c.width!==w)c.width=w;
  if(c.height!==h)c.height=h;
  c.style.left=rect.x+'px';c.style.top=rect.y+'px';
  c.style.width=rect.w+'px';c.style.height=rect.h+'px';
  c.getContext('2d').drawImage(src,0,0,w,h);
}
let guidedWorker=null,guidedJob=null,guidedResult=null,guidedSequence=0,guidedLastRequest=-Infinity;
let activeDraft=null,activeSince=0;
function resetGuidedLive(){
  guidedSequence++;guidedResult=null;guidedJob=null;guidedLastRequest=-Infinity;
  activeDraft=null;activeSince=0;previousDraft=null;draftStableFrames=0;
  resetHold();
  if(guidedWorker){guidedWorker.terminate();guidedWorker=null;}
}
function sameCardPixels(a,b,w,h,p){
  // Verify region-local samples. A global scene fingerprint can miss a
  // small moving card inside a large static background.
  if(!a||!b||a.length!==b.length)return false;
  let diff=0,high=0,n=0;
  for(let y=1;y<=9;y++)for(let x=1;x<=7;x++){
    const u=x/8,v=y/10;
    const xx=Math.round((1-v)*((1-u)*p[0][0]+u*p[1][0])+v*((1-u)*p[3][0]+u*p[2][0]));
    const yy=Math.round((1-v)*((1-u)*p[0][1]+u*p[1][1])+v*((1-u)*p[3][1]+u*p[2][1]));
    if(xx<0||yy<0||xx>=w||yy>=h)return false;
    const i=(yy*w+xx)*4,d=(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]))/3;
    diff+=d;high+=d>22;n++;
  }
  return n>0&&diff/n<7&&high/n<.12;
}
function guidedLiveDraft(data,w,h,now){
  if(typeof Worker==='undefined')return null;
  if(!guidedWorker){
    try{
      guidedWorker=new Worker('atlas-guide.js?v=4.9');
      const worker=guidedWorker;
      worker.onmessage=e=>{
        if(guidedWorker!==worker||!guidedJob||e.data.id!==guidedJob.id)return;
        guidedResult={...guidedJob,proposal:e.data.proposal};
        guidedJob=null;
      };
      worker.onerror=()=>{if(guidedWorker===worker)resetGuidedLive();};
    }catch(e){return null;}
  }
  // A hung worker must not stall the scanner indefinitely.
  if(guidedJob&&now-guidedJob.requested>1500){resetGuidedLive();return null;}
  if(!guidedJob&&now-guidedLastRequest>=200){
    guidedLastRequest=now;
    guidedJob={id:++guidedSequence,w,h,data,stage:current().id,requested:now};
    guidedWorker.postMessage({id:guidedJob.id,w,h,data});
  }
  let currentDraft=null;
  const r=guidedResult;guidedResult=null; // consume each worker result at most once
  if(r&&r.stage===current().id&&r.w===w&&r.h===h&&now-r.requested<800){
    if(r.proposal){
      const fit=guideCore.refineQuad(data,w,h,r.proposal.p);
      // Weak local fit is still an estimated only suggestion when the
      // card pixels are unchanged. Never reuse it on a changed frame.
      if((fit&&guideCore.meanCornerDistance(r.proposal.p,fit.p)<Math.min(w,h)*.035)||sameCardPixels(r.data,data,w,h,r.proposal.p)){
        currentDraft=fit||r.proposal;activeSince=now;
      }
    }else{activeDraft=null;}
  }
  if(!currentDraft&&activeDraft&&now-activeSince<900&&activeDraft.w===w&&activeDraft.h===h){
    currentDraft=guideCore.refineQuad(data,w,h,activeDraft.p);
  }
  if(!currentDraft){activeDraft=null;previousDraft=null;draftStableFrames=0;return null;}
  activeDraft={...currentDraft,w,h};
  return currentDraft;
}
let lastAnalyzeAt=-Infinity;
const detectCanvas = document.createElement('canvas');
let cvFrame = 0;

function cvLoop(now) {
  requestAnimationFrame(cvLoop);
  const live = (state.stream && video.readyState >= 2) || state.demo;
  if (!live || state.pending || $('scanScreen').hidden || captureLock.isBusy()) return;
  if (state.demo) drawDemo(now);

  const src = state.demo ? demoCanvas : video;
  const srcW = state.demo ? demoCanvas.width : video.videoWidth;
  const srcH = state.demo ? demoCanvas.height : video.videoHeight;
  if (!srcW || !srcH) return;

  const rect = displayedRect(srcW, srcH);
  drawLivePreview(src,srcW,srcH,rect);
  syncFrameGuide(rect);
  if(sweepMode()&&sweepState.phase!=='active'){clearOverlay();return;}
  // Keep the camera and shutter responsive instead of running CV on every RAF.
  if(now-lastAnalyzeAt<150)return;
  lastAnalyzeAt=now;
  const detectH = Math.max(1, Math.round(DETECT_W * srcH / srcW));
  detectCanvas.width = DETECT_W;
  detectCanvas.height = detectH;
  const dctx = detectCanvas.getContext('2d', { willReadFrequently: true });
  dctx.drawImage(src, 0, 0, DETECT_W, detectH);
  const img = dctx.getImageData(0, 0, DETECT_W, detectH);

  const t0 = performance.now();
  const det = core.detectCard(img.data, DETECT_W, detectH, { prevCorners: tracker.smoothed });
  const ms = performance.now() - t0;
  detectMsAvg = detectMsAvg == null ? ms : detectMsAvg * 0.9 + ms * 0.1;
  perf.recordDetect(ms);
  perf.recordLoopFrame(now);

  const tracked = tracker.update(det ? det.corners : null);
  const orient = det ? core.orientation(det.corners) : null;
  const quality = (det && tracked.corners)
    ? core.qualityMetrics(img.data, det.gray, DETECT_W, detectH, det.corners)
    : null;
  const slot = slotFor(current());
  const gate = core.slotGate(slot, orient, quality, tracked.jitterPx);
  const reliability = core.assessReliability(det, tracked.jitterPx, quality);
  const draft=!state.demo?guidedLiveDraft(img.data,DETECT_W,detectH,now):null;
  const agreed=state.demo || boundariesAgree(det?.corners,draft?.p,DETECT_W,detectH);
  if(!agreed){
    reliability.reasons.push(draft?'detector disagreement; verify corners':'boundary verification unavailable');
    reliability.reliable=false;reliability.state='abstain';
  }
  renderLivePresentation(tracked.corners, quality, gate, reliability, orient);
  const liveFrameId=++frameCounter;
  if (!det || !tracked.corners) {
    lastCV=null;resetHold();clearOverlay();
  }
  lastCV=det&&tracked.corners?{frameId:liveFrameId,cornersDetect:tracked.corners,
    cornersFull:tracked.corners.map(c=>[c[0]*srcW/DETECT_W,c[1]*srcH/detectH]),
    detectSize:{width:DETECT_W,height:detectH},sourceSize:{width:srcW,height:srcH},
    score:det.score,plane:det.plane,orientation:orient,quality,jitterPx:tracked.jitterPx,
    detectMs:ms,content:det.content,holderSuspect:det.holderSuspect,gate,reliability}:null;
  // Draw current-frame guide independently from the conservative crop gate.
  const overlay=$('overlay');overlay.width=Math.round(rect.boxW);overlay.height=Math.round(rect.boxH);
  const octx=overlay.getContext('2d');octx.clearRect(0,0,overlay.width,overlay.height);
  let outline=$('cameraBox').dataset.outline,displayCorners=det?.corners||null;
  if(draft&&outline!=='ready'&&outline!=='candidate'){
    const draftQuality=core.qualityMetrics(img.data,core.rgbaToGray(img.data,DETECT_W,detectH),DETECT_W,detectH,draft.p);
    const content=core.contentMetrics(img.data,DETECT_W,detectH,draft.p);
    // Never suppress obvious blank rectangles by styling them as found cards.
    if(!content.blankSuspect){
      const jitter=previousDraft?guideCore.meanCornerDistance(previousDraft,draft.p):null;
      draftStableFrames=jitter!=null&&jitter<=4?draftStableFrames+1:0;previousDraft=draft.p;
      renderDraft(draft,draftQuality,jitter,DETECT_W,detectH);
      outline='suggested';displayCorners=draft.p;
    }else{previousDraft=null;draftStableFrames=0;}
  }
  if(!state.demo&&!draft&&outline==='guide')setLiveMessage('warn','Finding your card…','Use a contrasting matte background. Manual shutter is available.');
  if (displayCorners && outline !== 'guide') {
    octx.beginPath();
    displayCorners.forEach((c, i) => {
      const x = rect.x + c[0] / DETECT_W * rect.w;
      const y = rect.y + c[1] / detectH * rect.h;
      if (i === 0) octx.moveTo(x, y); else octx.lineTo(x, y);
    });
    octx.closePath();
    octx.strokeStyle = outline === 'ready' ? '#9fe8ae' : '#e5cf9b';
    octx.lineWidth = 2;
    octx.setLineDash(outline === 'ready' ? [] : [6, 5]);
    octx.stroke();
    if (outline === 'ready') {
      octx.fillStyle = octx.strokeStyle;
      displayCorners.forEach(c => {
        octx.beginPath();
        octx.arc(rect.x + c[0] / DETECT_W * rect.w,
                 rect.y + c[1] / detectH * rect.h, 3, 0, Math.PI * 2);
        octx.fill();
      });
    }
  }

  if(sweepMode()){
    resetHold();
    const supported=state.demo?(det?.corners||null):(draft?.p||(agreed?det?.corners:null));
    if(supported&&!state.demo&&!visibleInPreview(supported,rect,DETECT_W,detectH)){
      sweepObserver.clear();cueSweep('obstructed');
    }else{
      if(supported)drawSweepRails(octx,supported,rect,DETECT_W,detectH);
      handleSweepFrame(src,srcW,srcH,img,DETECT_W,detectH,supported,now,state.demo);
    }
  }
  // Auto is still opt-in; a draft alone cannot trigger it. Require current
  // agreement and uninterrupted checks, then re-verify on the frozen frame.
  if (!sweepMode() && gate.pass && reliability.reliable && agreed && $('autoCapture').checked && !captureLock.isBusy()) {
    if(gatePassSince==null||lastGateFrame==null||now-lastGateFrame>350)gatePassSince=now;
    lastGateFrame=now;
    const progress=Math.min(1,(now-gatePassSince)/HOLD_MS);
    $('holdProgress').hidden=false;$('holdProgress').style.setProperty('--hold',Math.round(progress*100)+'%');
    if(progress>=1){resetHold();capture(true);}
  }else{resetHold();}
  cvFrame++;
  if (cvFrame % 5 === 0) {
    const el = $('cvStatus');
    if (!tracked.corners && !draft) {
      el.innerHTML = '<strong>No card corners detected.</strong> ' +
        'Use a contrasting matte background, card out of sleeve, all four corners in frame.';
    } else if (!det) {
      el.textContent='Estimated guide found. Automatic capture remains unavailable; verify corners on the photo.';
    } else {
      el.innerHTML =
        (!reliability.reliable
          ? '<strong>Abstaining from auto capture:</strong> ' + reliability.reasons.join(', ') + '. Manual shutter still works. '
          : gate.pass
          ? ($('autoCapture').checked
            ? '<span class="pass">Gate passed, hold still.</span> '
            : '<span class="pass">Gate passed.</span> Auto capture is off, press the shutter. ')
          : '<strong>' + stageLabel(current()) + ':</strong> ' + gate.reasons.join(', ') + '. ') +
        'relative tiltX ' + orient.tiltX.toFixed(3) + ' (target ' + slot.tiltX.toFixed(2) + '), ' +
        'tiltY ' + orient.tiltY.toFixed(3) + ' (target ' + slot.tiltY.toFixed(2) + '), ' +
        'roll ' + (orient.rollDeg / 90).toFixed(3) + ' relative units (uncalibrated, not physical angles), ' +
        'jitter ' + (tracked.jitterPx == null ? '-' : tracked.jitterPx.toFixed(2)) + ' px, ' +
        'blur var ' + (quality ? Math.round(quality.blurVariance) : '-') + ', ' +
        'glare ' + (quality ? (quality.glareFrac * 100).toFixed(1) : '-') + '%, ' +
        'detect ' + detectMsAvg.toFixed(0) + ' ms/frame' +
        (perf.lastFps ? ', live loop ' + perf.lastFps + ' fps.' : '.');
    }
  }
}

// ---------- ZIP export (stored, from GPT v0.1) ----------

// Stored ZIP builder lives in scanner-core.js (zipStoredBytes) so the
// Node end-to-end export test exercises the exact app code path.
function zipStored(entries) {
  return new Blob([core.zipStoredBytes(entries)], { type: 'application/zip' });
}
async function sha(bytes) {
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), v => v.toString(16).padStart(2, '0')).join('');
}

function extensionFor(frame) {
  if (frame.originalBytesPreserved && frame.originalFileName) {
    const m = frame.originalFileName.match(/\.[A-Za-z0-9]{2,5}$/);
    if (m) return m[0].toLowerCase();
  }
  const type = frame.blob.type || '';
  if (type.includes('png')) return '.png';
  if (type.includes('webp')) return '.webp';
  if (type.includes('heic')) return '.heic';
  return '.jpg';
}

async function buildExportPackage() {
    const entries = [], frames = [];
    for (const s of stages) {
      const f = state.frames.get(s.id);
      if (!f) continue;
      const name = s.id + extensionFor(f);
      const bytes = new Uint8Array(await f.blob.arrayBuffer());
      entries.push({ name, bytes });

      let rectified = null;
      if (f.rectifiedBlob) {
        const rName = s.id + '-rectified.png';
        const rBytes = new Uint8Array(await f.rectifiedBlob.arrayBuffer());
        entries.push({ name: rName, bytes: rBytes });
        rectified = {
          file: rName,
          sha256: await sha(rBytes),
          derivative: true,
          size: { width: 315, height: 440 },
          corners_source: f.rectifiedSource,
          note: 'Perspective-warped derivative for analysis. Not an original frame.'
        };
      }

      frames.push({
        // v0.1 fields, kept backward-readable
        file: name,
        side: s.side,
        requested_position: s.key,
        angle_confirmed_manually: !!f.angle_confirmed_manually,
        actual_angle_measured: false,
        source: f.method,
        acquisition: f.acquisition||'manual_photo',
        captured_at: f.capturedAt,
        quality_observations: f.metrics,
        sha256: await sha(bytes),
        // v0.2 additions
        original_bytes_preserved: f.originalBytesPreserved,
        original_file_name: f.originalFileName,
        encode: f.originalBytesPreserved
          ? 'original imported file, untouched'
          : 'camera frame JPEG encode q0.95, not a raw sensor file',
        auto_captured: f.auto,
        frame_id: f.frameId,
        capture_transaction_id: f.transactionId != null ? f.transactionId : null,
        capture_slot_id: f.stage,
        cv_frame_id: f.cv ? f.cv.frameId : null,
        image_metadata_same_frame: !!(f.cv && f.frameId != null && f.cv.frameId === f.frameId),
        analysis_seed:f.evaluationSeed?{source_size:f.evaluationSeed.sourceSize,corners_full_res:f.evaluationSeed.cornersFull}:null,
        import_source:f.importSource||null,
        cv: f.cv ? {
          corners_full_res: f.cv.cornersFull,
          corners_detect_res: f.cv.cornersDetect,
          detect_size: f.cv.detectSize,
          source_size: f.cv.sourceSize,
          detection_score: f.cv.score,
          segmentation_plane: f.cv.plane,
          independent_boundary_agreement: f.cv.independentBoundaryAgreement ?? null,
          relative_orientation_estimate: {
            tilt_x_relative: f.cv.orientation.tiltX,
            tilt_y_relative: f.cv.orientation.tiltY,
            roll_relative: f.cv.orientation.rollDeg / 90,
            calibrated_physical_angles: null,
            method: 'quad edge foreshortening, relative units only. No camera calibration, so no physical angle or degree claim.'
          },
          reliability: f.cv.reliability ? {
            state: f.cv.reliability.state,
            reliable: f.cv.reliability.reliable,
            reasons: f.cv.reliability.reasons
          } : null,
          in_quad_quality: {
            blur_variance: f.cv.quality.blurVariance,
            glare_fraction: f.cv.quality.glareFrac,
            contrast: f.cv.quality.contrast
          },
          content: f.cv.content ? {
            interior_std: f.cv.content.interiorStd,
            print_edge_density: f.cv.content.printEdgeDensity,
            color_bins: f.cv.content.colorBins,
            blank_suspect: f.cv.content.blankSuspect,
            inner_frame_suspect: f.cv.content.innerFrameSuspect,
            near_outside_ring_std: f.cv.content.nearOutsideRingStd,
            outer_band_step: f.cv.content.outerBandStep,
            print_evidence_frac: f.cv.content.printEvidenceFrac,
            normalized_edge_density: f.cv.content.normalizedEdgeDensity,
            residual_p90: f.cv.content.residualP90,
            near_plateau_dist: f.cv.content.nearPlateauDist,
            far_plateau_dist: f.cv.content.farPlateauDist
          } : null,
          jitter_px: f.cv.jitterPx,
          gate_passed: f.cv.gate.pass,
          gate_reasons: f.cv.gate.reasons
        } : null,
        manual_corners: f.manualCorners ? { source: 'user_confirmed', corners_full_res: f.manualCorners, source_size: { width: f.metrics.width, height: f.metrics.height } } : null,
        rectified
      });
    }
    const perfSummary = perf.summary();
    const track = state.stream ? state.stream.getVideoTracks()[0] : null;
    const liveSettings = track ? core.snapshotTrackSettings(track) : null;
    if (liveSettings && Object.keys(liveSettings).length) lastCameraSettings = liveSettings;
    const manifest = {
      schema: 'black-label-360.capture.v0.5',
      previous_schema: 'black-label-360.capture.v0.4',
      scanner_version: 'atlas-v5.3-condition-measurement',
      automatic_evaluation:evaluationCache?.signature===evaluationSignature()?evaluationCache.report:null,
      device_performance: {
        user_agent: navigator.userAgent,
        platform: navigator.platform || null,
        screen: { width: window.screen.width, height: window.screen.height },
        device_pixel_ratio: window.devicePixelRatio || null,
        detect_width_px: DETECT_W,
        detect_ms_mean: perfSummary.detect_ms_mean,
        detect_ms_p95: perfSummary.detect_ms_p95,
        detect_samples: perfSummary.detect_samples,
        live_loop_fps_last: perfSummary.live_loop_fps_last,
        video_track_settings: lastCameraSettings,
        video_track_settings_source: track ? 'live track at export' : (lastCameraSettings ? 'preserved snapshot taken before stream stopped' : null),
        note: 'On-device pilot logging only. No grade or probability.'
      },
      auto_capture_default: 'continuous mode collects unverified coverage candidates; strict manual-mode auto capture off',
      capture_workflow:sweepSession()?'continuous_sweep':'manual_photos',
      sweep_coverage:{front:Array.from(coveredOn('front')),back:Array.from(coveredOn('back')),front_finished:sweepState.finished.front,back_finished:sweepState.finished.back,calibrated_pose:false},
      user_condition_assessment:gradeAssessment(),
      session_id: state.sessionId,
      exported_at: new Date().toISOString(),
      card_name: $('cardName').value.trim(),
      variant: $('variant').value.trim(),
      status: frames.length === 10 ? 'complete' : 'partial',
      requested_frames: 10,
      captured_frames: frames.length,
      missing_positions: stages.filter(s => !state.frames.has(s.id)).map(s => s.id),
      research_consent: $('researchConsent').checked,
      photo_training_rights_attested: $('rightsConsent').checked,
      training_eligible: false,
      training_eligibility_reason: 'Requires identity, rights, quality, and dataset acceptance review; capture alone does not qualify.',
      grade_claim: null,
      frames
    };
    entries.push({
      name: 'capture-manifest.json',
      bytes: new TextEncoder().encode(JSON.stringify(manifest, null, 2))
    });
    const zip = zipStored(entries);
    return { blob: zip, filename: 'black-label-360-' + state.sessionId + '.zip', manifest };
}

async function exportZip() {
  const b = $('exportBtn');
  b.disabled = true;
  $('exportStatus').textContent = 'Preparing local scan package…';
  try {
    const pkg = await buildExportPackage();
    const url = URL.createObjectURL(pkg.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pkg.filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('exportStatus').textContent =
      'ZIP prepared. On iPhone, if no download appears, use Share scan ZIP.';
  } catch (e) {
    $('exportStatus').textContent = 'Could not prepare ZIP: ' + e.message;
  } finally {
    b.disabled = false;
  }
}

// iOS Safari: blob download via <a download> is unreliable in some
// contexts; the Web Share API with files is the supported path to Files
// or AirDrop. Shown only when the browser says it can share files.
async function shareZip() {
  const b = $('shareBtn');
  b.disabled = true;
  $('exportStatus').textContent = 'Preparing local scan package…';
  try {
    const pkg = await buildExportPackage();
    const file = new File([pkg.blob], pkg.filename, { type: 'application/zip' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Black Label 360 scan' });
      $('exportStatus').textContent = 'Share sheet opened.';
    } else {
      $('exportStatus').textContent = 'File sharing is not available here. Use Download scan ZIP.';
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      $('exportStatus').textContent = 'Could not share ZIP: ' + e.message;
    } else {
      $('exportStatus').textContent = 'Share cancelled. ZIP was not sent anywhere.';
    }
  } finally {
    b.disabled = false;
  }
}

// Only presentation: session controls live in native dialogs instead of the camera layout.
function updateCardDetailsState() {
  $('cardDetailsState').textContent = ($('cardName').value.trim() || $('variant').value.trim()) ? 'Added' : 'Optional';
}
$('progressBtn').onclick = () => $('progressDialog').showModal();
$('closeProgress').onclick = () => $('progressDialog').close();
$('cardDetailsBtn').onclick = () => $('cardDetailsDialog').showModal();
$('closeCardDetails').onclick = $('doneCardDetails').onclick = () => $('cardDetailsDialog').close();
$('cardName').oninput = $('variant').oninput = updateCardDetailsState;
$('homeBtn').onclick = showHome;
$('homeStartBtn').onclick = () => {
  if (state.frames.size===10||(sweepState.finished.front&&sweepState.finished.back)) {showReview();return;}
  if(sweepMode()&&sweepState.phase!=='flip')setSweepStage();
  showScan();
  if (isDemoSession()) startDemo(); else startCamera();
};
$('homeUploadBtn').onclick = () => $('fileInput').click();
$('homeDemoBtn').onclick = () => {state.mode='sweep';setSweepStage();showScan();startDemo();};
$('homeReviewBtn').onclick = showReview;
$('startBtn').onclick = () => isDemoSession()?startDemo():startCamera();
$('demoBtn').onclick = startDemo;
$('stopBtn').onclick = () => { stopCamera(); state.demo = false; updateCamera(); };
$('captureBtn').onclick = () => capture(false);
$('autoCapture').onchange = () => { resetHold(); updateShutterLabel(); };
$('sweepFinish').onclick=()=>sweepState.phase==='flip'?startBackSweep():finishSweepSide();
$('sweepManual').onclick=manualMode;
$('sweepStop').onclick=()=>{sweepObserver.clear();stopCamera();state.demo=false;updateCamera();};
$('switchScanMode').onclick=()=>sweepMode()?manualMode():startSweepMode();
$('uploadBtn').onclick = $('chooseBtn').onclick = () => $('fileInput').click();
async function importScanZip(file){
 if(state.starting||captureLock.isBusy())return;
 if(file.size>100*1024*1024){alert('Scan ZIP exceeds 100 MB.');return}
 state.starting=true;
 try{
  const pkg=await window.AtlasImport.parseScan(new Uint8Array(await file.arrayBuffer()),sha);
  if(state.frames.size&&!confirm('Replace the current scan with this saved ZIP?'))return;
  evaluationRun++;evaluationCache=null;clearPending();state.demo=false;stopCamera();
  for(const f of state.frames.values()){URL.revokeObjectURL(f.url);if(f.rectifiedUrl)URL.revokeObjectURL(f.rectifiedUrl)}
  state.frames.clear();perf.reset();lastCameraSettings=null;state.sessionId=new Date().toISOString().replace(/[:.]/g,'-');
  state.mode='sweep';sweepState.used=true;sweepState.side='front';sweepObserver.clear();
  resetGradeReview();$('researchConsent').checked=false;$('rightsConsent').checked=false;$('cardName').value=pkg.cardName;$('variant').value=pkg.variant;$('exportStatus').textContent='';
  for(const f of pkg.frames){
   const blob=new Blob([f.data],{type:f.mime}),frameId=++frameCounter;
   state.frames.set(f.id,{blob,url:URL.createObjectURL(blob),rectifiedBlob:null,rectifiedUrl:null,rectifiedSource:null,
    manualCorners:null,cv:null,evaluationSeed:f.seed,metrics:f.seed?{width:f.seed.sourceSize.width,height:f.seed.sourceSize.height}:{},
    method:f.synthetic?'synthetic-demo':'imported-atlas-zip',importSource:f.synthetic?'synthetic-demo':'atlas-scan-zip',acquisition:'imported_session',
    originalBytesPreserved:true,originalFileName:f.name,auto:false,frameId,capturedAt:f.capturedAt,stage:f.id,angle_confirmed_manually:false});
  }
  sweepState.finished={front:coveredOn('front').size===5,back:coveredOn('back').size===5};
  sweepState.phase=state.frames.size===10?'done':'active';
  sweepState.side=coveredOn('front').size<5?'front':'back';setSweepStage();
  showReview();
 }catch(e){alert('Could not open Atlas scan ZIP: '+e.message)}
 finally{state.starting=false;$('fileInput').value=''}
}
$('fileInput').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  if(/\.zip$/i.test(file.name)||file.type==='application/zip'){importScanZip(file);return;}
  if(isDemoSession()){alertCamera('Start a new session before importing real card photos.');$('fileInput').value='';return;}
  state.mode='manual';
  if (!$('homeScreen').hidden) showScan();else{update();updateCamera();}
  importPhoto(file);
};
$('retakeBtn').onclick = () => clearPending();
$('angleConfirm').onchange = e => { $('acceptBtn').disabled = !e.target.checked; };
$('acceptBtn').onclick = accept;
$('reviewBtn').onclick = showReview;
$('backBtn').onclick = ()=>sweepMode()?startSweepMode():showScan();
$('exportBtn').onclick = exportZip;
$('shareBtn').onclick = shareZip;
if (!(navigator.canShare && (() => {
  try { return navigator.canShare({ files: [new File(['x'], 'x.zip', { type: 'application/zip' })] }); }
  catch (e) { return false; }
})())) {
  $('shareBtn').hidden = true;
}
$('resetBtn').onclick = reset;
$('helpBtn').onclick = () => $('helpDialog').showModal();
$('closeHelp').onclick = $('doneHelp').onclick = () => $('helpDialog').close();
window.addEventListener('pagehide', () => {
  if (state.stream) { const s = core.snapshotTrackSettings(state.stream.getVideoTracks()[0]); if (s) lastCameraSettings = s; state.stream.getTracks().forEach(t => t.stop()); }
});
window.addEventListener('beforeunload', e => {
  if (state.frames.size) { e.preventDefault(); e.returnValue = ''; }
});
initGradeReview();
update();
updateCamera();
requestAnimationFrame(cvLoop);

