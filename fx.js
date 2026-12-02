/* SPF Interactive Quiz — lightweight original sound design */
window.SRV=0;
window.srvNow=()=>Date.now()+window.SRV;
window.trackOffset=db=>db.ref(".info/serverTimeOffset").on("value",s=>{window.SRV=s.val()||0;});
window.esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const FX={ctx:null,master:null,bedTimer:null,padGain:null,padFilter:null,padOsc:[],padVoiceGains:[],scene:"lobby",urgent:99,lastUrgent:99,ready:false,step:0,lastEvent:0,clickBound:false,pending:[]};
const fxIsDisplay=()=>!!(document.body&&document.body.classList.contains("display-page"));
window.fxOn=()=>{try{return localStorage.getItem("spf-fx-muted")!=="1";}catch(e){return true;}};
window.fxVolume=()=>{try{const raw=localStorage.getItem("spf-fx-volume");if(raw===null)return .62;const n=Number(raw);return Number.isFinite(n)?Math.max(0,Math.min(1,n)):.62;}catch(e){return .62;}};
function fxContext(){const C=window.AudioContext||window.webkitAudioContext;if(!C)return null;if(!FX.ctx){FX.ctx=new C();FX.master=FX.ctx.createGain();FX.master.gain.value=window.fxOn()?window.fxVolume():0;FX.master.connect(FX.ctx.destination);}return FX.ctx;}
function fxSetMaster(){if(!FX.ctx||!FX.master)return;FX.master.gain.setTargetAtTime(window.fxOn()?window.fxVolume():0,FX.ctx.currentTime,.06);}
function fxTone(freq,duration=.13,wave="sine",gain=.12,when=0,endFreq=null){if(!window.fxOn()||!FX.ready)return;const c=fxContext();if(!c||c.state!=="running")return;const t=c.currentTime+when,o=c.createOscillator(),g=c.createGain();o.type=wave;o.frequency.setValueAtTime(Math.max(30,freq),t);if(endFreq)o.frequency.exponentialRampToValueAtTime(Math.max(30,endFreq),t+duration);g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(Math.max(.0002,gain),t+Math.min(.025,duration*.35));g.gain.exponentialRampToValueAtTime(.0001,t+duration);o.connect(g);g.connect(FX.master);o.start(t);o.stop(t+duration+.025);}
function fxChord(notes,duration=.22,wave="sine",gain=.09,spacing=.055){notes.forEach((f,i)=>fxTone(f,duration,wave,gain,i*spacing));}
function fxEnsurePad(){if(!fxIsDisplay())return;const c=fxContext();if(!c||FX.padOsc.length)return;FX.padGain=c.createGain();FX.padFilter=c.createBiquadFilter();FX.padFilter.type="lowpass";FX.padFilter.frequency.value=1250;FX.padFilter.Q.value=.45;FX.padGain.gain.value=0;FX.padGain.connect(FX.padFilter);FX.padFilter.connect(FX.master);[130.81,196,261.63,329.63,392,493.88].forEach((f,i)=>{const o=c.createOscillator(),g=c.createGain();o.type=i<3?"sine":"triangle";o.frequency.value=f;g.gain.value=[.22,.17,.12,.085,.06,.035][i];o.connect(g);g.connect(FX.padGain);o.start();FX.padOsc.push(o);FX.padVoiceGains.push(g);});}
function fxTunePad(){if(!FX.ready||!FX.padGain)return;const chords={lobby:[130.81,196,261.63,329.63,392,493.88],question:[110,164.81,220,261.63,329.63,392],review:[87.31,130.81,174.61,220,261.63,329.63],finished:[98,146.83,196,246.94,293.66,392]},notes=chords[FX.scene]||chords.lobby,now=FX.ctx.currentTime;FX.padOsc.forEach((o,i)=>o.frequency.setTargetAtTime(notes[i],now,1.1));FX.padGain.gain.setTargetAtTime(FX.scene==="question"?(FX.urgent<=5?.03:.012):FX.scene==="finished"?.045:.032,now,1.2);FX.padFilter.frequency.setTargetAtTime(FX.scene==="question"?760:FX.scene==="finished"?1650:1200,now,1.3);}
function fxStopBed(){if(FX.bedTimer){clearTimeout(FX.bedTimer);FX.bedTimer=null;}}
function fxBedTick(){if(!fxIsDisplay()||!window.fxOn()||!FX.ready||!["lobby","question","review","finished"].includes(FX.scene))return;const c=fxContext();if(!c||c.state!=="running")return;const patterns={lobby:[523.25,659.25,783.99,659.25,587.33,698.46,880,698.46],question:[440,523.25,659.25,587.33,392,493.88,587.33,523.25],review:[523.25,659.25,783.99,880,783.99,659.25],finished:[659.25,783.99,987.77,1046.5,987.77,880,1046.5,1318.5]},p=patterns[FX.scene]||patterns.lobby,n=p[FX.step++%p.length],scale=FX.scene==="question"?(FX.urgent<=5?.8:.3):FX.scene==="finished"?.72:.52;fxTone(n,.68,"sine",.035*scale);fxTone(n*2,.34,"triangle",.01*scale,.1);if(FX.step%4===0)fxTone(FX.scene==="question"?110:98,.8,"sine",.014*scale);FX.bedTimer=setTimeout(fxBedTick,FX.scene==="question"?(FX.urgent<=5?480:1100):FX.scene==="lobby"?900:720);}
function fxStartBed(){fxStopBed();if(fxIsDisplay()&&FX.ready&&window.fxOn())fxBedTick();}
async function unlockFx(){try{const c=fxContext();if(!c)return false;if(c.state!=="running")await c.resume();FX.ready=c.state==="running";fxSetMaster();if(FX.ready&&fxIsDisplay()){fxEnsurePad();fxTunePad();fxStartBed();}if(FX.ready&&FX.pending.length){const q=FX.pending.splice(0);q.forEach(([ev,data])=>window.fxEvent(ev,data));}const hint=document.getElementById("audioHint"),button=document.getElementById("fxb");if(hint&&FX.ready)hint.textContent="الصوت جاهز";if(button){button.textContent=window.fxOn()?"🔊 الصوت يعمل":"🔇 تشغيل الصوت";button.setAttribute("aria-pressed",String(window.fxOn()));}return FX.ready;}catch(e){FX.ready=false;return false;}}
window.fxUnlock=unlockFx;
window.fxSetVolume=v=>{const n=Math.max(0,Math.min(1,Number(v)||0));try{localStorage.setItem("spf-fx-volume",String(n));}catch(e){}fxSetMaster();};
window.toggleFx=()=>{try{localStorage.setItem("spf-fx-muted",window.fxOn()?"1":"0");}catch(e){}fxSetMaster();if(window.fxOn())unlockFx();else fxStopBed();return window.fxOn();};
window.fxScene=scene=>{if(FX.scene===scene)return;FX.scene=scene;FX.urgent=99;FX.lastUrgent=99;fxTunePad();fxStartBed();};
window.fxUrgency=seconds=>{const n=Math.max(0,Math.ceil(seconds));if(n===FX.lastUrgent)return;FX.lastUrgent=n;if(n===0)window.fxEvent("timeout");if(n<=5&&n>0)window.fxEvent("countdownTick",{n});if(n>5)FX.urgent=99;else FX.urgent=n;fxTunePad();};
window.fxEvent=(event,data={})=>{if(!window.fxOn())return;if(!FX.ready){if(FX.pending.length<4)FX.pending.push([event,data]);return;}switch(event){
case "tap":fxTone(920,.055,"sine",.055);break;
case "login":fxChord([392,523.25,659.25],.12,"triangle",.075,.045);break;
case "add":fxChord([587.33,783.99,1046.5],.12,"sine",.08,.05);break;
case "delete":fxTone(520,.12,"triangle",.09,0,260);break;
case "copy":fxChord([660,880],.09,"sine",.07,.07);break;
case "advance":fxChord([440,587.33,880],.16,"triangle",.085,.06);break;
case "join":fxChord([523.25,659.25,880,1046.5],.17,"sine",.11,.075);break;
case "answer":fxTone(740,.09,"sine",.095);fxTone(1110,.1,"triangle",.055,.07);break;
case "questionStart":fxTone(196,.28,"triangle",.14);fxChord([392,587.33,783.99],.22,"sine",.12,.1);break;
case "countdown":[523,659,784].forEach((f,i)=>fxTone(f,.17,"sine",.1,i*.28));fxTone(1046.5,.28,"triangle",.13,.9);break;
case "countdownTick":fxTone(data.n<=2?1174:880,.075,"square",.065);break;
case "correct":fxChord([523.25,659.25,783.99,1046.5,1318.5],.2,"triangle",.12,.075);break;
case "wrong":fxTone(392,.16,"sawtooth",.075,0,260);fxTone(247,.22,"triangle",.08,.12,185);break;
case "timeout":fxTone(880,.14,"square",.1);fxTone(440,.3,"triangle",.12,.16,220);break;
case "reveal":fxChord([293.66,440,587.33,880],.35,"triangle",.1,.11);break;
case "win":fxChord([392,523.25,659.25,783.99,1046.5,1318.5],.38,"triangle",.13,.14);break;
case "review":fxChord([440,587.33,698.46],.17,"sine",.085,.09);break;
case "participantJoin":fxChord([587.33,783.99,1046.5],.14,"sine",.09,.065);break;
}}
window.beep=(f=600,d=.12)=>fxTone(f,d,"sine",.08);
window.melody=a=>{if(Array.isArray(a))fxChord(a,.2,"triangle",.08,.13);};
window.buzz=p=>{if(window.fxOn()&&navigator.vibrate)navigator.vibrate(p);};
window.confetti=function(){if(!window.fxOn()||matchMedia("(prefers-reduced-motion: reduce)").matches)return;const c=document.createElement("canvas");c.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:99";c.width=innerWidth;c.height=innerHeight;document.body.appendChild(c);const x=c.getContext("2d"),colors=["#0d766e","#20b7a5","#e1b75a","#e97852","#4c7f93"],p=Array.from({length:130},()=>({x:Math.random()*c.width,y:-20-Math.random()*c.height*.45,v:2+Math.random()*3.5,s:4+Math.random()*6,c:colors[Math.random()*colors.length],r:Math.random()*6}));let t=0;(function frame(){x.clearRect(0,0,c.width,c.height);p.forEach(a=>{a.y+=a.v;a.r+=.1;x.save();x.translate(a.x+Math.sin(a.r)*17,a.y);x.rotate(a.r);x.fillStyle=a.c;x.fillRect(0,0,a.s,a.s*.65);x.restore();});if(++t<210)requestAnimationFrame(frame);else c.remove();})();};
window.bindFx=()=>{const b=document.getElementById("fxb"),v=document.getElementById("fxVolume");const paint=()=>{const on=window.fxOn();if(b){b.textContent=on?(FX.ready?"🔊 الصوت يعمل":"🔊 تفعيل الصوت"):"🔇 تشغيل الصوت";b.setAttribute("aria-pressed",String(on));}if(v)v.value=Math.round(window.fxVolume()*100);};paint();if(b&&!b.dataset.fxBound){b.dataset.fxBound="1";b.onclick=async()=>{if(!window.fxOn()){window.toggleFx();}await unlockFx();paint();};}if(v&&!v.dataset.fxBound){v.dataset.fxBound="1";v.oninput=()=>window.fxSetVolume(Number(v.value)/100);v.dataset.fxBound="1";}
if(!FX.clickBound){FX.clickBound=true;document.addEventListener("pointerdown",()=>{unlockFx();},{capture:true,passive:true});document.addEventListener("keydown",()=>{unlockFx();},{capture:true});document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("button");if(!b||b.disabled||b.id==="fxb"||b.matches("[data-c]"))return;let ev="tap";if(b.id==="lg")ev="login";else if(b.id==="add")ev="add";else if(b.dataset.d!==undefined)ev="delete";else if(b.id==="create")ev="advance";else if(b.id==="next")ev="advance";else if(b.id==="copy")ev="copy";else if(b.id==="jb")ev="join";else if(b.id==="editQuestions"||b.id==="back"||b.id==="out")ev="delete";else if(b.id==="again"||b.id==="rv")ev="win";window.fxEvent(ev);},true);}
};
