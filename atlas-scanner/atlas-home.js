/* Atlas home art — original, procedural point-cloud. No images, camera, or
   personal information are accessed by this decorative scene. */
(() => {
  'use strict';
  const canvas = document.getElementById('homeScene');
  const screen = document.getElementById('homeScreen');
  if (!canvas || !screen) return;
  const wrapper = canvas.parentElement;
  const ctx = canvas.getContext('2d', {alpha:true});
  if (!ctx) return;  // CSS fallback remains visible.

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, pixelRatio = 1, frame = 0, lastDraw = -Infinity;
  let targetX = 0, targetY = 0, rotX = 0, rotY = 0;
  let shown = !screen.hidden, inView = true, started = 0;
  const PI = Math.PI, TAU = PI*2;
  let seed = 16204;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const clamp = (v, min, max) => Math.min(max,Math.max(min,v));
  const GOLD = '#e3bd76', WHITE = '#f8ead0', LIME = '#d6fa61';
  // Card uses a standard portrait aspect ratio and a unique abstract design.
  const halfW = .68, halfH = .95;
  const points = [];
  const add = (x,y,z,kind,opacity,size=1) =>
    points.push({x,y,z,kind,opacity,size,phase:rand()*TAU});
  const inside = (x,y,w,h,r) => {
    const dx=Math.max(0,Math.abs(x)-w+r),dy=Math.max(0,Math.abs(y)-h+r);
    return Math.abs(x)<=w && Math.abs(y)<=h && dx*dx+dy*dy<=r*r;
  };
  // Quiet, evenly sampled face and backing. Keep strong edges readable.
  for(let yi=0;yi<=88;yi++){
    const y=-halfH+yi*2*halfH/88;
    for(let xi=0;xi<=63;xi++){
      const x=-halfW+xi*2*halfW/63;
      if(!inside(x,y,halfW,halfH,.055)) continue;
      const edge = Math.min(halfW-Math.abs(x),halfH-Math.abs(y));
      const inner = Math.min(.61-Math.abs(x),.88-Math.abs(y));
      if(edge < .030 || Math.abs(inner)<.015) {
        add(x,y,0, xi%4===0?1:0,.89+rand()*.10, 1.18+rand()*.55);
      } else if (rand()<.78) {
        add(x,y,0,rand()<.15?1:0,.24+rand()*.39,.70+rand()*.58);
      }
      if(edge<.022 && (xi+yi)%2===0) add(x,y,-.038,1,.54+rand()*.25,.95);
    }
  }
  // Draw original card artwork as dotted lines, arcs and a faceted orbital sigil.
  const line = (ax,ay,bx,by,kind=1,opacity=.85,space=.012) => {
    const n=Math.max(2,Math.ceil(Math.hypot(bx-ax,by-ay)/space));
    for(let k=0;k<=n;k++){const t=k/n;add(ax+(bx-ax)*t,ay+(by-ay)*t,.008,kind,opacity*(.86+rand()*.14),1.08+rand()*.47)}
  };
  const poly = (p,kind=1,opacity=.8) => p.forEach((a,i)=>{if(i)line(...p[i-1],...a,kind,opacity)});
  const arc = (cx,cy,rx,ry,a,b,kind=1,opacity=.75) => {
    const n=Math.max(4,Math.ceil((b-a)*Math.max(rx,ry)/.013));
    for(let i=0;i<=n;i++){let t=a+(b-a)*i/n;add(cx+Math.cos(t)*rx,cy+Math.sin(t)*ry,.012,kind,opacity*(.83+rand()*.17),1.05)}
  };
  // Fine borders, abstract card illustration and short simulated design elements.
  line(-.52,-.75,.46,-.75,1,.72);
  line(-.52,-.70,.15,-.70,0,.51);
  line(-.52,-.60,.52,-.60,0,.48);
  arc(0,-.09,.43,.43,0,TAU,1,.55);
  arc(0,-.09,.37,.37,.17,5.82,0,.48);
  arc(0,-.09,.48,.19,-.27,2.9,1,.72);
  arc(0,-.09,.48,.19,3.1,6.01,1,.39);
  poly([[0,-.54],[.29,-.19],[.15,.27],[0,.39],[-.19,.21],[-.30,-.17],[0,-.54]],1,.95);
  poly([[0,-.54],[0,.39],[.29,-.19],[-.30,-.17],[0,.39]],0,.77);
  poly([[-.30,-.17],[-.05,-.04],[.29,-.19]],1,.9);
  poly([[0,-.54],[-.05,-.04],[.15,.27]],0,.65);
  for(let i=0;i<4;i++){
    const r=.09+i*.027;
    arc(.42,.58,r,r,0,TAU,i%2, .57-i*.06);
  }
  for(let i=0;i<4;i++)line(-.51,.47+i*.073,.15-(i%3)*.10,.47+i*.073,0,.45);
  line(-.51,.80,.50,.80,1,.54);
  // Sparse loose geometry surrounding the card, visually distinct from data.
  const debris=[];
  for(let i=0;i<94;i++){
    let x=(rand()-.5)*2.10,y=(rand()-.5)*2.43;
    if(Math.abs(x)<halfW+.035 && Math.abs(y)<halfH+.035)continue;
    debris.push({x,y,z:(rand()-.5)*.4,kind:1,opacity:.12+rand()*.55,size:.55+rand()*.65,phase:rand()*TAU})
  }

  function resize() {
    const rect=canvas.getBoundingClientRect();
    if(rect.width<1 || rect.height<1) return false;
    const dpr=Math.min(window.devicePixelRatio||1,2);
    if(width!==rect.width||height!==rect.height||pixelRatio!==dpr){
      width=rect.width;height=rect.height;pixelRatio=dpr;
      canvas.width=Math.max(1,Math.round(width*dpr));
      canvas.height=Math.max(1,Math.round(height*dpr));
    }
    return true;
  }

  // A real perspective projection of 3D coordinates, not a CSS image transform.
  function draw(t) {
    if(!resize())return;
    ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0);
    ctx.clearRect(0,0,width,height);
    const scale=Math.min(width*.39,height*.397);
    const cx=width*.5,cy=height*.50;
    const slow = reduced.matches?0:t;
    const yaw=-.29+.13*Math.sin(slow*.61)+rotX;
    const pitch=.12+.05*Math.cos(slow*.61)+rotY;
    const roll=-.105+.042*Math.sin(slow*.37);
    const sy=Math.sin(yaw),coY=Math.cos(yaw),sx=Math.sin(pitch),coX=Math.cos(pitch),
          sr=Math.sin(roll),coR=Math.cos(roll);
    function project(x,y,z) {
      const rx=x*coY+z*sy,rz=-x*sy+z*coY;
      const ry=y*coX-rz*sx,zz=y*sx+rz*coX;
      const x2=rx*coR-ry*sr,y2=rx*sr+ry*coR;
      const p=3.3/(3.3-zz);
      return [cx+x2*scale*p,cy+y2*scale*p,p];
    }
    // The beam moves smoothly up and down. No rapid flashing or sudden jumps.
    const scan = reduced.matches ? .03 : -.99+(.5-.5*Math.cos(slow*1.18))*1.98;
    const quad=[[-1.02,scan,-.31],[1.02,scan,-.31],[1.02,scan,.42],[-1.02,scan,.42]].map(p=>project(...p));
    ctx.beginPath();quad.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));ctx.closePath();
    ctx.fillStyle='rgba(214,250,97,.038)';ctx.fill();
    ctx.strokeStyle='rgba(214,250,97,.38)';ctx.lineWidth=.8;ctx.stroke();
    // Point batches by color and scan proximity — inexpensive enough for mobile.
    const batches=[[],[],[]];
    for(const p of points){
      const q=project(p.x,p.y,p.z),near=Math.max(0,1-Math.abs(p.y-scan)/.092);
      const cls=near>.16?2:p.kind;
      batches[cls].push([q[0],q[1],p.size*q[2]*(.86+near*.32)*clamp(scale/108,1.05,1.65),Math.min(1,p.opacity*(.94+.06*Math.cos(slow*.85+p.phase)) + near*.34)]);
    }
    for(const p of debris){
      const q=project(p.x+.014*Math.sin(slow*.38+p.phase),p.y,p.z);
      batches[1].push([q[0],q[1],p.size*q[2]*clamp(scale/115,.8,1.4),p.opacity]);
    }
    [WHITE,GOLD,LIME].forEach((color,i)=>{
      ctx.fillStyle=color;
      for(const [x,y,size,alpha] of batches[i]){
        ctx.globalAlpha=alpha;
        ctx.fillRect(x-size/2,y-size/2,size,size);
      }
    });
    ctx.globalAlpha=1;
    // Crisp front edge of the scanning plane; avoid overpowering the card.
    ctx.beginPath();ctx.moveTo(quad[3][0],quad[3][1]);ctx.lineTo(quad[2][0],quad[2][1]);
    ctx.strokeStyle=LIME;ctx.lineWidth=1.5;
    ctx.shadowColor=LIME;ctx.shadowBlur=5;ctx.stroke();ctx.shadowBlur=0;
    wrapper.dataset.rendered='true';
  }
  function isActive(){return shown && inView && !document.hidden}
  function tick(now){
    frame=0;
    if(!isActive()||reduced.matches)return;
    if(!started)started=now;
    if(now-lastDraw>=33){
      rotX+=(targetX-rotX)*.14;rotY+=(targetY-rotY)*.14;
      draw((now-started)/1000);lastDraw=now;
    }
    frame=requestAnimationFrame(tick);
  }
  function sync(){
    if(frame){cancelAnimationFrame(frame);frame=0}
    if(!isActive())return;
    if(reduced.matches){rotX=rotY=targetX=targetY=0;draw(0)}
    else{started=0;lastDraw=-Infinity;frame=requestAnimationFrame(tick)}
  }
  function point(event){
    if(reduced.matches)return;
    const r=canvas.getBoundingClientRect();
    if(!r.width||!r.height)return;
    targetX=clamp(((event.clientX-r.left)/r.width-.5)*.62,-.28,.28);
    targetY=clamp(((event.clientY-r.top)/r.height-.5)*-.37,-.18,.18);
  }
  canvas.addEventListener('pointermove',point,{passive:true});
  canvas.addEventListener('pointerdown',point,{passive:true});
  const release=()=>{targetX=targetY=0};
  canvas.addEventListener('pointerleave',release,{passive:true});
  canvas.addEventListener('pointerup',release,{passive:true});
  canvas.addEventListener('pointercancel',release,{passive:true});
  document.addEventListener('visibilitychange',sync);
  if(reduced.addEventListener)reduced.addEventListener('change',sync);
  else if(reduced.addListener)reduced.addListener(sync);
  new MutationObserver(()=>{shown=!screen.hidden;sync()}).observe(screen,{attributes:true,attributeFilter:['hidden']});
  if('ResizeObserver' in window)new ResizeObserver(()=>{if(isActive()&&reduced.matches)draw(0)}).observe(canvas);
  else window.addEventListener('resize',()=>{if(isActive()&&reduced.matches)draw(0)},{passive:true});
  if('IntersectionObserver' in window)new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;sync()}).observe(wrapper);
  sync();
})();
