const $=id=>document.getElementById(id);
let db,code,room={},people={},scores={},answers={},timer=null,lastState="",peoplePrimed=false,answersPrimed=false;
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function init(){
  bindFx();firebase.initializeApp(window.FIREBASE_CONFIG);db=firebase.database();trackOffset(db);
  firebase.auth().signInAnonymously().then(()=>{
    code=(new URLSearchParams(location.search).get("room")||"").toUpperCase();$("displayCode").textContent=code;if(!code)return;
    db.ref("rooms/"+code).on("value",s=>{room=s.val()||{};render();});
    db.ref("participants/"+code).on("value",s=>{const next=s.val()||{};if(peoplePrimed)Object.keys(next).forEach(id=>{if(!people[id])window.fxEvent("join");});people=next;peoplePrimed=true;renderBoard();});
    db.ref("scores/"+code).on("value",s=>{scores=s.val()||{};renderBoard();});
    db.ref("answers/"+code).on("value",s=>{const next=s.val()||{};if(answersPrimed)Object.keys(next[room.current]||{}).forEach(id=>{if(!((answers[room.current]||{})[id]))window.fxEvent("answer");});answers=next;answersPrimed=true;});
  }).catch(()=>{$("displayStatus").textContent="تعذر الاتصال بالمسابقة";});
}
function render(){
  if(!room.status)return;
  const state=room.status,index=room.current||0,q=state==="lobby"||state==="finished"?null:room.questions?.[index],lb=$("lobbyBox"),phase=state+"|"+index,fresh=phase!==lastState;
  if(fresh){
    lastState=phase;document.body.dataset.phase=state;window.fxScene(state==="lesson"?"lobby":state);
    if(state==="question"){window.fxEvent("start");window.fxEvent("countdown");}
    if(state==="review"){const entries=Object.values(answers[index]||{}),correct=entries.filter(a=>+a.choice===+(room.reveal?.correctIndex)).length;window.fxEvent("reveal",{correct,total:entries.length});if(correct&&correct>=entries.length-correct)window.fxEvent("correct");else if(entries.length>correct)window.fxEvent("wrong");}
    if(state==="finished"){window.fxEvent("win");window.confetti();}
  }
  if(state==="lobby"){
    if(!lb.dataset.on){lb.dataset.on="1";lb.innerHTML='<div class="pin lobby-pin">'+esc(code)+'</div><div id="dq" class="qr-large"></div><p class="muted">امسح الرمز للانضمام</p><div class="lobby-pulse">المسابقة على وشك البدء</div>';const u=new URL("index.html",location.href);u.searchParams.set("room",code);new QRCode($("dq"),{text:u.toString(),width:190,height:190});}
    $("displayQuestion").textContent="بانتظار بدء المسابقة";$("displayAnswers").innerHTML="";
  }else if(state==="finished"){
    $("displayQuestion").textContent="🏆 الفائزون";$("displayAnswers").innerHTML="";$("displayLesson").textContent="";podium();
  }else{lb.innerHTML="";delete lb.dataset.on;}
  $("displayTitle").textContent=room.title||"المسابقة";
  $("displayStatus").textContent=({lobby:"بانتظار المشاركين",lesson:"فقرة معرفية",question:"سؤال مباشر",review:"مراجعة الإجابة",finished:"لحظة إعلان الفائزين"})[state]||state;
  if(state==="lesson"&&q){$("displayLesson").textContent=(q.lessonTitle||"")+"\n"+(q.lesson||"")+"\n"+(q.example||"");$("displayQuestion").textContent="استعد للسؤال التالي";$("displayAnswers").innerHTML="";}
  else if(q){$("displayLesson").textContent="";$("displayQuestion").textContent=q.text;$("displayAnswers").innerHTML=q.options.map((v,i)=>'<div class="answer-btn reveal-option">'+["▲","◆","●","■"][i]+" "+esc(v)+"</div>").join("");if(state==="review"&&room.reveal)$("displayAnswers").children[+room.reveal.correctIndex]?.classList.add("correct");}
  if(state==="question"){
    clearInterval(timer);const end=+room.deadline;let last=-1;
    const tick=()=>{const n=Math.max(0,Math.ceil((end-srvNow())/1000));$("displayTimer").textContent=n+" ث";if(n!==last){window.fxUrgency(n);last=n;}};
    tick();timer=setInterval(tick,200);
  }else{clearInterval(timer);$("displayTimer").textContent="";}
}
function podium(){const l=Object.entries(people).map(([i,p])=>({n:p.name,s:+(scores[i]||0)})).sort((a,b)=>b.s-a.s).slice(0,3);$("lobbyBox").innerHTML='<div class="podium">'+[1,0,2].map(i=>l[i]?'<div class="pd p'+i+'"><b>'+["🥇","🥈","🥉"][i]+'</b><span>'+esc(l[i].n)+'</span><em>'+l[i].s+'</em></div>':"").join("")+'</div>';}
function renderBoard(){if(room.status==="finished")podium();const list=Object.entries(people).map(([id,p])=>({name:p.name,score:+(scores[id]||0)})).sort((a,b)=>b.score-a.score);$("displayCount").textContent=list.length+" مشارك";$("displayBoard").innerHTML=list.map((p,i)=>'<div class="leader-row"><span>'+(["🥇","🥈","🥉"][i]||"#"+(i+1))+" "+esc(p.name)+'</span><b>'+p.score+' نقطة</b></div>').join("")||"<p class='muted'>بانتظار المشاركين...</p>";}
window.addEventListener("load",init);
