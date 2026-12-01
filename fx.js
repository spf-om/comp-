window.SRV=0;
window.srvNow=()=>Date.now()+window.SRV;
window.trackOffset=db=>db.ref(".info/serverTimeOffset").on("value",s=>{window.SRV=s.val()||0;});
window.esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const FX={ctx:null,master:null,bedTimer:null,padGain:null,padOsc:[],scene:"lobby",urgent:99,lastUrgent:99,ready:false,step:0,lastEvent:0,firstButtonGesture:false};
window.fxOn=()=>{try{return localStorage.getItem("spf-fx-muted")!=="1";}catch(e){return true;}};
window.fxVolume=()=>{try{const raw=localStorage.getItem("spf-fx-volume");if(raw===null)return .62;const n=Number(raw);return Number.isFinite(n)?Math.max(0,Math.min(1,n)):.62;}catch(e){return .62;}};
function fxContext(){const C=window.AudioContext||window.webkitAudioContext;if(!C)return null;if(!FX.ctx){FX.ctx=new C();FX.master=FX.ctx.createGain();FX.master.gain.value=window.fxOn()?window.fxVolume():0;FX.master.connect(FX.ctx.destination);}return FX.ctx;}
function fxSetMaster(){if(!FX.ctx||!FX.master)return;FX.master.gain.setTargetAtTime(window.fxOn()?window.fxVolume():0,FX.ctx.currentTime,.08);}
function fxEnsurePad(){const c=fxContext();if(!c||FX.padOsc.length)return;FX.padGain=c.createGain();FX.padGain.gain.value=0;FX.padGain.connect(FX.master);[98,147,196].forEach((f,i)=>{const o=c.createOscillator(),g=c.createGain();o.type=i===0?"sine":"triangle";o.frequency.value=f;g.gain.value=i===0?.34:.13;o.connect(g);g.connect(FX.padGain);o.start();FX.padOsc.push(o);});}
function fxTunePad(){if(!FX.ready||!FX.padGain)return;const chords={lobby:[98,147,196],question:[82.4,123.5,164.8],review:[110,164.8,220],finished:[130.8,196,261.6]},notes=chords[FX.scene]||chords.lobby,now=FX.ctx.currentTime;FX.padOsc.forEach((o,i)=>o.frequency.setTargetAtTime(notes[i],now,.7));FX.padGain.gain.setTargetAtTime(FX.scene==="question"?.018:FX.scene==="finished"?.038:.03,now,.8);}
function fxTone(freq,duration=.16,wave="sine",gain=.18,when=0,endFreq=null){if(!window.fxOn())return;const c=fxContext();if(!c||c.state!=="running")return;const t=c.currentTime+when,o=c.createOscillator(),g=c.createGain();o.type=wave;o.frequency.setValueAtTime(freq,t);if(endFreq)o.frequency.exponentialRampToValueAtTime(endFreq,t+duration);g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(Math.max(.0002,gain),t+.025);g.gain.exponentialRampToValueAtTime(.0001,t+duration);o.connect(g);g.connect(FX.master);o.start(t);o.stop(t+duration+.03);}
function fxStopBed(){if(FX.bedTimer){clearTimeout(FX.bedTimer);FX.bedTimer=null;}}
function fxBedTick(){if(!window.fxOn()||!FX.ready||!["lobby","question","review","finished"].includes(FX.scene))return;const c=fxContext();if(!c||c.state!=="running")return;const patterns={lobby:[392,494,587,494,440,523,659,523],question:[330,392,440,392,294,370,440,370],review:[392,494,587,659,587,494],finished:[523,659,784,659,587,698,880,698]};const p=patterns[FX.scene]||patterns.lobby,n=p[FX.step++%p.length],scale=FX.scene==="question"?(FX.urgent<=5?.75:.43):FX.scene==="finished"?.62:.52;fxTone(n,.78,"triangle",.055*scale);if(FX.step%4===0){fxTone(FX.scene==="question"?110:147,.8,"sine",.012*scale);fxTone(FX.scene==="question"?165:220,.8,"sine",.012*scale,.02);}const delay=FX.scene==="question"?(FX.urgent<=5?390:850):FX.scene==="lobby"?1050:FX.scene==="finished"?820:1250;FX.bedTimer=setTimeout(fxBedTick,delay);}
function fxStartBed(){fxStopBed();if(FX.ready&&window.fxOn())fxBedTick();}
async function unlockFx(){try{const c=fxContext();if(!c)return false;if(c.state!=="running")await c.resume();FX.ready=c.state==="running";fxSetMaster();if(FX.ready){fxEnsurePad();fxTunePad();fxStartBed();}const hint=document.getElementById("audioHint");if(hint&&FX.ready)hint.textContent="الصوت جاهز";return FX.ready;}catch(e){FX.ready=false;return false;}}
window.fxUnlock=unlockFx;
window.fxSetVolume=v=>{const n=Math.max(0,Math.min(1,Number(v)||0));try{localStorage.setItem("spf-fx-volume",String(n));}catch(e){}fxSetMaster();};
window.toggleFx=()=>{try{localStorage.setItem("spf-fx-muted",window.fxOn()?"1":"0");}catch(e){}fxSetMaster();if(window.fxOn())unlockFx();else fxStopBed();return window.fxOn();};
window.fxScene=scene=>{if(FX.scene===scene)return;FX.scene=scene;FX.urgent=99;FX.lastUrgent=99;fxTunePad();fxStartBed();};
window.fxUrgency=seconds=>{const n=Math.max(0,Math.ceil(seconds));if(n===FX.lastUrgent)return;FX.lastUrgent=n;if(n===0&&FX.ready)window.fxEvent("timeout");if(n<=5&&n>0){fxTone(740+(5-n)*75,.095,"square",.075);if(n<=3)fxTone(185,.12,"sine",.035,.02);}if(n>5)FX.urgent=99;else FX.urgent=n;};
window.fxEvent=(event,data={})=>{if(!window.fxOn())return;const c=fxContext();if(!c||c.state!=="running")return;switch(event){
case "join":fxTone(660,.12,"sine",.14);fxTone(880,.2,"sine",.13,.1);break;
case "answer":{const now=Date.now();if(now-FX.lastEvent<105)return;FX.lastEvent=now;fxTone(560,.075,"sine",.065);break;}
case "start":fxTone(220,.3,"triangle",.15);fxTone(440,.38,"triangle",.12,.13);break;
case "countdown":[523,659,784].forEach((f,i)=>fxTone(f,.2,"sine",.13,i*.42));fxTone(1047,.35,"triangle",.18,1.28);break;
case "correct":[523,659,784,1047].forEach((f,i)=>fxTone(f,.22,"sine",.12,i*.105));break;
case "wrong":fxTone(330,.18,"sine",.09);fxTone(262,.24,"sine",.07,.14);break;
case "timeout":fxTone(740,.18,"triangle",.13);fxTone(370,.38,"sine",.11,.2);break;
case "reveal":fxTone(110,.35,"triangle",.18);fxTone(165,.45,"triangle",.15,.18);fxTone(220,.55,"triangle",.13,.38);if(data.correct)fxTone(784,.4,"sine",.12,.72);break;
case "win":[392,523,659,784,1047,1318].forEach((f,i)=>fxTone(f,.42,"triangle",.15,i*.17));break;
case "review":fxTone(440,.22,"triangle",.11);fxTone(587,.32,"triangle",.1,.18);break;
}};
window.beep=(f=600,d=.12)=>fxTone(f,d,"sine",.09);
window.melody=a=>{if(Array.isArray(a))a.forEach((f,i)=>fxTone(f,.2,"triangle",.1,i*.13));};
window.buzz=p=>{if(window.fxOn()&&navigator.vibrate)navigator.vibrate(p);};
window.confetti=function(){if(!window.fxOn()||matchMedia("(prefers-reduced-motion: reduce)").matches)return;const c=document.createElement("canvas");c.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:99";c.width=innerWidth;c.height=innerHeight;document.body.appendChild(c);const x=c.getContext("2d"),colors=["#0d766e","#20b7a5","#e1b75a","#e97852","#4c7f93"],p=Array.from({length:130},()=>({x:Math.random()*c.width,y:-20-Math.random()*c.height*.45,v:2+Math.random()*3.5,s:4+Math.random()*6,c:colors[Math.random()*colors.length],r:Math.random()*6}));let t=0;(function frame(){x.clearRect(0,0,c.width,c.height);p.forEach(a=>{a.y+=a.v;a.r+=.1;x.save();x.translate(a.x+Math.sin(a.r)*17,a.y);x.rotate(a.r);x.fillStyle=a.c;x.fillRect(0,0,a.s,a.s*.65);x.restore();});if(++t<210)requestAnimationFrame(frame);else c.remove();})();};
window.bindFx=()=>{const b=document.getElementById("fxb"),v=document.getElementById("fxVolume"),paint=()=>{const on=window.fxOn();if(b){b.textContent=on?"🔊 الصوت يعمل":"🔇 تشغيل الصوت";b.setAttribute("aria-pressed",String(on));}if(v)v.value=Math.round(window.fxVolume()*100);};paint();if(b)b.onclick=async()=>{if(FX.firstButtonGesture){FX.firstButtonGesture=false;await unlockFx();paint();return;}window.toggleFx();paint();if(window.fxOn())await unlockFx();};if(v)v.oninput=()=>window.fxSetVolume(Number(v.value)/100);const start=e=>{if(e.target&&e.target.closest&&e.target.closest("#fxb"))FX.firstButtonGesture=true;unlockFx();};window.addEventListener("pointerdown",start,{once:true,passive:true});window.addEventListener("keydown",start,{once:true});};
