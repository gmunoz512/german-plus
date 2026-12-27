/* Atlas home art — decorative, procedural point-cloud. No images, camera, or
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
  // Card uses a standard portrait aspect ratio.
  const halfW = .68, halfH = .95;
  const points = [];
  const add = (x,y,z,kind,opacity,size=1) =>
    points.push({x,y,z,kind,opacity,size,phase:rand()*TAU});
  const inside = (x,y,w,h,r) => {
    const dx=Math.max(0,Math.abs(x)-w+r),dy=Math.max(0,Math.abs(y)-h+r);
    return Math.abs(x)<=w && Math.abs(y)<=h && dx*dx+dy*dy<=r*r;
  };
  // Decorative particle-density interpretation of the Namek-era Son Goku
  // FB05-119 SCR★★ (New Adventure). Reference: Cardrush listing
  // https://www.cardrush-db.jp/product/1921
  // This coarse, monochrome edge-and-tone field is not the card image or
  // a playable reproduction. Only numeric density is bundled, no photo,
  // card text data, official logos, remote asset or product endorsement.
  const artwork = [
    "fffa69ad978579ea9999f887beaa99999999999aaa99997988acdcabaaaaaa999999999989cffcdff", 
    "fe9743575427a8a333227b9ab6443333333333334444458a9787663444454433111111233446a95ef", 
    "f5235799a9998885112214753133410001111122222222246665339c654322256574486375334785f", 
    "61468dcbca876ffc40110101112441000011111222222577444438ecc532333655656766666797559", 
    "1268f7effbc8ddff50001331012441000011111122235666654325bfb94445662755a865665768864", 
    "258def578ef8bd9b6000233200133210011112222223578772543458d85444681872a773763764765", 
    "56afbff66ffdb9fba2112330014441001111112222234435343324455854554737573645445445464", 
    "45affff6dfef7edfb3101210035341001122222222258686544234254443354558793543443444563", 
    "59bfefd7ffff7aa972221111444341110122222222225886555334322222375559674554454455762", 
    "17cdffaefffaccfc55433334351441111111222222223345544423232222566345466555555555752", 
    "14dcb7dffff7ddec554433344234411111111222222333433233322222225a6888558647647647863", 
    "126eb89bfd67bffb4322111211232111111221222224344343323222222235a879879958858866886", 
    "22259779657a677212322211110222111222222222445343333232222222226a9a78aa8a857766688", 
    "2226b9a87872212234233233222232111222222222354533333322222222222343553456885556655", 
    "12689b743134334223123333222211122222222223324432332222221222237633322222579866555", 
    "3247502343344321133333211111111222212222366432222222222222346879343222222358a9866", 
    "2230443344321111223210111111122222222224565533322222222235765495232222223223479a8", 
    "222454333432211322221111111112222222224454543332211222257676346322222222332223347", 
    "112765566653232332221111112222222222223757433232221214767727874232334557853224633", 
    "2158776765422222312111111222322222222233888826832222776734bca64566676576a64468763", 
    "2224522221111122122211121222232222223457558688841158574369ea95654576556a554457843", 
    "222322232111112212222122222232222222356798568695176753586eeba7445dd86783345445522", 
    "11121343321112222112222222222222222344997677457484722286afff647ffff96853212223322", 
    "222233342221222322122212222222222223675a6897876857253576eff38dffffc97676674223222", 
    "22213232122222223222222223222223664479dbbfe9b789a2642877cd2bffffff9b6765656732222", 
    "233232221222223333232222222223367874bb9b9dcfc59c6566477a86dbcffd66543222347576422", 
    "4432332222223433333332222223345487547cdfddfd4a89375367639b8a746afac3222222257ff82", 
    "433233322222233333334222223536893655445997c489c36773543a8746878bce3221122234ffffc", 
    "44434432222223322333342222458499945555969773a98375732797876655bbe32211224667ffffc", 
    "344344222222233323324332233756a9b665646baa359b668662a88976458cae32222237999a9ffb5", 
    "73223222222222323222333433538b7aac657888d52664c7a8578a53127ec9e4222227efffffebaa9", 
    "b554323222222223543532565573a893b69778bda3268799ac2ca53444ffdc732223affffbeffa767", 
    "b3554343222223456638745676974a336caaa88d682469afdab792364bfef773225cffedfffca7699", 
    "73545245323636a6573a9957987a64333ab987cb3c7488dff5bd43753fffa76236cffbdff69786973", 
    "4343425543773cbb5f9dddda9889623228fdcfef37c577fdf9a925879fff77547cffacff686276575", 
    "3334434434564d79dfeffdd87979533228fff4ff7a9984fcf8b54855fffd6738dffabff6975665577", 
    "3333233325455a8b8fadfd989787323439ffffdf866985ffd8887768fcf9647effbbffbca55587756", 
    "3223222233566abefa8b79dc7873325649dfcf5a674767cfb878765ffff755fffbadfff833349646a", 
    "2223222222136beffd87ffffe872327759bfff8877769b89779a868fffd55effcaafff82222368698", 
    "22332222221129affdbafecffac9438769acffb98797aa7cbc96678dfe65cffcbafff8233238b5765", 
    "327d6222221116a9dfd9efcdfd999678688dffc9769a58bdf937e557766affcbbfff746545be88666", 
    "37fff6222221116b87599ffaff579b4a68e5fbf3a89999bff56ffb45559ffcbcffc666548ff9a7676", 
    "3bfbfa2222211116fce68cfccff87a3a99c79ffe9c97c96f66dfff6755bffffff976556dffed74564", 
    "33efe32222221112af98cfdfacffff4c8f374dcfbba7879c69fdfd7675bfcfff67555bffdfe755852", 
    "22382222222211116eb9cffffcbfff6bb6773ae9c69ad9e95ffff83485bfffe5556afffcff8675577", 
    "32332222122211112ad7afd8ccffff4994a9b8d889e9b9958fbfe32276afffabcefffbfffa9875556", 
    "322222222122111113ac9fdadefff657555bd9e989d29a988feffa3257afcffffffcfffeb54a76686", 
    "3222222222111111132aecfaeffa5269867c9d9b899578498ebdff4456afebffddffffd9422486846", 
    "33322222222221112561bdaddef53327ba8aeaa79b8799878bccffe464bfebffffffb721222258386", 
    "332222222222211127766ea7bfe444334cb5cb987ae6de8898abfdf875bfcfffffaa7466546524987", 
    "2234222222222111149b66ebbd63233595cc4b9778ac9abaaa79fffc66bfcfd852223454577848775", 
    "325642222222111112a9fa5b86c735689998a89979ac8d988cdb976746cfeffffedb9645679557546", 
    "2365532222211115518fefa35a899a9a9e8aa79778abf5b9ea5ffffc47ffdfffffedb757863453323", 
    "3456523222221248c7afdff6978bda6899c69988b69aaf796fffebfa5efffffffffdba86322232356", 
    "3454632222222117ccbfdfd574ca79779987788bc989cbbbffcea9f8efdfb9cdecaa8422222223677", 
    "34556422222211117ffedff5888a986688766aaabd9a89afcea9ecf9fbfbfffdba963322222224667", 
    "346663322222111498fedffe57888767776667dcaaca89acfebccf6fbeb7ffeff999b742222246479", 
    "3366752322222116bcdefeffc7bcfc8bea87679fcbccba7797ccfbabd7b9bfcff78c6aa7322356677", 
    "33657423233222129efedfffe3dfef7fffffb9ffefda6aedffc899a5976adedff416c98aa53434778", 
    "33579533333222229bffdcdff96dff9bfffffffdff7999cffdff8c5c9969ccff81113aa68a5588979", 
    "337a973323332229a6afffcffdd68adabfffdffff4a778aa8fffd95b896b9eec3114767b68869879a", 
    "225654332233228a99cdcffcffcb9949ba9ffffd3ceb986cffadfb5b87d99ad6126d9bb7b7a59a7a8", 
    "226bb74433443259769fffffefff57b8effdfbabbe98ccafffffdd5baefa9f8359f988b68b6a38986", 
    "225b984534442233219fdadddfbff9ecafffda7ab88effffdffcd8cffeefc8e89888c9c427b793635", 
    "236b96552445322229ebdcdbcaefffffdafb69a8e8fffdefdfe98decdff98987679a9f62227b87355", 
    "335ca65525564223ab8affeaccbfffeffe5dca9fbfafffcfffd8bbdebc6dd88597fcd9e5222798554", 
    "245da8444466643796adfccbbbcbfdeffffdbafcaedef89dfe7d9d5aa8efff8abcce8ab9233378854", 
    "236c9766debbcdecdffedbacebdfafddefffffcafa8b97ca65eb99d89dffff8fdec8fce8543358675", 
    "346c967fffcfdeffcdcddedfbedbfefefdcecfafddddfda8acd9889cacffffffdccbdec9963686757", 
    "455c97cfeebcb9bb8bb8ba9bfccddfbcaffedb9cd9a9ada9978a8689ddfdbfedbb7b9989993766368", 
    "664d989ffaceca99abcecddffccbbdfdfb9abadccee9fdcbbaaae9b8cfdbcafbbba98cbaa95797965", 
    "863da858fcffecdccbcabbbbcdbcbbbddcdbbcbfdeedfd977778adbffdfdced9bc88cf9896327ac98", 
    "764da8685778779abbda9dcbbdcedcdeddcbdccdffeb9c73223339b9eddfffeddbc9f93343225e9a7", 
    "764db88979858789bd9ababa9abdcfbbb9bdbbff6d7aabecb851119cdefffffffd9bf52233236c798", 
    "674db87888aa97bbecabbc99aaccbdeedbb9abaffdeeeffdebb6121589975486cc9f734895327e8c9", 
    "675db88db9bacbbbdbbcdaabbcdcbccbdbbcdaabad9aaddcdc755566556666664333669cca54bcaa8", 
    "983db8dfabbbcb9bccbbbcccbaefecfeedcbddbfeebccbbcbeb8a9aaa9aa989aaaaaa9b99b66b9ba7", 
    "b745b5bcc779eb7caaabacbbefd8ecaaccbdcdfcadca9b9bb886656566676676667666778977c9c76", 
    "654847af99bababcacbfcedee8dfebeefdebfdeecaedbb9dbba998a9a9a99999aa99a99aab78bc732", 
    "7289868aa8888acde8fefeed8cdffcedbecfbfeff57ffcbfda96444575777676555556799749eae96", 
    "c97ab689868786abadffffcbcbbffcfefdfdffbee997dbabc76886564543223647445455542af9ca7", 
    "7a6c997b788898b99ccfac8afecb9f9abbbc9a8ab886bc9aa84668568999876587964534422af8cb7", 
    "a687875aababcb989cfaffdfcdbefadbbcfffedff99aad9ea4555867a867899a76696487422bf9b97", 
    "8a7689267667767acceeddbcfffdcbabccbbcdff9a755bac886678515aa7656667868965972af9b96", 
    "5795784455432346cfbccfeff8ffeb9adcabccff85224ac58a5568b734799889765a78868948a7875", 
    "54988745787324782dfcdddb9ffdfcacdddbcdff933226733a85657b8334566754379894761afbc97", 
    "458dc84497a523a8defbf99cdbdfbdd9bacebdeffecb942226b66866a94444445344a8711129f9c97", 
    "657fe9448697227eefa9f8a89acbbfbaeeedcbddfdcbce932399779559954555544269511229f8b97", 
    "468fea457788339dbaabffae97bcefbbebfffbdccc8abbaa324985896589532322112522221bfcc87", 
    "758eda45767955ec99cddff59beffcfcdff9fcaddbfd8796523554678758988998788689853afbc86", 
    "858ffb4676689bb9cbcdbff89cffffffffcffbbeff842225322356446986788789999a99a86cfcc96", 
    "966ffb46775788c9bdbaccee8cffef9bddbffbbedee3222222357665448987555555555669a987986", 
    "966feb466676979e8feace9babfffafbe8ddefdeb9fa22222224665544357985555555556687b9a87", 
    "b75feb356675882c7bffbff898ffafb89afeafeca9bb52223334564444443499655555679858c7b76", 
    "c87ffc3567758848b4ffcaffa98efeddffdfacfd98a932222333445445433348ba7678863547c7c86", 
    "658dda4456767944a3dfcbbffeeaedddfc2ab8bca7697222332237553456665435777557664acbe87", 
    "657cca4466677952428fdabfd5fcdcbcdd74a848a668622223325772768ceefffc7569de78779d753", 
    "338ffc457a666962234ffadf85aebdbbaab38755a96972223233766446bdba99bc877befd57669544", 
    "456fcffeb6a65883233dfacf7789bdcce3872542688953232235976444578abba99b98efffddea975", 
    "654ffbbbe8785794223be99f829a78a99b3354523364432322388866667887668ba6226ffabcff767", 
    "432686bda46867962236fbde3229956568b3766577367633335966877876568ba621012399bca4298", 
    "13cf7fb34477677832238de62225a78756866546564656433398556655569ba731101469678489833", 
    "16e797e6436875694222265222268a8a968365545545554437965555568ba63111015624679a88a21", 
    "27e949c8645775896232222222397724a984766556377475597555568bb621001113a6279daccaf91", 
    "13bd6cb465364687833322222267943338745735645556875955556ab7201100001a8748ac9a9afa2", 
    "113857444235358684323322236843223365434444555676788758a832332222228c88256dcdded21", 
    "11123333333544778533323324443222224544745558579566589b742222222226968733257664211", 
    "112331111223336977345532475332222234346644443443555563212222122225898822221133301", 
    "11332222223122478a566795766444343443333222234333455485211222222232186722222222310", 
    "52433332364333568694696886665566545545843333388854477c942232222222366622333233412", 
    "f42333326453336478983488675555555556588a33338a886883c8aa412222223225653333333321d", 
    "fd411117782223764a69644597765555444437ba9215b789697b2ab6b8300000000354101111112cf", 
    "fff4114c861113873988855568554333322213b8d91a9696b669c5ab9da3100000034410000013eff", 
  ];
  const H=artwork.length,W=artwork[0].length;
  for(let yi=0;yi<H;yi++){
    const y=-halfH+yi*2*halfH/(H-1);
    for(let xi=0;xi<W;xi++){
      const x=-halfW+xi*2*halfW/(W-1);
      if(!inside(x,y,halfW,halfH,.055)) continue;
      const edge=Math.min(halfW-Math.abs(x),halfH-Math.abs(y));
      const weight=parseInt(artwork[yi][xi],16)/15;
      if(edge<.025){
        add(x,y,0,xi%3===0?1:0,.83+rand()*.15,1.30+rand()*.43);
        if((xi+yi)%2===0)add(x,y,-.038,1,.55+rand()*.25,.93);
        continue;
      }
      if(weight<.13 && rand()>.29)continue;
      // Dark artwork strokes become denser, larger, luminous points.
      // The lighter foil background remains an understated gold field.
      const jx=(rand()-.5)*.003,jy=(rand()-.5)*.003;
      const opacity=.09+.85*Math.pow(weight,.78);
      const size=.62+weight*.97;
      add(x+jx,y+jy,.003,weight>.64?0:1,opacity,size);
    }
  }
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
