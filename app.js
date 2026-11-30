/* Social Protection Fund - live quiz app */
const $ = id => document.getElementById(id);
const sampleQuestions = [
 {text:"ما عاصمة سلطنة عُمان؟", options:["صلالة","مسقط","نزوى","صحار"], correct:1},
 {text:"ما الكوكب المعروف بالكوكب الأحمر؟", options:["الزهرة","المريخ","المشتري","زحل"], correct:1},
 {text:"ما ناتج 9 × 7؟", options:["56","63","72","69"], correct:1}
];
let db=null, auth=null, roomRef=null, roomCode=null, role=null, myUid=null, myName="", roomData=null;
let timerHandle=null, localDeadline=0, unsubscribe=null, lastQuestion=-1, answered=false, hostTimerStarted=false;
const configured = window.FIREBASE_CONFIG && !String(window.FIREBASE_CONFIG.apiKey).includes("YOUR_");
function show(id){document.querySelectorAll(".screen").forEach(x=>x.classList.remove("active"));$(id).classList.add("active");window.scrollTo({top:0,behavior:"smooth"});}
function setConnection(ok,msg){$("connection").textContent=ok?"● متصل":"● "+(msg||"غير متصل");$("connection").classList.toggle("ok",ok);}
function beep(freq=650,duration=.16){try{const c=new(window.AudioContext||window.webkitAudioContext)(),o=c.createOscillator(),g=c.createGain();o.frequency.value=freq;g.gain.value=.06;o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+duration);}catch(e){}}
function fanfare(){[523,659,784,1047].forEach((f,i)=>setTimeout(()=>beep(f,.18),i*110));}
function code(){return Math.random().toString(36).slice(2,7).toUpperCase();}
function safe(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function escapeText(s){return safe(s);}
function requireFirebase(){if(!configured){alert("يرجى أولاً وضع إعدادات Firebase في ملف firebase-config.js. راجع README.md.");return false;}if(!db){alert("لم يتم الاتصال بخدمة Firebase. تحقق من إعدادات المشروع والإنترنت.");return false;}return true;}
async function initFirebase(){
 if(!configured){setConnection(false,"أضف إعدادات Firebase");return;}
 try{firebase.initializeApp(window.FIREBASE_CONFIG);auth=firebase.auth();db=firebase.database();await auth.signInAnonymously();myUid=auth.currentUser.uid;setConnection(true);}
 catch(e){setConnection(false,"تعذر الاتصال");console.error(e);alert("تعذر الاتصال بـ Firebase: "+e.message);}
}
function editorRender(){
 const wrap=$("editorQuestions");wrap.innerHTML="";
 sampleQuestions.forEach((q,i)=>{const card=document.createElement("div");card.className="q-card";card.innerHTML=`<div class="q-card-head"><b>السؤال ${i+1}</b><button class="btn ghost small" data-remove="${i}">حذف</button></div><label>نص السؤال</label><input class="big-input" data-question="${i}" value="${safe(q.text)}"><div class="option-grid">${q.options.map((o,j)=>`<div class="option-row"><input type="radio" name="correct${i}" value="${j}" ${j===q.correct?"checked":""}><input type="text" class="option-text" data-option="${i}-${j}" value="${safe(o)}" placeholder="الخيار ${j+1}"></div>`).join("")}</div><small class="muted">حدد الإجابة الصحيحة من الدائرة.</small>`;wrap.appendChild(card);});
 wrap.querySelectorAll("[data-remove]").forEach(b=>b.onclick=()=>{sampleQuestions.splice(+b.dataset.remove,1);editorRender();});
 $("questionCount").textContent=sampleQuestions.length+" أسئلة";
}
function readQuestions(){
 const arr=sampleQuestions.map((q,i)=>({text:$(`[data-question="${i}"]`).value.trim(),options:q.options.map((_,j)=>$(`[data-option="${i}-${j}"]`).value.trim()),correct:+document.querySelector(`input[name="correct${i}"]:checked`).value}));
 return arr;
}
$("hostBtn").onclick=()=>{editorRender();show("hostSetup");};
$("joinOpenBtn").onclick=()=>show("join");
$("homeBtn").onclick=()=>show("home");
document.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>show(b.dataset.go));
$("addQuestionBtn").onclick=()=>{const q={text:"",options:["","","",""],correct:0};sampleQuestions.push(q);editorRender();};
$("joinBtn").onclick=joinRoom;
$("roomCodeInput").addEventListener("input",e=>e.target.value=e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,""));
async function createRoom(){
 if(!requireFirebase())return;
 const questions=readQuestions(),title=$("quizTitle").value.trim()||"مسابقة تفاعلية",seconds=Math.max(5,Math.min(90,+$("secondsInput").value||20));
 if(!questions.length||questions.some(q=>!q.text||q.options.some(x=>!x))){$("setupError").textContent="أكمل جميع الأسئلة والخيارات الأربعة.";return;}
 $("setupError").textContent="";
 roomCode=code();role="host";roomRef=db.ref("rooms/"+roomCode);
 const data={title,seconds,questions,status:"lobby",createdAt:firebase.database.ServerValue.TIMESTAMP,hostUid:myUid,players:{},current:0,deadline:0,answers:{},scores:{}};
 try{await roomRef.set(data);$("lobbyTitle").textContent=title;$("roomCode").textContent=roomCode;$("codeLarge").textContent=roomCode;
 const url=new URL(location.href);url.searchParams.set("room",roomCode);$("qr").innerHTML="";new QRCode($("qr"),{text:url.toString(),width:190,height:190,colorDark:"#10182b",colorLight:"#ffffff",correctLevel:QRCode.CorrectLevel.H});
 $("copyLinkBtn").onclick=()=>navigator.clipboard.writeText(url.toString()).then(()=>alert("تم نسخ رابط الانضمام"));
 listenRoom();show("lobby");
 }catch(e){$("setupError").textContent="فشل إنشاء الغرفة: "+e.message;}
}
$("createRoomBtn").onclick=createRoom;
async function joinRoom(){
 if(!requireFirebase())return;
 const c=$("roomCodeInput").value.trim().toUpperCase(),name=$("playerNameInput").value.trim();
 $("joinError").textContent="";
 if(c.length<4||!name){$("joinError").textContent="أدخل رمز الغرفة واسمك.";return;}
 const ref=db.ref("rooms/"+c);
 try{const snap=await ref.once("value");if(!snap.exists()||snap.val().status==="finished"){throw new Error("الغرفة غير موجودة أو انتهت.");}
 roomCode=c;roomRef=ref;role="player";myName=name.slice(0,22);const data=snap.val();
 if(data.status!=="lobby")throw new Error("بدأت المسابقة بالفعل.");
 await ref.child("players/"+myUid).set({name:myName,score:0,joinedAt:firebase.database.ServerValue.TIMESTAMP});
 $("welcomeName").textContent="أهلاً "+myName;listenRoom();show("playerWait");
 }catch(e){$("joinError").textContent=e.message;}
}
async function listenRoom(){
 if(unsubscribe)roomRef.off("value",unsubscribe);
 unsubscribe=snap=>{if(!snap.exists()){setConnection(false,"انتهت الغرفة");return;}roomData=snap.val();renderRoom();};
 roomRef.on("value",unsubscribe);
}
function playersArray(){const p=roomData?.players||{};return Object.entries(p).map(([uid,v])=>({uid,...v})).sort((a,b)=>(b.score||0)-(a.score||0));}
function leaderboard(target){const list=playersArray();$(target).innerHTML=list.length?list.map((p,i)=>`<div class="leader-row"><span><b class="rank">${["🥇","🥈","🥉"][i]||"#"+(i+1)}</b>${safe(p.name)}</span><b>${p.score||0} نقطة</b></div>`).join(""):"<p class='muted'>لا يوجد مشاركون بعد.</p>";}
function renderRoom(){
 if(!roomData)return;setConnection(true);
 if(role==="host"&&roomData.status==="lobby"){
  const list=playersArray();$("playerCount").textContent=list.length;$("startGameBtn").disabled=!list.length;
  $("lobbyPlayers").innerHTML=list.length?list.map(p=>`<span class="player-chip">👤 ${safe(p.name)}</span>`).join(""):"<p class='muted'>بانتظار أول مشارك...</p>";
 }
 if(roomData.status==="question"){
  if(role==="host"){show("hostGame");if(lastQuestion!==roomData.current)renderHostQuestion();else{updateAnswerStats();leaderboard("liveLeaderboard");}}
  else {show("playerGame");if(lastQuestion!==roomData.current)renderPlayerQuestion();}
 }
 if(roomData.status==="review"){
  if(role==="host"){show("hostGame");renderReview();}
  else {show("playerWait");$("playerWaitStatus").textContent="انتهى السؤال. انتظر السؤال التالي.";}
 }
 if(roomData.status==="finished"){renderFinal();show(role==="host"?"final":"final");}
}
$("startGameBtn").onclick=async()=>{await roomRef.update({status:"question",current:0,answers:{},deadline:Date.now()+roomData.seconds*1000});};
function renderHostQuestion(){
 const idx=roomData.current,q=roomData.questions[idx];if(!q)return;
 $("hostQuestionNo").textContent=`السؤال ${idx+1} من ${roomData.questions.length}`;$("hostQuestion").textContent=q.text;
 $("hostAnswers").innerHTML=q.options.map((a,i)=>`<div class="answer-btn" style="display:grid;place-items:center">${["▲","◆","●","■"][i]} ${safe(a)}</div>`).join("");
 $("hostPlayerCount").textContent=playersArray().length+" مشارك";updateAnswerStats();leaderboard("liveLeaderboard");
 $("nextQuestionBtn").hidden=true;$("hostFeedback").textContent="";startCountdown("hostTimer","hostProgress",()=>closeQuestion());
 if(lastQuestion!==idx){lastQuestion=idx;beep(500,.22);}
}
function renderPlayerQuestion(){
 const idx=roomData.current,q=roomData.questions[idx];if(!q)return;
 $("playerQuestionNo").textContent=`السؤال ${idx+1} من ${roomData.questions.length}`;$("playerQuestion").textContent=q.text;
 $("myScore").textContent=(roomData.players?.[myUid]?.score)||0;
 const already=!!roomData.answers?.[idx]?.[myUid];answered=already;
 $("playerFeedback").textContent=already?"تم تسجيل إجابتك. انتظر بقية المشاركين.":"اختر الإجابة بسرعة!";
 $("playerAnswers").innerHTML=q.options.map((a,i)=>`<button class="answer-btn" data-choice="${i}" ${already?"disabled":""}>${["▲","◆","●","■"][i]} ${safe(a)}</button>`).join("");
 $("playerAnswers").querySelectorAll("[data-choice]").forEach(b=>b.onclick=()=>sendAnswer(+b.dataset.choice));
 startCountdown("playerTimer","playerProgress",()=>{$("playerFeedback").textContent="انتهى الوقت!";disablePlayerAnswers();});
 if(lastQuestion!==idx){lastQuestion=idx;beep(500,.22);}
}
function startCountdown(timerId,progressId,onEnd){
 clearInterval(timerHandle);localDeadline=roomData.deadline||Date.now()+roomData.seconds*1000;
 const tick=()=>{const left=Math.max(0,Math.ceil((localDeadline-Date.now())/1000));$(timerId).textContent=left;$(timerId).classList.toggle("urgent",left<=5);$(progressId).style.width=(100*(1-left/roomData.seconds))+"%";if(left<=0){clearInterval(timerHandle);onEnd();}};
 tick();timerHandle=setInterval(tick,200);
}
async function sendAnswer(choice){
 if(answered||Date.now()>roomData.deadline)return;answered=true;disablePlayerAnswers();const idx=roomData.current;
 const answerRef=roomRef.child("answers/"+idx+"/"+myUid);
 try{await answerRef.set({choice,at:Date.now()});$("playerFeedback").textContent="تم إرسال إجابتك ✓";beep(720,.12);}catch(e){$("playerFeedback").textContent="تعذر إرسال الإجابة. حاول مجدداً.";}
}
function disablePlayerAnswers(){$("playerAnswers").querySelectorAll("button").forEach(b=>b.disabled=true);}
function updateAnswerStats(){const count=Object.keys(roomData.answers?.[roomData.current]||{}).length;$("answeredCount").textContent=count+" إجابة";}
async function closeQuestion(){
 if(role!=="host"||!roomData||roomData.status!=="question")return;
 const idx=roomData.current,q=roomData.questions[idx],answers=roomData.answers?.[idx]||{},updates={};
 Object.entries(answers).forEach(([uid,a])=>{if(a.choice===q.correct){const elapsed=Math.max(0,roomData.seconds*1000-(a.at-(roomData.deadline-roomData.seconds*1000)));const points=500+Math.round(500*Math.max(0,1-elapsed/(roomData.seconds*1000)));const current=roomData.players?.[uid]?.score||0;updates["players/"+uid+"/score"]=current+points;}});
 await roomRef.update({status:"review",...updates});
 $("hostFeedback").textContent="انتهى الوقت! الإجابة الصحيحة: "+q.options[q.correct];$("nextQuestionBtn").hidden=false;leaderboard("liveLeaderboard");beep(300,.4);
}
function renderReview(){
 const q=roomData.questions[roomData.current];
 $("hostQuestionNo").textContent=`مراجعة السؤال ${roomData.current+1} من ${roomData.questions.length}`;
 $("hostQuestion").textContent=q.text;
 $("hostAnswers").innerHTML=q.options.map((a,i)=>`<div class="answer-btn ${i===q.correct?"correct":""}" style="display:grid;place-items:center">${["▲","◆","●","■"][i]} ${safe(a)} ${i===q.correct?"✓":""}</div>`).join("");
 $("hostTimer").textContent="✓";$("hostFeedback").textContent="الإجابة الصحيحة: "+q.options[q.correct];
 $("nextQuestionBtn").hidden=false;$("nextQuestionBtn").textContent=roomData.current===roomData.questions.length-1?"عرض النتائج 🏆":"السؤال التالي ←";
 leaderboard("liveLeaderboard");
}
$("nextQuestionBtn").onclick=async()=>{if(roomData.current<roomData.questions.length-1){lastQuestion=-1;await roomRef.update({status:"question",current:roomData.current+1,deadline:Date.now()+roomData.seconds*1000});}else{await roomRef.update({status:"finished"});}};
function renderFinal(){
 $("finalTitle").textContent=roomData.title||"المسابقة";const list=playersArray();
 $("finalBoard").innerHTML=list.map((p,i)=>`<div class="leader-row"><span><b class="rank">${["🥇","🥈","🥉"][i]||"#"+(i+1)}</b>${safe(p.name)}</span><b>${p.score||0} نقطة</b></div>`).join("");
 if(role==="player")$("newQuizBtn").hidden=true;else $("newQuizBtn").hidden=false;
 fanfare();
}
$("newQuizBtn").onclick=()=>{clearInterval(timerHandle);if(roomRef)roomRef.off();role=null;roomRef=null;roomData=null;lastQuestion=-1;show("home");};
window.addEventListener("load",async()=>{await initFirebase();const room=new URLSearchParams(location.search).get("room");if(room){$("roomCodeInput").value=room.toUpperCase();show("join");}});
