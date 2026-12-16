const $=id=>document.getElementById(id);
let db,code,room={},people={},scores={},answers={},timer=null,lastState="",peoplePrimed=false,answersPrimed=false;
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function announceArena(title,detail){
  const toast=$("arenaToast");
  if(toast){toast.querySelector("strong").textContent=title;toast.querySelector("span").textContent=detail||"";toast.classList.remove("show");void toast.offsetWidth;toast.classList.add("show");clearTimeout(window._arenaToastTimer);window._arenaToastTimer=setTimeout(()=>toast.classList.remove("show"),2600);}
  const feed=$("arenaFeed");
  if(feed){const item=document.createElement("div");item.className="arena-feed-item";const strong=document.createElement("b"),span=document.createElement("span");strong.textContent=title;span.textContent=detail||"";item.append(strong,span);feed.prepend(item);while(feed.children.length>5)feed.lastElementChild.remove();}
}
function init(){
  bindFx();firebase.initializeApp(window.FIREBASE_CONFIG);db=firebase.database();trackOffset(db);
  firebase.auth().signInAnonymously().then(()=>{
    code=(new URLSearchParams(location.search).get("room")||"").toUpperCase();$("displayCode").textContent=code;
    if(!code){$("displayStatus").textContent="أضف رمز المسابقة إلى الرابط";return;}
    db.ref("rooms/"+code).on("value",s=>{room=s.val()||{};render();});
    db.ref("participants/"+code).on("value",s=>{
      const next=s.val()||{};
      if(peoplePrimed)Object.keys(next).forEach(id=>{if(!people[id]){window.fxEvent("join");announceArena("انضم متسابق جديد",next[id]?.name||"أهلاً بك في التحدي");}});
      people=next;peoplePrimed=true;renderBoard();
    });
    db.ref("scores/"+code).on("value",s=>{scores=s.val()||{};renderBoard();});
    db.ref("answers/"+code).on("value",s=>{
      const next=s.val()||{};
      if(answersPrimed)Object.keys(next[room.current]||{}).forEach(id=>{if(!((answers[room.current]||{})[id])){window.fxEvent("answer");announceArena("وصلت إجابة",people[id]?.name||"مشارك");}});
      answers=next;answersPrimed=true;
    });
  }).catch(()=>{$("displayStatus").textContent="تعذر الاتصال بالمسابقة";});
}
function render(){
  if(!room.status)return;
  const state=room.status,index=room.current||0,q=state==="lobby"||state==="finished"?null:room.questions?.[index],lb=$("lobbyBox"),phase=state+"|"+index,fresh=phase!==lastState;
  if(fresh){
    lastState=phase;document.body.dataset.phase=state;window.fxScene(state==="lesson"?"lobby":state);
    if(state==="question"){window.fxEvent("questionStart");window.fxEvent("countdown");announceArena("بدأ التحدي","السؤال "+(index+1));}
    if(state==="review"){const entries=Object.values(answers[index]||{});if(room.mode==="exam"){announceArena("تم تسجيل الإجابات","لن يتم كشف الحلول قبل انتهاء الاختبار.");}else{const correct=entries.filter(a=>+a.choice===+(room.reveal?.correctIndex)).length;window.fxEvent("reveal",{correct,total:entries.length});if(correct&&correct>=entries.length-correct)window.fxEvent("correct");else if(entries.length>correct)window.fxEvent("wrong");announceArena("تم كشف الإجابة","الإجابات الصحيحة: "+correct+" من "+entries.length);}}
    if(state==="finished"){window.fxEvent("win");if(room.mode!=="exam"||room.resultsPublished)window.confetti();announceArena(room.mode==="exam"?"انتهى الاختبار":"انتهت المسابقة",room.mode==="exam"?(room.resultsPublished?"تم نشر النتائج":"النتائج بانتظار النشر"):"تهانينا للفائزين وأصحاب المراكز الأولى");}
  }
  if(state==="lobby"){
    if(!lb.dataset.on){lb.dataset.on="1";lb.innerHTML='<div class="pin lobby-pin">'+esc(code)+'</div><div id="dq" class="qr-large"></div><p class="muted">امسح الرمز للانضمام إلى المسابقة</p><div class="lobby-pulse">استعدوا… التحدي على وشك البدء</div>';const u=new URL("index.html",location.href);u.searchParams.set("room",code);new QRCode($("dq"),{text:u.toString(),width:190,height:190,correctLevel:QRCode.CorrectLevel.H});}
    $("displayQuestion").textContent="بانتظار بدء المسابقة";$("displayAnswers").innerHTML="";
  }else if(state==="finished"){
    $("displayQuestion").textContent=room.mode==="exam"&&!room.resultsPublished?"تم إنهاء الاختبار — النتائج بانتظار النشر":"🏆 "+(room.mode==="exam"?"نتائج الاختبار":"لحظة التتويج");$("displayAnswers").innerHTML="";$("displayLesson").textContent="";if(room.mode!=="exam"||room.resultsPublished)podium();else $("lobbyBox").innerHTML="<p class=muted>سيتم إعلان النتائج بعد اعتمادها من المنظّم.</p>";
  }else{lb.innerHTML="";delete lb.dataset.on;}
  $("displayTitle").textContent=room.title||"المسابقة";
  $("displayStatus").textContent=(state==="review"&&room.mode==="exam"?"انتقال بين الأسئلة":state==="finished"&&room.mode==="exam"?(room.resultsPublished?"نتائج الاختبار":"بانتظار نشر النتائج"):({lobby:"القاعة مفتوحة · بانتظار المشاركين",lesson:"فقرة معرفية",question:"السؤال مباشر الآن",review:"كشف الإجابات",finished:"أبطال ساحة التحدي"})[state]||state);
  if(state==="lesson"&&q){$("displayLesson").textContent=(q.lessonTitle||"")+"\n"+(q.lesson||"")+"\n"+(q.example||"");$("displayQuestion").textContent="استعد للسؤال التالي";$("displayAnswers").innerHTML="";}
  else if(q){$("displayLesson").textContent="";if(state==="review"&&room.mode==="exam"){$("displayQuestion").textContent="تم تسجيل الإجابات — لا يتم كشف الحلول أثناء الاختبار";$("displayAnswers").innerHTML="";}else{$("displayQuestion").textContent=q.text;$("displayAnswers").innerHTML=q.options.map((v,i)=>'<div class="answer-btn reveal-option">'+["▲","◆","●","■"][i]+" "+esc(v)+"</div>").join("");if(state==="review"&&room.reveal)$( "displayAnswers").children[+room.reveal.correctIndex]?.classList.add("correct");}}
  if(state==="question"){
    clearInterval(timer);const end=+room.deadline;let last=-1;
    const tick=()=>{const n=Math.max(0,Math.ceil((end-srvNow())/1000));$("displayTimer").textContent=n+" ث";if(n!==last){window.fxUrgency(n);last=n;}};
    tick();timer=setInterval(tick,200);
  }else{clearInterval(timer);$("displayTimer").textContent="";}
}
function podium(){
  const l=Object.entries(people).map(([i,p])=>({n:p.name,s:+(scores[i]||0)})).sort((a,b)=>b.s-a.s).slice(0,3),unit=room.mode==="exam"?"درجة":"نقطة";
  $("lobbyBox").innerHTML='<div class="podium">'+[1,0,2].map(i=>l[i]?'<div class="pd p'+i+'"><b>'+["🥇","🥈","🥉"][i]+'</b><span>'+esc(l[i].n)+'</span><em>'+l[i].s+' '+unit+'</em></div>':"").join("")+'</div>';
}
function renderBoard(){
  if(room.status==="finished"&&(room.mode!=="exam"||room.resultsPublished))podium();
  const list=Object.entries(people).map(([id,p])=>({name:p.name,score:+(scores[id]||0)})).sort((a,b)=>b.score-a.score);
  $("displayCount").textContent=list.length+" مشارك";
  const wall=$("lobbyPlayers");if(wall)wall.innerHTML=room.status==="lobby"?list.map(p=>'<span class="chip">'+esc(p.name)+'</span>').join(""):"";
  if(room.mode==="exam"&&!room.resultsPublished){$("displayBoard").innerHTML="<p class='muted'>تظهر درجات المشاركين بعد نشر النتائج.</p>";return;}
  const unit=room.mode==="exam"?"درجة":"نقطة";$("displayBoard").innerHTML=list.slice(0,8).map((p,i)=>'<div class="leader-row"><span>'+(["🥇","🥈","🥉"][i]||"#"+(i+1))+" "+esc(p.name)+'</span><b>'+p.score+" "+unit+'</b></div>').join("")||"<p class='muted'>بانتظار المشاركين...</p>";
}
window.addEventListener("load",init);
