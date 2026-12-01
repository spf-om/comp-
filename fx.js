window.SRV=0;
window.srvNow=()=>Date.now()+window.SRV;
window.trackOffset=db=>db.ref(".info/serverTimeOffset").on("value",s=>{window.SRV=s.val()||0;});
window.esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
window.fxOn=()=>{try{return localStorage.getItem("fx")!=="0";}catch(e){return true;}};
window.toggleFx=()=>{try{localStorage.setItem("fx",window.fxOn()?"0":"1");}catch(e){}return window.fxOn();};
let fxContext=null,fxReady=false;
function getFxContext(){const C=window.AudioContext||window.webkitAudioContext;if(!C)return null;if(!fxContext)fxContext=new C();return fxContext;}
async function unlockFx(){try{const c=getFxContext();if(c&&c.state==="suspended")await c.resume();fxReady=!!c&&c.state==="running";}catch(e){fxReady=false;}}
window.addEventListener("pointerdown",unlockFx,{once:true,passive:true});
window.addEventListener("keydown",unlockFx,{once:true});
window.beep=(f=600,d=.12)=>{if(!window.fxOn())return;try{const c=getFxContext();if(!c)return;if(c.state==="suspended"){c.resume().catch(()=>{});}const o=c.createOscillator(),g=c.createGain(),now=c.currentTime;o.type="sine";o.frequency.setValueAtTime(f,now);g.gain.setValueAtTime(.0001,now);g.gain.exponentialRampToValueAtTime(.045,now+.012);g.gain.exponentialRampToValueAtTime(.0001,now+Math.max(.04,d));o.connect(g);g.connect(c.destination);o.start(now);o.stop(now+Math.max(.05,d)+.02);}catch(e){}};
window.melody=a=>{if(!window.fxOn())return;a.forEach((f,i)=>setTimeout(()=>window.beep(f,.15),i*130));};
window.buzz=p=>{if(window.fxOn()&&navigator.vibrate)navigator.vibrate(p);};
window.confetti=function(){if(!window.fxOn()||matchMedia("(prefers-reduced-motion: reduce)").matches)return;const c=document.createElement("canvas");c.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:99";c.width=innerWidth;c.height=innerHeight;document.body.appendChild(c);const x=c.getContext("2d"),colors=["#0d766e","#20b7a5","#e1b75a","#e97852","#4c7f93"],p=Array.from({length:110},()=>({x:Math.random()*c.width,y:-20-Math.random()*c.height*.45,v:2+Math.random()*3.5,s:4+Math.random()*6,c:colors[Math.random()*colors.length],r:Math.random()*6}));let t=0;(function frame(){x.clearRect(0,0,c.width,c.height);p.forEach(a=>{a.y+=a.v;a.r+=.1;x.save();x.translate(a.x+Math.sin(a.r)*17,a.y);x.rotate(a.r);x.fillStyle=a.c;x.fillRect(0,0,a.s,a.s*.65);x.restore();});if(++t<210)requestAnimationFrame(frame);else c.remove();})();};
window.bindFx=()=>{const b=document.getElementById("fxb");if(!b)return;const paint=()=>{const on=window.fxOn();b.textContent=on?"🔊 الصوت":"🔇 الصوت";b.setAttribute("aria-pressed",String(on));};paint();b.onclick=()=>{window.toggleFx();paint();if(window.fxOn())unlockFx();};};
