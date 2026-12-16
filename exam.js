"use strict";

(() => {
  const appRoot = document.getElementById("examApp");
  const sessionId = new URLSearchParams(location.search).get("session") || "";
  let auth;
  let functions;
  let authReady;
  let activeAttempt = null;
  let timerHandle = null;
  let saveHandle = null;
  let saving = false;
  const storageKey = "spf-official-exam-attempt:" + sessionId;

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);

  function showError(id, message) {
    const node = document.getElementById(id);
    if (node) node.textContent = message || "";
  }

  function init() {
    if (!sessionId) {
      showError("startError", "رابط الاختبار غير مكتمل. افتح رابط QR المخصص للاختبار.");
      return;
    }
    try {
      if (!window.FIREBASE_CONFIG) throw new Error("Firebase configuration unavailable");
      if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
      auth = firebase.auth();
      functions = firebase.app().functions("us-central1");
      const startButton = document.getElementById("startButton");
      startButton.disabled = true;
      authReady = auth.signInAnonymously().then(async () => {
        const recovered = await recoverAttempt();
        if (!recovered) {
          startButton.disabled = false;
          document.getElementById("startForm").addEventListener("submit", begin);
        }
      }).catch(() => {
        showError("startError", "تعذر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.");
      });
    } catch (error) {
      showError("startError", "تعذر تهيئة بوابة الاختبار.");
      console.error(error);
    }
  }

  async function begin(event) {
    event.preventDefault();
    const button = document.getElementById("startButton");
    const employeeNumber = document.getElementById("employeeNumber").value.trim();
    if (!employeeNumber) return;
    button.disabled = true;
    showError("startError", "");
    try {
      await authReady;
      if (!auth.currentUser) await auth.signInAnonymously();
      const result = await functions.httpsCallable("beginExamAttempt")({ sessionId, employeeNumber });
      activeAttempt = result.data;
      try { localStorage.setItem(storageKey, activeAttempt.attemptId); } catch (error) {}
      renderAttempt();
    } catch (error) {
      showError("startError", error.message || "تعذر بدء الاختبار. تحقق من الرقم الوظيفي ورمز الاختبار.");
      button.disabled = false;
    }
  }

  async function recoverAttempt() {
    let attemptId = "";
    try { attemptId = localStorage.getItem(storageKey) || ""; } catch (error) {}
    if (!attemptId) return false;
    const button = document.getElementById("startButton");
    if (button) button.disabled = true;
    try {
      const result = await functions.httpsCallable("getMyExamAttempt")({ attemptId });
      const data = result.data;
      if (data.status === "published") {
        renderPublishedResult(data.result);
      } else if (data.status === "submitted") {
        renderWaitingResult();
      } else {
        activeAttempt = data;
        renderAttempt();
      }
    } catch (error) {
      showError("startError", error.message || "تعذر استعادة المحاولة السابقة. أعد تحميل الصفحة.");
    }
    return true;
  }

  function renderWaitingResult() {
    appRoot.innerHTML = `
      <section class="exam-panel exam-complete">
        <div class="exam-complete-mark">✓</div>
        <h1>تم تسليم إجابتك</h1>
        <p>تم حفظ المحاولة بنجاح. لن تظهر الدرجة أو الإجابات الصحيحة إلا بعد اعتماد النتائج وإعلانها.</p>
        <button class="exam-primary" id="checkPublishedResult">التحقق من إعلان النتيجة</button>
        <p id="resultCheckStatus" class="exam-muted"></p>
      </section>`;
    document.getElementById("checkPublishedResult").addEventListener("click", checkPublishedResult);
  }

  async function checkPublishedResult() {
    const status = document.getElementById("resultCheckStatus");
    const button = document.getElementById("checkPublishedResult");
    button.disabled = true;
    try {
      const attemptId = localStorage.getItem(storageKey);
      const result = await functions.httpsCallable("getMyExamAttempt")({ attemptId });
      if (result.data.status === "published") renderPublishedResult(result.data.result);
      else status.textContent = "لم تُعلن النتائج بعد. يمكنك التحقق لاحقاً.";
    } catch (error) {
      status.textContent = error.message || "تعذر التحقق من النتيجة.";
    } finally {
      if (document.getElementById("checkPublishedResult")) document.getElementById("checkPublishedResult").disabled = false;
    }
  }

  function renderPublishedResult(result) {
    appRoot.innerHTML = `
      <section class="exam-panel exam-complete">
        <div class="exam-complete-mark">✓</div>
        <h1>تم إعلان نتيجة الاختبار</h1>
        <p>الدرجة النهائية: <strong>${Number(result.totalScore)}</strong></p>
        <p>الترتيب: <strong>${Number(result.rank)}</strong></p>
        <p class="exam-note">تم اعتماد النتيجة وإعلانها من الجهة المختصة.</p>
      </section>`;
  }

  function renderAttempt() {
    const questions = activeAttempt.questions || [];
    appRoot.innerHTML = `
      <section class="exam-intro">
        <p class="exam-kicker">جلسة اختبار رسمية</p>
        <h1>${escapeHtml(activeAttempt.title || "الاختبار الرسمي")}</h1>
        <p>مرحباً ${escapeHtml(activeAttempt.candidateName)}. تم التحقق من أهليتك.</p>
      </section>
      <section class="exam-panel exam-active">
        <div class="exam-timer-row"><span>الوقت المتبقي</span><strong id="examTimer">--:--</strong></div>
        <form id="answersForm">
          <div id="questionList">${questions.map(renderQuestion).join("")}</div>
          <p id="saveStatus" class="exam-muted" aria-live="polite">تُحفظ إجاباتك تلقائياً.</p>
          <button class="exam-primary" id="submitButton" type="submit">تسليم الإجابات النهائية</button>
          <p id="submitError" class="exam-error" role="alert"></p>
        </form>
      </section>`;
    const form = document.getElementById("answersForm");
    restoreAnswers();
    form.addEventListener("input", scheduleSave);
    form.addEventListener("change", scheduleSave);
    form.addEventListener("submit", submit);
    startTimer();
  }

  function renderQuestion(question, index) {
    const title = `<div class="exam-question"><div class="exam-question-heading"><span>السؤال ${index + 1}</span><b>${Number(question.points)} درجة</b></div><h2>${escapeHtml(question.prompt)}</h2>`;
    if (question.type === "multiple_choice") {
      return title + `<div class="exam-options">${(question.options || []).map((option, choice) => `
        <label class="exam-option"><input type="radio" name="q-${index}" value="${choice}"><span>${escapeHtml(option)}</span></label>`).join("")}</div></div>`;
    }
    return title + `<textarea name="q-${index}" maxlength="${Number(question.maxLength) || 2000}" rows="4" placeholder="اكتب إجابتك هنا"></textarea></div>`;
  }

  function collectAnswers() {
    const answers = {};
    (activeAttempt.questions || []).forEach((question, index) => {
      if (question.type === "multiple_choice") {
        const selected = document.querySelector(`input[name="q-${index}"]:checked`);
        if (selected) answers[index] = Number(selected.value);
      } else {
        const field = document.querySelector(`textarea[name="q-${index}"]`);
        if (field) answers[index] = field.value;
      }
    });
    return answers;
  }

  function restoreAnswers() {
    const saved = activeAttempt.answers || {};
    for (const [index, item] of Object.entries(saved)) {
      const question = activeAttempt.questions[Number(index)];
      if (!question) continue;
      if (question.type === "multiple_choice" && item && item.value !== null) {
        const input = document.querySelector(`input[name="q-${index}"][value="${Number(item.value)}"]`);
        if (input) input.checked = true;
      } else if (question.type === "short_text") {
        const field = document.querySelector(`textarea[name="q-${index}"]`);
        if (field) field.value = item && item.value || "";
      }
    }
  }

  function scheduleSave() {
    clearTimeout(saveHandle);
    saveHandle = setTimeout(saveProgress, 500);
  }

  async function saveProgress() {
    if (!activeAttempt || saving) return;
    saving = true;
    showError("saveStatus", "جارٍ حفظ إجاباتك…");
    try {
      await functions.httpsCallable("saveExamAttemptProgress")({
        attemptId: activeAttempt.attemptId,
        answers: collectAnswers()
      });
      showError("saveStatus", "تم حفظ الإجابات.");
    } catch (error) {
      showError("saveStatus", "تعذر حفظ بعض الإجابات. تحقق من الاتصال.");
    } finally {
      saving = false;
    }
  }

  function startTimer() {
    const tick = () => {
      const remaining = Math.max(0, Number(activeAttempt.expiresAt) - Date.now());
      const seconds = Math.ceil(remaining / 1000);
      const node = document.getElementById("examTimer");
      if (node) {
        node.textContent = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
        node.classList.toggle("exam-time-low", seconds <= 60);
      }
      if (seconds <= 0) {
        clearInterval(timerHandle);
        submit(null, true);
      }
    };
    tick();
    timerHandle = setInterval(tick, 1000);
  }

  async function submit(event, automatic = false) {
    if (event) event.preventDefault();
    const button = document.getElementById("submitButton");
    if (!button || button.disabled) return;
    button.disabled = true;
    clearTimeout(saveHandle);
    clearInterval(timerHandle);
    showError("submitError", "");
    try {
      const answers = collectAnswers();
      await functions.httpsCallable("submitExamAttempt")({ attemptId: activeAttempt.attemptId, answers });
      renderWaitingResult();
    } catch (error) {
      button.disabled = false;
      showError("submitError", error.message || "تعذر تسليم الإجابات. حاول مرة أخرى.");
      if (Date.now() < Number(activeAttempt.expiresAt)) timerHandle = setInterval(() => {
        const node = document.getElementById("examTimer");
        if (node) {
          const seconds = Math.max(0, Math.ceil((Number(activeAttempt.expiresAt) - Date.now()) / 1000));
          node.textContent = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
        }
      }, 1000);
    }
  }

  window.addEventListener("DOMContentLoaded", init);
})();
