'use strict';
// Isolated Electron acceptance for the Canvas Fill tool (C1–C7).
// Run: apps/desktop/packaging/node_modules/.bin/electron tooling/verify/verify-canvas-fill.cjs
// FILL_VARIANT=before serves the committed public/build/app.js (no Fill tool) and
// only times pen strokes, for the drawing-speed comparison; FILL_SPEED_ONLY=1
// makes the new build do only the same timing.
// Instruments only the served test copy, never the product bundle, user
// profile, provider credentials, or a real saved canvas.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{Readable}=require('node:stream'),{execFileSync}=require('node:child_process');
// FILL_DIR reuses one profile/state folder, so a Canvas saved by the
// committed build (FILL_VARIANT=before) is reopened by the new one (C7).
const root=path.resolve(__dirname,'../..'),directory=process.env.FILL_DIR?(fs.mkdirSync(process.env.FILL_DIR,{recursive:true}),process.env.FILL_DIR):fs.mkdtempSync(path.join(os.tmpdir(),'penecho-fill-'));
const variant=process.env.FILL_VARIANT==='before'?'before':'after';
app.setPath('userData',path.join(directory,'profile'));
Object.assign(process.env,{NODE_ENV:'test',PENECHO_TEST_OPEN_ACCESS:'1',PENECHO_STATE_DIR:path.join(directory,'state'),HOST:'127.0.0.1',PORT:'0',AI_PROVIDER:'api',AI_API_KEY:'fill-test',AI_API_URL:'http://127.0.0.1:1/v1',AI_API_MODEL:'test',PENECHO_CANVAS_AGENT_AUTO_OPEN:'false',PENECHO_REQUEST_TRACE:'false'});
const exposed=variant==='before'
 ?'state,stroke,tiles,key,save,setCanvasMode,render,saveSnapshot'
 :'state,fillInkAt,stroke,tiles,key,save,undo,redo,setCanvasMode,render,snapshotPreview,canvasDocumentsFlushDraft,liveTilePixels,liveDeflate,liveBase64,liveCanvasEncode,liveCanvasReceive,liveCanvas,applyLanguage,canvasDocumentsOpenSaved';
// FILL_APP_SOURCE=<file> with FILL_VARIANT=before serves that bundle instead
// (e.g. the current tree with the Fill code cut out), for a narrower A/B.
const appSource=variant==='before'?(process.env.FILL_APP_SOURCE?fs.readFileSync(process.env.FILL_APP_SOURCE,'utf8'):execFileSync('git',['show','HEAD:public/build/app.js'],{cwd:root,encoding:'utf8',maxBuffer:256*1024*1024})):null;
const readStream=fs.createReadStream;
fs.createReadStream=function(file,...args){
 if(path.resolve(String(file))===path.join(root,'public/build/app.js')){
  const code=(appSource||require("../build/web.cjs").readPageFile(file)).replace(/\}\)\(\);\s*$/,`window.fillTest={${exposed}};})();`);
  return Readable.from([code]);
 }
 return readStream.call(this,file,...args);
};
let server,win;
const report={variant,directory,checks:[],measures:{},errors:[]};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,label){for(let i=0;i<150;i++){if(await check())return;await pause(100);}throw Error('Timed out: '+label);}
// In-page helpers: world-space drawing, tile pixel reads, client positions.
const HELPERS=`(()=>{const f=window.fillTest,s=f.state;
 f.ink=(a,b,color='#111111',size=4)=>f.stroke(a,b,false,size,true,color);
 f.circle=(cx,cy,r,{color='#111111',size=4,gap=0}={})=>{const steps=Math.max(48,Math.ceil(Math.PI*2*r/1.5));let prev=null;for(let i=0;i<=steps;i++){const t=i/steps*Math.PI*2,p={x:cx+Math.cos(t)*r,y:cy+Math.sin(t)*r};
   // a gap of 'gap' px on the right, centred on angle 0
   const inGap=gap&&Math.abs(Math.sin(t)*r)<gap/2+size/2&&Math.cos(t)>0;if(prev&&!inGap)f.ink(prev,p,color,size);prev=inGap?null:p;}f.save();};
 f.poly=(points,color='#111111')=>{for(let i=0;i<points.length-1;i++)f.ink(points[i],points[i+1],color);f.save();};
 f.pix=(x,y)=>{x=Math.floor(x);y=Math.floor(y);const c=f.tiles.get(f.key(Math.floor(x/512),Math.floor(y/512)));if(!c)return [0,0,0,0];return [...c.getContext('2d').getImageData(x%512,y%512,1,1).data];};
 f.client=(p)=>{const r=document.querySelector('#screen').getBoundingClientRect();return {x:r.left+s.panX+p.x*s.scale,y:r.top+s.panY+p.y*s.scale};};
 f.tileSig=()=>[...f.tiles.keys()].sort().join('|')+':'+[...f.tiles.values()].map(c=>{const d=c.getContext('2d').getImageData(0,0,512,512).data;let h=0;for(let i=0;i<d.length;i+=97)h=(h*31+d[i])|0;return h;}).join(',');
 f.home=(x,y,scale=1)=>{s.scale=scale;s.panX=-x*scale;s.panY=-y*scale;f.render();};
 return true;})()`;
const hex=c=>'#'+c.slice(0,3).map(v=>v.toString(16).padStart(2,'0')).join('');
const near=(c,h,tol=6)=>{const t=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));return c[3]>=250&&t.every((v,i)=>Math.abs(v-c[i])<=tol);};

app.whenReady().then(async()=>{try{
 server=require('../../server.js');await new Promise(r=>server.listening?r():server.once('listening',r));
 win=new BrowserWindow({show:true,width:1200,height:900,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,offscreen:false}});
 win.webContents.on('console-message',(event)=>{const level=event.level,message=event.message;if(level==='error'||level===3)report.errors.push(String(message).slice(0,400));});
 await win.loadURL(`http://127.0.0.1:${server.address().port}/index.html`);
 const js=code=>win.webContents.executeJavaScript(code,true);
 const boot=async()=>{
  await until(()=>js('!!window.fillTest'),'application startup');
  await js(`document.querySelector('#tourSkip')?.click();document.querySelector('#changelogClose')?.click();document.querySelectorAll('dialog[open]').forEach(d=>d.close());if(document.querySelector('#auto')?.getAttribute('aria-pressed')==='true')document.querySelector('#auto').click();fillTest.state.auto=false;`);
  await js(HELPERS);
 };
 await boot();
 await pause(600);await js(`document.querySelector('#tourSkip')?.click();document.querySelector('#changelogClose')?.click();document.querySelectorAll('dialog[open]').forEach(d=>d.close());`);
 win.webContents.debugger.attach('1.3');
 const cdp=(m,p)=>win.webContents.debugger.sendCommand(m,p);
 await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
 const tapMouse=async(p,pointerType='mouse')=>{const c=await js(`fillTest.client(${JSON.stringify(p)})`);for(const type of ['mouseMoved','mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x:c.x,y:c.y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1,pointerType});await pause(120);};
 // CDP touch in Electron raises touch events only, no pointer events, so the
 // finger is replayed as touch PointerEvents on the Canvas surface.
 const tapTouch=async(p,move=0)=>{await js(`(()=>{const c=fillTest.client(${JSON.stringify(p)}),scr=document.querySelector('#screen');const ev=(type,x,b)=>scr.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:77,pointerType:'touch',isPrimary:true,clientX:x,clientY:c.y,buttons:b,button:type==='pointermove'?-1:0,width:12,height:12,pressure:b?0.5:0}));ev('pointerdown',c.x,1);if(${move}){for(let i=1;i<=4;i++)ev('pointermove',c.x+${move}*i/4,1);}ev('pointerup',c.x+${move},0);})()`);await pause(150);};
 const pix=p=>js(`fillTest.pix(${p.x},${p.y})`);

 // C7 drawing speed: 50 pen strokes from synthetic pointer events, timed in page.
 const timeStrokes=()=>js(`(async()=>{const f=fillTest,scr=document.querySelector('#screen');f.setCanvasMode('pen');f.home(3000,3000,1);await new Promise(r=>requestAnimationFrame(()=>r()));
  const r=scr.getBoundingClientRect(),times=[];
  for(let n=0;n<55;n++){const y=r.top+60+(n%25)*20,x0=r.left+80+Math.floor(n/25)*300,t0=performance.now();
   const ev=(type,x,b)=>scr.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:900+n,pointerType:'pen',isPrimary:true,clientX:x,clientY:y+Math.sin(x/9)*4,buttons:b,button:type==='pointermove'?-1:0,pressure:b?0.5:0}));
   ev('pointerdown',x0,1);for(let i=1;i<=40;i++)ev('pointermove',x0+i*5,1);ev('pointerup',x0+200,0);const dt=performance.now()-t0;
   await new Promise(r=>requestAnimationFrame(()=>r()));if(n>=5)times.push(dt);}
  times.sort((a,b)=>a-b);const tiles=f.tiles.size;f.save();
  return {strokes:times.length,median:times[times.length>>1],mean:times.reduce((a,b)=>a+b,0)/times.length,tiles};})()`);

 if(variant==='before'){
  report.measures.strokes=await timeStrokes();
  assert.ok(report.measures.strokes.tiles>0,'strokes reached the ink tiles');
  if(process.env.FILL_DIR){
   await js(`fillTest.state.inkColor='#0f766e';fillTest.circle(5000,5000,120)`);
   report.measures.oldCanvas=await js(`(()=>{const f=fillTest,pts=[[5120,5000],[4880,5000],[5000,5120],[5000,4880],[3100,3060]];return pts.map(([x,y])=>[x,y,...f.pix(x,y)]);})()`);
   // Saved the normal way, as a server Canvas file, by the committed build.
   report.measures.oldDoc=await js(`(async()=>{const id=await fillTest.saveSnapshot({name:'Made before Fill',location:'server'});return id&&{id,location:'server'};})()`);
   assert.ok(report.measures.oldDoc?.id,'old Canvas saved');
   fs.writeFileSync(path.join(directory,'old-canvas.json'),JSON.stringify({id:report.measures.oldDoc,pixels:report.measures.oldCanvas}));
  }
  report.ok=true;return;
 }

 // FILL_SPEED_ONLY=1: time strokes exactly as the committed build does, for an A/B.
 if(process.env.FILL_SPEED_ONLY==='1'){report.measures.strokes=await timeStrokes();report.ok=report.measures.strokes.tiles>0;return;}

 // C7 · A Canvas saved by the committed build (no Fill) opens unchanged.
 const oldFile=path.join(directory,'old-canvas.json');
 if(fs.existsSync(oldFile)){
  const {id:oldRef,pixels:old}=JSON.parse(fs.readFileSync(oldFile,'utf8'));
  // Opened from the saved server Canvas, the way the Canvas list opens it.
  await js(`fillTest.canvasDocumentsOpenSaved(${JSON.stringify(oldRef)},{show:true})`);
  await until(()=>js(`fillTest.pix(5120,5000)[3]>0`),'old Canvas ink restored');
  const now=await js(`${JSON.stringify(old)}.map(([x,y])=>[x,y,...fillTest.pix(x,y)])`);
  assert.deepEqual(now,old,'old Canvas pixels identical after opening in the new build');
  report.checks.push(`C7 a Canvas saved by the committed build (no Fill) reopens in the new build with ${old.length} sampled ink pixels identical`);
 }

 // C1 · Tool is there and can be chosen; labels in English and Chinese.
 const button=await js(`(()=>{const b=document.querySelector('#fillToolBtn'),r=b.getBoundingClientRect(),prev=b.previousElementSibling?.id,next=b.nextElementSibling?.id;return {title:b.title,visible:r.width>0&&r.height>0&&getComputedStyle(b).visibility==='visible',prev,next};})()`);
 assert.ok(button.visible,'Fill button visible');assert.equal(button.title,'Fill');
 assert.equal(button.prev,'eraserToolControl');assert.equal(button.next,'lassoToolBtn');
 const btn=await js(`(()=>{const r=document.querySelector('#fillToolBtn').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
 for(const type of ['mouseMoved','mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x:btn.x,y:btn.y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1});
 await pause(200);
 assert.equal(await js('fillTest.state.mode'),'fill');assert.equal(await js(`document.querySelector('#fillToolBtn').getAttribute('aria-pressed')`),'true');
 // The button itself, chosen with a pen and with a finger (CDP input, not synthetic DOM events).
 const chosenBy={};
 // The tool column re-centres when a tool's options change, so the button is
 // measured again in the current mode before each tap.
 const btnNow=()=>js(`(()=>{const r=document.querySelector('#fillToolBtn').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
 await js(`fillTest.setCanvasMode('pen');window.__penLog=[];for(const t of ['pointerdown','click'])document.querySelector('#fillToolBtn').addEventListener(t,e=>window.__penLog.push(t+':'+(e.pointerType||'')),true);true`);await pause(300);
 let at=await btnNow();
 for(const type of ['mouseMoved','mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x:at.x,y:at.y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1,pointerType:'pen'});
 await pause(250);chosenBy.pen=await js('fillTest.state.mode');chosenBy.penEvents=await js('window.__penLog');
 await js(`fillTest.setCanvasMode('pen')`);await pause(300);at=await btnNow();
 const seenTouch=await js(`(()=>{window.__fillBtnTypes=[];const b=document.querySelector('#fillToolBtn');for(const t of ['pointerdown','touchstart','click'])b.addEventListener(t,e=>window.__fillBtnTypes.push(t+':'+(e.pointerType||'')),{once:true});return true;})()`);
 await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:at.x,y:at.y,radiusX:6,radiusY:6,force:.5,id:1}]});await pause(60);
 await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 await pause(400);chosenBy.touch=await js('fillTest.state.mode');chosenBy.touchEvents=await js('window.__fillBtnTypes');
 report.measures.buttonChosenBy=chosenBy;
 assert.equal(chosenBy.pen,'fill','a pen tap on the Fill button selects Fill '+JSON.stringify(chosenBy.penEvents));
 assert.equal(chosenBy.touch,'fill',`a finger tap on the Fill button selects Fill (${chosenBy.touchEvents})`);
 assert.equal(await js(`document.querySelector('#fillToolBtn').getAttribute('aria-pressed')`),'true');
 const pickerVisible=await js(`(()=>{const e=document.querySelector('[data-color-control="ink"] .color-orb-trigger');if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e.closest('.pen-tool-properties')||e).display!=='none';})()`);
 report.measures.colorPickerVisibleInFill=pickerVisible;assert.ok(pickerVisible,'ink color picker stays visible in Fill');
 fs.writeFileSync(path.join(directory,'toolbar-fill.png'),(await win.webContents.capturePage()).toPNG());
 await js(`fillTest.state.language='zh';fillTest.applyLanguage()`);await pause(100);
 assert.equal(await js(`document.querySelector('#fillToolBtn').title`),'填色');
 await js(`fillTest.state.language='en';fillTest.applyLanguage()`);await pause(100);
 await js('fillTest.home(2000,2000,1)');
 await js(`fillTest.state.inkColor='#dc2626'`);
 const inputs=[['mouse',{x:2150,y:2150}],['pen',{x:2400,y:2150}],['touch',{x:2650,y:2150}]];
 for(const [type,c] of inputs){
  await js(`fillTest.circle(${c.x},${c.y},80)`);
  // Palm rejection ignores a finger right after the pen; wait it out.
  if(type==='touch'){await pause(1600);await tapTouch(c);}else await tapMouse(c,type);
  assert.ok(near(await pix(c),'#dc2626'),`${type} tap fills: ${JSON.stringify(await pix(c))}`);
 }
 // A touch that drags pans instead of filling.
 await js(`fillTest.circle(2900,2150,80)`);
 const panBefore=await js('fillTest.state.panX');await tapTouch({x:2900,y:2150},40);
 assert.equal((await pix({x:2900,y:2150}))[3],0,'a dragged touch does not fill');
 assert.ok(Math.abs(await js('fillTest.state.panX')-panBefore)>10,'a dragged touch pans');
 await js('fillTest.home(2000,2000,1)');
 report.checks.push(`C1 Fill button chosen by mouse, pen (CDP pointerType pen) and finger (CDP touch: ${chosenBy.touchEvents.join(', ')}); `+'Fill button sits after Eraser and before Lasso, keeps the ink color picker visible, titles "Fill"/"填色", sets aria-pressed; mouse, pen and touch taps fill; a dragged touch pans instead');

 // C2 · Closed areas fill exactly up to the strokes.
 await js(`fillTest.circle(2200,2450,90)`);
 await js(`fillTest.poly([{x:2400,y:2370},{x:2600,y:2370},{x:2600,y:2530},{x:2400,y:2530},{x:2400,y:2370}])`);
 await js(`fillTest.poly([{x:2680,y:2540},{x:2960,y:2540}]);fillTest.poly([{x:2700,y:2560},{x:2830,y:2340}]);fillTest.poly([{x:2810,y:2340},{x:2940,y:2560}])`);
 for(const [name,seed,outside,onStroke] of [['circle',{x:2200,y:2450},{x:2200+90+2+3,y:2450},{x:2290,y:2450}],['box',{x:2500,y:2450},{x:2500,y:2370-2-3},{x:2500,y:2370}],['triangle',{x:2820,y:2490},{x:2820,y:2540+2+3},{x:2820,y:2540}]]){
  await tapMouse(seed);
  const inside=await pix(seed),out=await pix(outside),line=await pix(onStroke);
  assert.ok(near(inside,'#dc2626'),`${name} inside filled ${JSON.stringify(inside)}`);
  assert.equal(out[3],0,`${name}: 3 px outside stays empty ${JSON.stringify(out)}`);
  assert.ok(near(line,'#111111',10),`${name}: stroke keeps its color ${JSON.stringify(line)}`);
 }
 // The box spans the tile edge at x=2560: no seam in the fill.
 const seam=await js(`(()=>{const bad=[];for(let y=2380;y<2520;y+=7)for(const x of [2558,2559,2560,2561]){const p=fillTest.pix(x,y);if(p[3]!==254||Math.abs(p[0]-220)>8)bad.push([x,y,...p]);}return bad;})()`);
 assert.deepEqual(seam,[],'fill has no seam across a tile edge');
 // Fill pixels carry the fill mark (alpha 254); stroke cores stay opaque (255).
 const marks=await js(`[fillTest.pix(2200,2450)[3],fillTest.pix(2500,2450)[3],fillTest.pix(2820,2490)[3],fillTest.pix(2500,2370)[3]]`);
 report.measures.fillMarks=marks;assert.deepEqual(marks,[254,254,254,255],'fills marked 254, stroke core 255');
 report.checks.push('C2 circle, box and triangle of crossing lines fill inside; 3 px outside the stroke stays empty; no seam across a tile edge; stroke centre keeps its color; fill pixels carry the fill mark (alpha 254), stroke cores stay 255');

 // C3 · Selected color, then recolor with a new color.
 const recolorAt={x:2200,y:2450};
 await js(`fillTest.state.inkColor='#2563eb'`);
 const historyBefore=await js('fillTest.state.history.length');
 await tapMouse(recolorAt);
 assert.ok(near(await pix(recolorAt),'#2563eb'),'recolored to blue');
 assert.equal((await pix(recolorAt))[3],254,'a recolored fill keeps the fill mark');
 assert.ok(near(await pix({x:2200+60,y:2450+30}),'#2563eb'),'whole area recolored');
 assert.equal(await js('fillTest.state.history.length'),historyBefore+1);
 // Halo: pixels in the ring's band that still look like the old red.
 const halo=await js(`(()=>{let red=0,total=0;for(let a=0;a<360;a+=1){const t=a*Math.PI/180;for(let d=80;d<=96;d+=.5){const p=fillTest.pix(2200+Math.cos(t)*d,2450+Math.sin(t)*d);total++;if(p[3]>0&&p[0]>140&&p[0]>p[2]+60)red++;}}return {red,total};})()`);
 report.measures.recolorHalo=halo;assert.ok(halo.red<=5,`old-color halo after recolor: ${halo.red} px`);
 const crop=await js(`(()=>{const c=document.createElement('canvas');c.width=c.height=320;const q=c.getContext('2d');q.imageSmoothingEnabled=false;q.fillStyle='#fff';q.fillRect(0,0,320,320);const t=fillTest.tiles.get(fillTest.key(4,4));q.drawImage(t,(2270%512),(2430%512),40,40,0,0,320,320);return c.toDataURL('image/png');})()`);
 fs.writeFileSync(path.join(directory,'recolor-edge-800pct.png'),Buffer.from(crop.split(',')[1],'base64'));
 await js(`fillTest.state.inkColor='#2563eb'`);
 const same=await js(`fillTest.fillInkAt(${JSON.stringify(recolorAt)})`);
 assert.equal(same,'same');assert.equal(await js('fillTest.state.history.length'),historyBefore+1,'same color adds no history');
 // A dark fill inside a near-color dark outline: recolor keeps the outline.
 await js('fillTest.home(3300,2000,1)');
 await js(`fillTest.circle(3500,2150,90,{color:'#111111'})`);
 const darkRing=[];for(let a=0;a<360;a+=10){const t=a*Math.PI/180;for(const d of [89.5,90,90.5])darkRing.push({x:3500+Math.cos(t)*d,y:2150+Math.sin(t)*d});}
 await js(`fillTest.state.inkColor='#1f2937'`);assert.equal(await js(`fillTest.fillInkAt({x:3500,y:2150})`),'filled');
 const ringDark=await js(`${JSON.stringify(darkRing)}.map(p=>fillTest.pix(p.x,p.y))`);
 await js(`fillTest.state.inkColor='#2563eb'`);assert.equal(await js(`fillTest.fillInkAt({x:3500,y:2150})`),'filled');
 assert.ok(near(await pix({x:3500,y:2150}),'#2563eb'),'dark interior recolored to blue');
 const ringBlue=await js(`${JSON.stringify(darkRing)}.map(p=>fillTest.pix(p.x,p.y))`);
 let outlineChanged=0,outlineSampled=0;ringDark.forEach((b,i)=>{if(b[3]===255&&b[0]===17&&b[1]===17&&b[2]===17){outlineSampled++;if(b.join()!==ringBlue[i].join())outlineChanged++;}});
 assert.ok(outlineSampled>20,`outline sampled ${outlineSampled}`);assert.equal(outlineChanged,0,'the #111111 outline is not recolored');
 await js(`fillTest.state.inkColor='#1f2937'`);assert.equal(await js(`fillTest.fillInkAt({x:3500,y:2150})`),'filled');
 await js(`fillTest.state.inkColor='#202a38'`);
 assert.equal(await js(`fillTest.fillInkAt({x:3500,y:2150})`),'filled','#1f2937 → #202a38 recolors');
 assert.deepEqual((await pix({x:3500,y:2150})).slice(0,3),[0x20,0x2a,0x38]);
 // Review round 2: an outline in exactly the fill's color, and a stroke drawn
 // over a fill in the fill's color, are ink and never recolor.
 await js(`fillTest.circle(3800,2150,80,{color:'#1f2937'})`);
 const sameRing=[];for(let a=0;a<360;a+=10){const t=a*Math.PI/180;for(const d of [79.5,80,80.5])sameRing.push({x:3800+Math.cos(t)*d,y:2150+Math.sin(t)*d});}
 await js(`fillTest.state.inkColor='#1f2937'`);assert.equal(await js(`fillTest.fillInkAt({x:3800,y:2150})`),'filled');
 await js(`fillTest.ink({x:3760,y:2120},{x:3840,y:2120},'#1f2937',4);fillTest.save()`);
 const sameBefore=await js(`${JSON.stringify(sameRing)}.map(p=>fillTest.pix(p.x,p.y))`),overBefore=await js(`fillTest.pix(3800,2120)`);
 await js(`fillTest.state.inkColor='#2563eb'`);assert.equal(await js(`fillTest.fillInkAt({x:3800,y:2170})`),'filled');
 assert.ok(near(await pix({x:3800,y:2170}),'#2563eb'),'same-color fill recolored');
 const sameAfter=await js(`${JSON.stringify(sameRing)}.map(p=>fillTest.pix(p.x,p.y))`);
 let sameSampled=0,sameChanged=0;sameBefore.forEach((b,i)=>{if(b[3]===255){sameSampled++;if(b.join()!==sameAfter[i].join())sameChanged++;}});
 assert.ok(sameSampled>20,`same-color outline sampled ${sameSampled}`);assert.equal(sameChanged,0,'an outline in the fill\'s own color is not recolored');
 assert.deepEqual(await js(`fillTest.pix(3800,2120)`),overBefore,'a same-color stroke over the fill is not recolored');
 report.measures.sameColorOutline={sampled:sameSampled,changed:sameChanged};
 report.checks.push(`C3 an outline in exactly the fill's color keeps all ${sameSampled} sampled opaque outline pixels, and a same-color stroke drawn over the fill keeps its color, when the fill is recolored`);
 await js('fillTest.home(2000,2000,1)');
 report.checks.push(`C3 a #111111 outline around a #1f2937 fill keeps all ${outlineSampled} sampled outline pixels when recolored to blue; #1f2937 → #202a38 recolors (exact pixel)`);
 report.checks.push(`C3 fill uses the picked color; tapping the same area with #2563eb recolors it (one undo step); same color is a no-op; old-red pixels left in the ring band: ${halo.red}/${halo.total}`);

 // C4 · A 5 px gap at scale 1 still fills, with a small bump.
 report.measures.viewport=await js(`(()=>{const r=document.querySelector('#screen').getBoundingClientRect();return {w:r.width,h:r.height};})()`);
 await js(`fillTest.state.inkColor='#16a34a'`);
 await js(`fillTest.circle(3150,2450,90,{gap:5})`);
 const gapEnds=await js(`(()=>{let n=0;for(let y=2440;y<=2460;y++){const p=fillTest.pix(3240,y);if(p[3]<32)n++;}return n;})()`);
 assert.ok(gapEnds>=4,`the ring really has a gap (${gapEnds} open px)`);
 await js('fillTest.home(2950,2250,1)');
 await tapMouse({x:3150,y:2450});
 assert.ok(near(await pix({x:3150,y:2450}),'#16a34a'),'gapped circle filled');
 const leak=await js(`(()=>{let n=0;for(let y=2300;y<2600;y++)for(let x=3000;x<3300;x++){if(Math.hypot(x+.5-3150,y+.5-2450)<=94)continue;const p=fillTest.pix(x,y);if(p[3]>0&&p[1]>120&&p[0]<80)n++;}return n;})()`);
 report.measures.gapLeakPixels=leak;await js('fillTest.home(2000,2000,1)');
 assert.ok(leak<=20,`fill pixels outside the gapped circle: ${leak}`);
 // A box with a 4 px opening, tapped at its center and 4 px inside its left edge.
 await js(`fillTest.state.inkColor='#16a34a'`);
 const boxPoly=(dx)=>`fillTest.poly([{x:${dx+200},y:2398},{x:${dx+200},y:2300},{x:${dx},y:2300},{x:${dx},y:2600},{x:${dx+200},y:2600},{x:${dx+200},y:2406}])`;
 const boxTaps=[];
 for(const [dx,tap] of [[3400,{x:3500,y:2450}],[3700,{x:3700+2+4,y:2450}]]){
  await js(boxPoly(dx));await js(`fillTest.home(${dx-150},2200,1)`);
  const open=await js(`(()=>{let n=0;for(let y=2396;y<=2408;y++)if(fillTest.pix(${dx+200},y)[3]<32)n++;return n;})()`);
  await tapMouse(tap);
  const inside=await pix({x:dx+100,y:2450}),outside=await pix({x:dx-20,y:2450});
  boxTaps.push({tap,open,inside:near(inside,'#16a34a'),outside:outside[3]});
  assert.ok(open>=3,`box really has an opening (${open} px)`);
  assert.ok(near(inside,'#16a34a'),`box tapped at ${JSON.stringify(tap)} fills ${JSON.stringify(inside)}`);
  assert.equal(outside[3],0,'nothing filled outside the box');
 }
 await js('fillTest.home(2000,2000,1)');
 report.measures.gapBoxTaps=boxTaps;
 report.checks.push(`C4 box with a ${boxTaps[0].open} px opening fills from its center and from 4 px inside its left edge; outside stays empty`);
 report.checks.push(`C4 circle with a ${gapEnds} px gap fills; ${leak} fill px outside the circle (limit 20)`);

 // C5 · Open areas: nothing changes, message shown.
 await js(`fillTest.circle(2250,2750,90,{gap:100})`);
 for(const [name,p] of [['blank',{x:3000,y:2700}],['wide opening',{x:2250,y:2750}]]){
  const sig=await js('fillTest.tileSig()'),hist=await js('fillTest.state.history.length');
  await tapMouse(p);
  assert.equal(await js('fillTest.tileSig()'),sig,`${name}: no tile changed`);
  assert.equal(await js('fillTest.state.history.length'),hist,`${name}: no history entry`);
  assert.equal(await js(`document.querySelector('#status').textContent.trim()`),'No closed area here');
 }
 // Review round 2: a tap on an isolated open stroke (44 × 4 px) changes nothing.
 await js(`fillTest.ink({x:3050,y:2820},{x:3094,y:2820},'#111111',4);fillTest.save()`);
 const strokeTaps=[];
 for(const p of [{x:3072,y:2820},{x:3052,y:2820},{x:3092,y:2821}]){
  const sig=await js('fillTest.tileSig()'),hist=await js('fillTest.state.history.length');
  await js(`fillTest.state.inkColor='#2563eb'`);await tapMouse(p);
  strokeTaps.push({p,changed:(await js('fillTest.tileSig()'))!==sig,history:(await js('fillTest.state.history.length'))-hist,status:await js(`document.querySelector('#status').textContent.trim()`)});
 }
 report.measures.openStrokeTaps=strokeTaps;
 for(const t of strokeTaps){assert.equal(t.changed,false,`stroke tap ${JSON.stringify(t.p)} changed a tile`);assert.equal(t.history,0);assert.equal(t.status,'No closed area here');}
 report.checks.push(`C5 tapping the middle and both ends of an isolated 44 × 4 px stroke changes no tile and no history, and shows "No closed area here"`);
 // With automatic AI paused the studio hides #status; the Canvas note must still show.
 await js(`document.body.classList.add('canvas-auto-paused');document.querySelector('.canvas-fill-notice')?.setAttribute('hidden','')`);
 await tapMouse({x:3000,y:2700});await pause(150);
 const notice=await js(`(()=>{const n=document.querySelector('.canvas-fill-notice'),st=document.querySelector('#status');if(!n)return null;const r=n.getBoundingClientRect(),v=document.querySelector('#viewport').getBoundingClientRect(),cs=getComputedStyle(n),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {text:n.textContent,hidden:n.hidden,display:cs.display,visibility:cs.visibility,opacity:cs.opacity,w:r.width,h:r.height,inViewport:r.left>=v.left&&r.right<=v.right&&r.top>=v.top&&r.bottom<=v.bottom,onTop:hit===n||n.contains(hit),statusVisibility:getComputedStyle(st).visibility,paused:document.body.classList.contains('canvas-auto-paused'),rect:{x:r.x,y:r.y,w:r.width,h:r.height}};})()`);
 report.measures.pausedNotice=notice;
 assert.ok(notice,'fill notice exists');assert.equal(notice.statusVisibility,'hidden','#status is hidden in the paused state (the reviewed failure)');
 assert.equal(notice.text,'No closed area here');assert.ok(!notice.hidden&&notice.display!=='none'&&notice.visibility==='visible'&&Number(notice.opacity)>0.9&&notice.w>40&&notice.h>12,'notice rendered');
 assert.ok(notice.inViewport,'notice inside the Canvas');
 const noticePng=(await win.webContents.capturePage({x:Math.max(0,Math.floor(notice.rect.x-120)),y:Math.max(0,Math.floor(notice.rect.y-40)),width:Math.ceil(notice.rect.w+240),height:Math.ceil(notice.rect.h+120)})).toPNG();
 fs.writeFileSync(path.join(directory,'open-area-notice-paused.png'),noticePng);
 await js(`fillTest.state.language='zh';fillTest.applyLanguage()`);await tapMouse({x:3000,y:2700});
 const zhNotice=await js(`document.querySelector('.canvas-fill-notice').textContent`);
 await js(`fillTest.state.language='en';fillTest.applyLanguage();document.body.classList.remove('canvas-auto-paused')`);
 assert.equal(zhNotice,'这里没有封闭区域');
 await pause(2600);assert.equal(await js(`document.querySelector('.canvas-fill-notice').hidden`),true,'notice hides itself');
 fs.writeFileSync(path.join(directory,'open-area-message.png'),(await win.webContents.capturePage()).toPNG());
 report.checks.push(`C5 blank Canvas and a circle with a 100 px opening change no tile and no history, and show "No closed area here"; with automatic AI paused (#status hidden) the note still renders on the Canvas at the tap (${Math.round(notice.w)}×${Math.round(notice.h)} px, topmost at its centre), "这里没有封闭区域" in Chinese, and hides after 2.4 s`);

 // C6 · Behind the ink, undo/redo, eraser, export picture, live-sync size, reload.
 await js(`fillTest.state.inkColor='#9333ea'`);
 await js(`fillTest.circle(2600,2750,90)`);
 const ringPts=[];for(let a=0;a<360;a+=15){const t=a*Math.PI/180;for(const d of [88,89,90,91,92])ringPts.push({x:2600+Math.cos(t)*d,y:2750+Math.sin(t)*d});}
 const ringBefore=await js(`${JSON.stringify(ringPts)}.map(p=>fillTest.pix(p.x,p.y))`);
 await js('fillTest.home(2300,2450,1)');
 await tapMouse({x:2600,y:2750});
 assert.ok(near(await pix({x:2600,y:2750}),'#9333ea'),'C6 circle filled');
 const ringAfter=await js(`${JSON.stringify(ringPts)}.map(p=>fillTest.pix(p.x,p.y))`);
 let changedOpaque=0;ringBefore.forEach((b,i)=>{if(b[3]===255&&b.join()!==ringAfter[i].join())changedOpaque++;});
 assert.equal(changedOpaque,0,'opaque stroke pixels unchanged by the fill (behind the ink)');
 const entry=await js(`(async()=>{const f=fillTest,e=f.state.history.at(-1);let chars=0,tiles=0;for(const ch of e.tiles){const p=PENECHO_LIVE_OPS.diffTile(f.liveTilePixels(ch.before),f.liveTilePixels(ch.after));if(!p)continue;tiles++;chars+=f.liveBase64(await f.liveDeflate(PENECHO_LIVE_OPS.packPatch({x:p.x,y:p.y,w:p.w,h:p.h,mask:p.mask,values:p.values}))).length;}return {tiles,chars};})()`);
 report.measures.smallFillLive=entry;
 await js('fillTest.undo()');await pause(50);
 assert.equal((await pix({x:2600,y:2750}))[3],0,'undo removes the fill');
await js('fillTest.redo()');await pause(50);
 assert.ok(near(await pix({x:2600,y:2750}),'#9333ea'),'redo restores the fill');
 await js(`fillTest.stroke({x:2560,y:2750},{x:2640,y:2750},true,20,true);fillTest.save()`);
 assert.equal((await pix({x:2600,y:2750}))[3],0,'eraser removes fill pixels');
 assert.ok(near(await pix({x:2600,y:2700}),'#9333ea'),'fill outside the erased band stays');
 const preview=await js(`(()=>{const c=fillTest.snapshotPreview(640,426),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let purple=0,blue=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-147)<20&&Math.abs(d[i+1]-51)<20&&Math.abs(d[i+2]-234)<20)purple++;if(Math.abs(d[i]-37)<20&&Math.abs(d[i+1]-99)<20&&Math.abs(d[i+2]-235)<20)blue++;}return {purple,blue,url:c.toDataURL('image/png')};})()`);
 fs.writeFileSync(path.join(directory,'canvas-picture.png'),Buffer.from(preview.url.split(',')[1],'base64'));
 assert.ok(preview.purple>50&&preview.blue>50,`Canvas picture shows fills (purple ${preview.purple}, blue ${preview.blue})`);
 report.checks.push(`C6 fill sits behind the ink (0 opaque stroke px changed), undo/redo, eraser clears it, Canvas picture shows it; live patch of a small fill: ${entry.tiles} tiles, ${entry.chars} chars`);

 // C6 · Another device: the circle and its fill travel as live changes,
 // pass Cloud's own validation, and a second, separate window applies them.
 {
  const cloudLive=(()=>{try{return require(process.env.PENECHO_CLOUD_LIVE_OPS);}catch{return null;}})();
  await js(`fillTest.home(4100,3600,1);fillTest.state.inkColor='#111111';fillTest.circle(4300,3800,90)`);
  await js(`fillTest.state.inkColor='#e11d48'`);await tapMouse({x:4300,y:3800});
  assert.ok(near(await pix({x:4300,y:3800}),'#e11d48'),'sync source filled');
  assert.equal(await js('fillTest.state.history.at(-1).tiles.length>0&&fillTest.state.history.at(-2).tiles.length>0'),true);
  const wires=await js(`(async()=>{const f=fillTest,out=[];for(const e of f.state.history.slice(-2)){const patches=new Map();for(const ch of e.tiles||[]){const p=PENECHO_LIVE_OPS.diffTile(f.liveTilePixels(ch.before),f.liveTilePixels(ch.after));if(p)patches.set(ch.k,p);}const change={patches,ops:[],blobs:new Map()};await f.liveCanvasEncode(change);out.push(change.wire);}return out;})()`);
  if(cloudLive)for(const ops of wires)cloudLive.validateChange(ops);
  const sample=[];for(let y=3690;y<=3910;y+=5)for(let x=4190;x<=4410;x+=5)sample.push([x,y]);
  const sourcePixels=await js(`${JSON.stringify(sample)}.map(([x,y])=>fillTest.pix(x,y).join())`);
  const other=new BrowserWindow({show:true,width:1000,height:800,x:80,y:60,webPreferences:{partition:'fill-second-device',contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  await other.loadURL(`http://127.0.0.1:${server.address().port}/index.html`);
  const js2=code=>other.webContents.executeJavaScript(code,true);
  await until(()=>js2('!!window.fillTest'),'second window startup');await js2(HELPERS);
  const emptyBefore=await js2(`fillTest.pix(4300,3800)[3]`);
  const applied=await js2(`(async()=>{const f=fillTest;let seq=f.liveCanvas.appliedSeq;for(const ops of ${JSON.stringify(wires)})await f.liveCanvasReceive({type:'change',seq:++seq,ops});f.home(4100,3600,1);return seq;})()`);
  const otherPixels=await js2(`${JSON.stringify(sample)}.map(([x,y])=>fillTest.pix(x,y).join())`);
  // The received fill is still a fill there: the other device can recolor it.
  const otherMark=await js2(`fillTest.pix(4300,3800)[3]`);
  const otherRecolor=await js2(`(()=>{fillTest.state.inkColor='#0f766e';const r=fillTest.fillInkAt({x:4300,y:3800});return {r,inside:fillTest.pix(4300,3800),ring:fillTest.pix(4390,3800)};})()`);
  const differ=sourcePixels.filter((v,i)=>v!==otherPixels[i]).length;
  report.measures.secondDeviceDiffs=sample.map((p,i)=>[p,sourcePixels[i],otherPixels[i]]).filter(x=>x[1]!==x[2]).slice(0,10);
  await pause(300);
  fs.writeFileSync(path.join(directory,'second-device.png'),(await other.webContents.capturePage()).toPNG());
  other.destroy();
  report.measures.secondDevice={changes:wires.length,chars:JSON.stringify(wires).length,cloudValidated:Boolean(cloudLive),emptyBefore,applied,sampled:sample.length,differ,otherMark,otherRecolor};
  assert.equal(emptyBefore,0,'second window starts without the fill');assert.equal(differ,0,'second window shows the same circle and fill pixels');
  assert.equal(otherMark,254,'the fill mark arrives on the other device');
  assert.equal(otherRecolor.r,'filled','the other device recolors the received fill');assert.ok(near(otherRecolor.inside,'#0f766e'),'recolored there');
  assert.ok(near(otherRecolor.ring,'#111111',10)||otherRecolor.ring[3]===255&&otherRecolor.ring[0]<60,'its outline stays ink there');
  await js('fillTest.home(2000,2000,1)');
  report.checks.push(`C6 second device: the circle + fill went out as ${wires.length} live changes (${report.measures.secondDevice.chars} chars)${cloudLive?', passed Cloud live-rooms validateChange,':''} and a separate-profile window applied them through liveCanvasReceive; ${sample.length} sampled pixels identical (fill mark included), and that window recolors the received fill while its outline stays ink`);
 }

 // Large fill zoomed out (risk 2 and 3): speed and live-sync size.
 await js(`fillTest.state.inkColor='#0891b2';fillTest.circle(8000,8000,1700,{size:8})`);
 await js('fillTest.home(5900,5900,0.2)');
 const big=await js(`(async()=>{const f=fillTest,runs=[];let r;for(let n=0;n<3;n++){if(n)f.undo();const t0=performance.now();r=f.fillInkAt({x:8000,y:8000});runs.push(Math.round(performance.now()-t0));await new Promise(x=>setTimeout(x,50));}const ms=Math.min(...runs),e=f.state.history.at(-1);let chars=0,tiles=0;for(const ch of e.tiles){const p=PENECHO_LIVE_OPS.diffTile(f.liveTilePixels(ch.before),f.liveTilePixels(ch.after));if(!p)continue;tiles++;chars+=f.liveBase64(await f.liveDeflate(PENECHO_LIVE_OPS.packPatch({x:p.x,y:p.y,w:p.w,h:p.h,mask:p.mask,values:p.values}))).length;}return {result:r,ms,runs,timing:f.state.lastFillTiming,tiles,chars,limit:PENECHO_LIVE_OPS.LIMITS.changeChars};})()`);
 report.measures.bigFillScale020=big;
 assert.equal(big.result,'filled');assert.ok(near(await pix({x:8000,y:8000}),'#0891b2'));
 assert.ok(big.chars<big.limit,'large fill fits one live change');
 // Wall-clock limits fail whenever the Mac is busy, so (as in test/canvas/fill.test.js)
 // they apply only with PENECHO_PERF=1; the times are always reported.
 report.measures.loadAverage=os.loadavg().map(v=>Math.round(v));
 if(process.env.PENECHO_PERF==='1')assert.ok(big.ms<300,`large zoomed-out fill took ${big.ms} ms`);
 await js('fillTest.home(2000,2000,1)');
 // Normal-size fill time at 1200×900.
 await js(`fillTest.state.inkColor='#ca8a04';fillTest.circle(2500,2300,300)`);
 const normal=await js(`(()=>{const t0=performance.now(),r=fillTest.fillInkAt({x:2500,y:2300});return {result:r,ms:performance.now()-t0};})()`);
 report.measures.fillMs1200x900=normal;assert.equal(normal.result,'filled');

 // Reload: the fill comes back from the saved draft.
 await js('fillTest.canvasDocumentsFlushDraft()');await pause(400);await js('fillTest.canvasDocumentsFlushDraft()');await pause(400);
 await new Promise(resolve=>{win.webContents.once('did-finish-load',resolve);win.reload();});
 await boot();
 await until(()=>js(`fillTest.pix(2500,2300)[3]>0`),'fill restored after reload');
 assert.ok(near(await pix({x:2500,y:2300}),'#ca8a04'),'fill restored after reload');
 assert.ok(near(await pix({x:2200,y:2450}),'#2563eb'),'recolored fill restored after reload');
 const reloadMarks=await js(`[fillTest.pix(2500,2300)[3],fillTest.pix(2200,2450)[3]]`);
 assert.deepEqual(reloadMarks,[254,254],'fill mark kept through save and reload');
 await js('fillTest.home(2000,2000,1)');await js(`fillTest.state.inkColor='#be123c'`);
 assert.equal(await js(`fillTest.fillInkAt({x:2200,y:2450})`),'filled','a reloaded fill recolors');
 assert.ok(near(await pix({x:2200,y:2450}),'#be123c'));
 report.checks.push('C6 after save + reload the fills keep their mark (alpha 254) and still recolor as fills');
 report.checks.push(`C6 fills come back after reload; large fill at 20% zoom: best ${big.ms} ms of ${big.runs.join('/')} ms, ${big.tiles} tiles, ${big.chars} live chars (limit ${big.limit}); 300 px-radius fill at 100%: ${normal.ms.toFixed(0)} ms`);

 // C7 · Drawing still works and its speed is recorded for the A/B comparison.
 report.measures.strokes=await timeStrokes();
 assert.ok(report.measures.strokes.tiles>0);
 report.checks.push(`C7 50 pen strokes: median ${report.measures.strokes.median.toFixed(2)} ms of handler time per stroke`);
 fs.writeFileSync(path.join(directory,'final.png'),(await win.webContents.capturePage()).toPNG());
 report.ok=report.errors.length===0;
 if(!report.ok)report.error='console errors';
}catch(error){report.ok=false;report.error=error.stack;if(win)fs.writeFileSync(path.join(directory,'failure.png'),(await win.webContents.capturePage()).toPNG());}
finally{fs.createReadStream=readStream;fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));win?.destroy();if(server){server.closeAllConnections?.();server.close();}app.exit(report.ok?0:1);}});
