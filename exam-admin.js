"use strict";

(() => {
  let auth;
  let db;
  let functions;
  let currentRole = null;
  let currentUser = null;
  let questionCount = 0;
  let bankItems = {};

  const root = document.querySelector(".exam-shell");
  const call = name => functions.httpsCallable(name);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[c]);

  function renderMessage(message, kind = "info") {
    const old = document.getElementById("examNotice");
    if (old) old.remove();
    const node = document.createElement("p");
    node.id = "examNotice";
    node.className = "exam-notice " + kind;
    node.textContent = message;
    root.prepend(node);
  }

  function renderLogin() {
    root.innerHTML = `
      <section class="exam-intro"><p class="exam-kicker">دخول الموظفين المخولين</p><h1>إدارة الاختبارات الرسمية</h1><p>سجّل الدخول بحساب المنظم المعتمد.</p></section>
      <section class="exam-panel"><form id="examLogin">
        <label for="loginEmail">البريد الإلكتروني</label><input id="loginEmail" type="email" autocomplete="username" required>
        <label for="loginPassword">كلمة المرور</label><input id="loginPassword" type="password" autocomplete="current-password" required>
        <button class="exam-primary" type="submit">تسجيل الدخول</button><p id="loginError" class="exam-error"></p>
      </form></section>`;
    document.getElementById("examLogin").addEventListener("submit", async event => {
      event.preventDefault();
      const button = event.currentTarget.querySelector("button");
      button.disabled = true;
      try {
        await auth.signInWithEmailAndPassword(
          document.getElementById("loginEmail").value.trim(),
          document.getElementById("loginPassword").value
        );
      } catch (error) {
        document.getElementById("loginError").textContent = error.message || "تعذر تسجيل الدخول.";
        button.disabled = false;
      }
    });
  }

  async function loadAccess() {
    const result = await call("getMyExamAccess")();
    const access = result.data;
    if (access.role === "system_admin") {
      await call("bootstrapSystemAdmin")();
    }
    if (!access.active) {
      renderAccessRequest(access.requestStatus);
      return;
    }
    currentRole = access.role;
    renderDashboard();
    await loadExams();
  }

  function renderAccessRequest(status) {
    const message = status === "pending"
      ? "طلب الصلاحية قيد المراجعة من مدير النظام."
      : status === "rejected"
        ? "لم تتم الموافقة على طلب الصلاحية. يرجى التواصل مع إدارة النظام."
        : "حسابك لا يملك صلاحية إدارة الاختبارات. أرسل طلب اعتماد إلى مدير النظام.";
    root.innerHTML = `
      <section class="exam-intro"><p class="exam-kicker">اعتماد الصلاحيات</p><h1>طلب صلاحية المنظم</h1><p>${esc(message)}</p></section>
      ${status === "pending" || status === "rejected" ? "" : `
      <section class="exam-panel"><form id="accessRequest">
        <label for="organizerName">الاسم المعتمد</label><input id="organizerName" required maxlength="100" value="${esc(currentUser.displayName || "")}">
        <button class="exam-primary" type="submit">إرسال طلب الصلاحية</button><p id="requestError" class="exam-error"></p>
      </form></section>`}`;
    const form = document.getElementById("accessRequest");
    if (form) form.addEventListener("submit", async event => {
      event.preventDefault();
      try {
        await call("requestOrganizerAccess")({ displayName: document.getElementById("organizerName").value.trim() });
        renderMessage("تم إرسال الطلب، وسيظهر حسابك بعد اعتماد مدير النظام.", "success");
        form.remove();
      } catch (error) {
        document.getElementById("requestError").textContent = error.message || "تعذر إرسال الطلب.";
      }
    });
  }

  function renderDashboard() {
    root.innerHTML = `
      <section class="exam-intro"><p class="exam-kicker">بيئة الاختبارات المؤسسية</p><h1>إدارة الاختبارات الرسمية</h1>
        <p>مرحباً ${esc(currentUser.displayName || currentUser.email)} — الصلاحية: <b>${esc(currentRole)}</b></p></section>
      <section class="exam-panel">
        <div class="exam-section-head"><h2>إنشاء اختبار جديد</h2><span>مسودة أولية</span></div>
        <form id="createExamForm">
          <label for="examTitle">عنوان الاختبار</label><input id="examTitle" required minlength="3" maxlength="180">
          <label for="examDescription">وصف الاختبار</label><textarea id="examDescription" rows="2" maxlength="2000"></textarea>
          <label for="examDuration">مدة الاختبار بالدقائق</label><input id="examDuration" type="number" min="1" max="480" value="30" required>
          <div class="exam-section-head"><h3>الأسئلة</h3><button type="button" class="exam-secondary" id="addQuestion">إضافة سؤال</button></div>
          <div id="questionBuilder"></div>
          <button class="exam-primary" type="submit">حفظ المسودة</button>
          <p id="createError" class="exam-error"></p>
        </form>
      </section>
      ${currentRole === "system_admin" ? `<section class="exam-panel"><div class="exam-section-head"><h2>طلبات اعتماد المنظمين</h2><button type="button" class="exam-secondary" id="refreshRequests">تحديث الطلبات</button></div><div id="roleRequestList">جارٍ تحميل الطلبات…</div></section>` : ""}
      ${["system_admin","exam_manager","exam_grader"].includes(currentRole) ? `<section class="exam-panel"><div class="exam-section-head"><h2>التصحيح اليدوي</h2><button type="button" class="exam-secondary" id="refreshGrading">تحديث المهام</button></div><div id="gradingTasks">جارٍ تحميل مهام التصحيح…</div></section>` : ""}
      ${["system_admin","exam_manager","exam_organizer"].includes(currentRole) ? `<section class="exam-panel"><div class="exam-section-head"><h2>بنك الأسئلة المشترك</h2><button type="button" class="exam-secondary" id="refreshBank">تحديث البنك</button></div><div id="questionBankList">جارٍ تحميل بنك الأسئلة…</div></section>` : ""}
      <section class="exam-panel exam-list-panel"><div class="exam-section-head"><h2>الاختبارات</h2><button type="button" class="exam-secondary" id="refreshExams">تحديث</button></div><div id="examList">جارٍ تحميل الاختبارات…</div></section>
      <section class="exam-panel" id="sessionPanel" hidden></section>`;
    if (!["system_admin","exam_manager","exam_organizer"].includes(currentRole)) {
      document.getElementById("createExamForm").hidden = true;
    }
    addQuestion();
    document.getElementById("addQuestion").addEventListener("click", addQuestion);
    document.getElementById("createExamForm").addEventListener("submit", createExam);
    document.getElementById("refreshExams").addEventListener("click", loadExams);
    const refreshGrading = document.getElementById("refreshGrading");
    if (refreshGrading) { refreshGrading.addEventListener("click", loadGradingTasks); loadGradingTasks(); }
    const refreshBank = document.getElementById("refreshBank");
    if (refreshBank) { refreshBank.addEventListener("click", loadQuestionBank); loadQuestionBank(); }
    const refreshRequests = document.getElementById("refreshRequests");
    if (refreshRequests) { refreshRequests.addEventListener("click", loadRoleRequests); loadRoleRequests(); }
  }

  function addQuestion() {
    const index = questionCount++;
    const box = document.createElement("article");
    box.className = "exam-question-editor";
    box.dataset.questionIndex = String(index);
    box.innerHTML = `
      <div class="exam-section-head"><b>السؤال ${index + 1}</b><button type="button" class="exam-remove">حذف</button></div>
      <label>نص السؤال</label><textarea data-field="prompt" rows="2" required></textarea>
      <label>تصنيف السؤال في البنك</label><input data-field="category" value="عام" maxlength="100">
      <label class="exam-inline-check"><input data-field="saveToBank" type="checkbox"> حفظ هذا السؤال في بنك الأسئلة المشترك</label>
      <div class="exam-form-grid"><div><label>نوع السؤال</label><select data-field="type"><option value="multiple_choice">اختيار من متعدد</option><option value="short_text">إجابة نصية</option></select></div>
      <div><label>الدرجة</label><input data-field="points" type="number" min="1" max="100" value="1"></div></div>
      <div data-options><label>الخيارات — كل خيار في سطر</label><textarea data-field="options" rows="4" placeholder="الخيار الأول\nالخيار الثاني\nالخيار الثالث\nالخيار الرابع"></textarea>
      <label>رقم الإجابة الصحيحة (يبدأ من 1)</label><input data-field="correct" type="number" min="1" value="1"></div>`;
    box.querySelector('[data-field="type"]').addEventListener("change", event => {
      box.querySelector("[data-options]").hidden = event.target.value !== "multiple_choice";
    });
    box.querySelector(".exam-remove").addEventListener("click", () => box.remove());
    document.getElementById("questionBuilder").appendChild(box);
  }

  function addQuestionFromBank(question) {
    if (!question) return;
    addQuestion();
    const box = document.querySelector(".exam-question-editor:last-child");
    const set = (field, value) => { const node = box.querySelector('[data-field="' + field + '"]'); if (node) node.value = value; };
    set("prompt", question.prompt || "");
    set("category", question.category || "عام");
    set("type", question.type || "multiple_choice");
    set("points", Number(question.points) || 1);
    if (question.type === "multiple_choice") {
      set("options", (question.options || []).join("\n"));
      set("correct", Number(question.correctOptionIndex || 0) + 1);
    } else {
      box.querySelector("[data-options]").hidden = true;
    }
    box.querySelector('[data-field="saveToBank"]').checked = false;
    box.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function collectQuestions() {
    return Array.from(document.querySelectorAll(".exam-question-editor")).map(box => {
      const value = field => box.querySelector('[data-field="' + field + '"]').value;
      const type = value("type");
      const question = { type, prompt: value("prompt").trim(), points: Number(value("points")), category: value("category").trim(), saveToBank: box.querySelector('[data-field="saveToBank"]').checked };
      if (type === "multiple_choice") {
        question.options = value("options").split("\n").map(x => x.trim()).filter(Boolean);
        question.correctOptionIndex = Number(value("correct")) - 1;
      }
      return question;
    });
  }

  async function createExam(event) {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    document.getElementById("createError").textContent = "";
    try {
      const payload = {
        title: document.getElementById("examTitle").value.trim(),
        description: document.getElementById("examDescription").value.trim(),
        durationMinutes: Number(document.getElementById("examDuration").value)
      };
      const questions = collectQuestions();
      if (!questions.length || questions.some(q => !q.prompt || !Number.isInteger(q.points) || q.points < 1 || (q.saveToBank && !q.category) ||
          (q.type === "multiple_choice" && (q.options.length < 2 || q.options.length > 6 || !Number.isInteger(q.correctOptionIndex) || q.correctOptionIndex < 0 || q.correctOptionIndex >= q.options.length)))) {
        throw new Error("أكمل بيانات جميع الأسئلة والخيارات وحدد الإجابة الصحيحة قبل الحفظ.");
      }
      const created = await call("createExamDraft")(payload);
      await call("saveExamDraft")({ examId: created.data.examId, ...payload, questions });
      for (const question of questions.filter(q => q.saveToBank)) {
        await call("saveQuestionBankItem")({ ...question });
      }
      renderMessage("تم حفظ مسودة الاختبار بنجاح.", "success");
      await loadQuestionBank();
      event.currentTarget.reset();
      document.getElementById("questionBuilder").innerHTML = "";
      questionCount = 0;
      addQuestion();
      await loadExams();
    } catch (error) {
      document.getElementById("createError").textContent = error.message || "تعذر حفظ الاختبار.";
    } finally {
      button.disabled = false;
    }
  }

  async function loadQuestionBank() {
    const list = document.getElementById("questionBankList");
    if (!list) return;
    list.textContent = "جارٍ تحميل بنك الأسئلة…";
    try {
      const result = await call("listQuestionBankItems")();
      const questions = result.data.questions || [];
      bankItems = Object.fromEntries(questions.map(q => [q.id, q]));
      list.innerHTML = questions.length ? questions.map(q => `
        <article class="exam-bank-item"><div><b>${esc(q.prompt)}</b><small>${esc(q.category)} · ${q.type === "multiple_choice" ? "اختيار من متعدد" : "إجابة نصية"} · ${Number(q.points)} درجة</small></div><button class="exam-secondary" type="button" data-use-bank="${esc(q.id)}">إضافة إلى الاختبار</button></article>`).join("") : '<p class="exam-muted">بنك الأسئلة فارغ حالياً. يمكنك حفظ الأسئلة الجديدة فيه أثناء إنشاء الاختبار.</p>';
      list.querySelectorAll("[data-use-bank]").forEach(button => button.addEventListener("click", () => addQuestionFromBank(bankItems[button.dataset.useBank])));
    } catch (error) {
      list.textContent = "تعذر تحميل بنك الأسئلة: " + (error.message || "");
    }
  }

  async function loadGradingTasks() {
    const list = document.getElementById("gradingTasks");
    if (!list) return;
    list.textContent = "جارٍ تحميل مهام التصحيح…";
    try {
      const result = await call("listMyGradingTasks")();
      const tasks = result.data.tasks || [];
      if (!tasks.length) { list.innerHTML = '<p class="exam-muted">لا توجد إجابات نصية بانتظار التصحيح.</p>'; return; }
      list.innerHTML = tasks.map(task => `
        <article class="exam-question-editor">
          <h3>${esc(task.candidateName)} — ${esc(task.sessionTitle)}</h3>
          <small>رقم المحاولة: ${esc(task.attemptId)}</small>
          ${["system_admin","exam_manager"].includes(currentRole) ? `<div class="exam-assign-row"><input data-grader-uid placeholder="UID المصحح"><button type="button" class="exam-secondary" data-assign-grader="${esc(task.attemptId)}">إسناد لمصحح</button></div>` : ""}
          ${task.questions.map(q => `
            <div class="exam-grade-question">
              <b>${esc(q.prompt)} (${Number(q.points)} درجة)</b>
              <p class="exam-answer-text">${esc(q.answer)}</p>
              <label>الدرجة</label><input data-grade-score="${q.index}" type="number" min="0" max="${Number(q.points)}" value="${q.score === null ? "" : Number(q.score)}">
              <label>ملاحظات للمشارك (اختياري)</label><textarea data-grade-feedback="${q.index}" rows="2">${esc(q.feedback)}</textarea>
            </div>`).join("")}
          <button class="exam-primary" data-save-grades="${esc(task.attemptId)}">حفظ التصحيح</button>
        </article>`).join("");
      list.querySelectorAll("[data-assign-grader]").forEach(button => button.addEventListener("click", async () => {
        const card = button.closest(".exam-question-editor");
        const graderUid = card.querySelector("[data-grader-uid]").value.trim();
        if (!graderUid) return;
        button.disabled = true;
        try {
          await call("assignExamGrader")({ attemptId: button.dataset.assignGrader, graderUid });
          renderMessage("تم إسناد المحاولة إلى المصحح.", "success");
          await loadGradingTasks();
        } catch (error) {
          renderMessage(error.message || "تعذر إسناد المحاولة.", "error");
          button.disabled = false;
        }
      }));
      list.querySelectorAll("[data-save-grades]").forEach(button => button.addEventListener("click", async () => {
        const card = button.closest(".exam-question-editor");
        const scores = {};
        const feedback = {};
        card.querySelectorAll("[data-grade-score]").forEach(input => {
          if (input.value !== "") scores[input.dataset.gradeScore] = Number(input.value);
        });
        card.querySelectorAll("[data-grade-feedback]").forEach(input => feedback[input.dataset.gradeFeedback] = input.value);
        button.disabled = true;
        try {
          const result = await call("gradeShortAnswers")({ attemptId: button.dataset.saveGrades, scores, feedback });
          renderMessage(result.data.status === "completed" ? "اكتمل تصحيح الإجابات النصية." : "تم حفظ التصحيح الجزئي.", "success");
          await loadGradingTasks();
        } catch (error) {
          renderMessage(error.message || "تعذر حفظ التصحيح.", "error");
          button.disabled = false;
        }
      }));
    } catch (error) {
      list.textContent = "تعذر تحميل مهام التصحيح: " + (error.message || "");
    }
  }

  async function loadRoleRequests() {
    const list = document.getElementById("roleRequestList");
    if (!list || currentRole !== "system_admin") return;
    list.textContent = "جارٍ تحميل الطلبات…";
    try {
      const result = await call("listRoleRequests")();
      const requests = result.data.requests || [];
      if (!requests.length) { list.innerHTML = '<p class="exam-muted">لا توجد طلبات معلقة.</p>'; return; }
      list.innerHTML = requests.map(item => `
        <article class="exam-list-item">
          <div><b>${esc(item.displayName || "منظم جديد")}</b><small>${esc(item.email || "")} · UID: ${esc(item.uid)}</small></div>
          <div class="exam-list-actions">
            <button class="exam-primary" data-approve-user="${esc(item.uid)}">اعتماد كمنظم</button>
            <button class="exam-secondary" data-reject-user="${esc(item.uid)}">رفض</button>
          </div>
        </article>`).join("");
      list.querySelectorAll("[data-approve-user]").forEach(button => button.addEventListener("click", async () => {
        button.disabled = true;
        try { await call("assignUserRole")({ uid: button.dataset.approveUser, role: "exam_organizer", active: true }); await loadRoleRequests(); }
        catch (error) { renderMessage(error.message, "error"); button.disabled = false; }
      }));
      list.querySelectorAll("[data-reject-user]").forEach(button => button.addEventListener("click", async () => {
        button.disabled = true;
        try { await call("assignUserRole")({ uid: button.dataset.rejectUser, role: "exam_organizer", active: false }); await loadRoleRequests(); }
        catch (error) { renderMessage(error.message, "error"); button.disabled = false; }
      }));
    } catch (error) {
      list.textContent = "تعذر تحميل الطلبات: " + (error.message || "");
    }
  }

  async function loadExams() {
    const list = document.getElementById("examList");
    if (!list) return;
    list.textContent = "جارٍ تحميل الاختبارات…";
    try {
      const snap = await db.ref("exams").orderByChild("createdAt").once("value");
      const exams = [];
      snap.forEach(child => exams.push({ id: child.key, ...child.val() }));
      exams.reverse();
      if (!exams.length) {
        list.innerHTML = '<p class="exam-muted">لا توجد اختبارات بعد.</p>';
        return;
      }
      list.innerHTML = exams.map(exam => `
        <article class="exam-list-item">
          <div><b>${esc(exam.title)}</b><small>${esc(exam.status)} · ${Number(exam.questionCount || 0)} سؤال · ${Number(exam.durationMinutes || 0)} دقيقة</small></div>
          <div class="exam-list-actions">
            ${exam.status === "draft" ? `<button data-submit-review="${esc(exam.id)}" class="exam-secondary">إرسال للمراجعة</button>` : ""}
            ${exam.status === "pending_review" && ["system_admin","exam_manager","exam_reviewer"].includes(currentRole) ? `<button data-approve="${esc(exam.id)}" class="exam-secondary">اعتماد الاختبار</button>` : ""}
            ${exam.status === "approved" && ["system_admin","exam_manager","exam_organizer"].includes(currentRole) ? (exam.lastSessionId ? `<button data-manage-session="${esc(exam.lastSessionId)}" class="exam-secondary">إدارة آخر جلسة</button><button data-open-session="${esc(exam.id)}" class="exam-primary">فتح جلسة جديدة</button>` : `<button data-open-session="${esc(exam.id)}" class="exam-primary">فتح جلسة</button>`) : ""}
          </div>
        </article>`).join("");
      list.querySelectorAll("[data-submit-review]").forEach(button => button.addEventListener("click", async () => {
        try { await call("submitExamForReview")({ examId: button.dataset.submitReview }); await loadExams(); }
        catch (error) { renderMessage(error.message, "error"); }
      }));
      list.querySelectorAll("[data-approve]").forEach(button => button.addEventListener("click", async () => {
        try { await call("approveExam")({ examId: button.dataset.approve }); await loadExams(); }
        catch (error) { renderMessage(error.message, "error"); }
      }));
      list.querySelectorAll("[data-manage-session]").forEach(button => button.addEventListener("click", async () => {
        try {
          const snap = await db.ref("examPublicSessions/" + button.dataset.manageSession).once("value");
          if (!snap.exists()) throw new Error("الجلسة غير موجودة.");
          showSession(button.dataset.manageSession, snap.val());
        } catch (error) { renderMessage(error.message || "تعذر فتح الجلسة.", "error"); }
      }));
      list.querySelectorAll("[data-open-session]").forEach(button => button.addEventListener("click", async () => {
        try {
          const result = await call("openExamSession")({ examId: button.dataset.openSession });
          showSession(result.data.sessionId, { status: "open" });
        } catch (error) { renderMessage(error.message, "error"); }
      }));
    } catch (error) {
      list.textContent = "تعذر تحميل قائمة الاختبارات: " + (error.message || "");
    }
  }

  function showSession(sessionId, session = {}) {
    const panel = document.getElementById("sessionPanel");
    const url = new URL("exam.html", location.href);
    url.searchParams.set("session", sessionId);
    panel.hidden = false;
    panel.innerHTML = `<h2>إدارة جلسة الاختبار</h2><p>الحالة: <b id="sessionStatus"></b></p><div id="sessionQrArea"></div><div id="sessionActions"></div>`;
    document.getElementById("sessionStatus").textContent = session.status === "open" ? "مفتوحة" : session.status === "closed" ? "مغلقة" : session.status || "غير معروفة";
    const qrArea = document.getElementById("sessionQrArea");
    if (session.status === "open") {
      qrArea.innerHTML = `<p>امسح رمز QR لفتح الاختبار على جهاز المشارك.</p><div class="exam-qr-wrap"><div id="examQr"></div></div><p class="exam-session-url" id="examSessionUrl"></p><button class="exam-secondary" id="copyExamUrl">نسخ رابط الاختبار</button>`;
      document.getElementById("examSessionUrl").textContent = url.href;
      new QRCode(document.getElementById("examQr"), { text: url.href, width: 220, height: 220 });
      document.getElementById("copyExamUrl").addEventListener("click", async () => {
        await navigator.clipboard.writeText(url.href);
        renderMessage("تم نسخ رابط الاختبار.", "success");
      });
    }
    const actions = document.getElementById("sessionActions");
    const refresh = async () => {
      const snap = await db.ref("examPublicSessions/" + sessionId).once("value");
      if (snap.exists()) showSession(sessionId, snap.val());
    };
    const addAction = (label, action, successMessage) => {
      actions.innerHTML = `<button class="exam-primary" id="sessionActionButton">${label}</button><p id="sessionActionStatus" class="exam-muted"></p>`;
      document.getElementById("sessionActionButton").addEventListener("click", async event => {
        event.currentTarget.disabled = true;
        try {
          await call(action)({ sessionId });
          renderMessage(successMessage, "success");
          await refresh();
        } catch (error) {
          document.getElementById("sessionActionStatus").textContent = error.message || "تعذر تنفيذ الإجراء.";
          event.currentTarget.disabled = false;
        }
      });
    };
    if (session.status === "open") {
      addAction("إغلاق جلسة الاختبار", "closeExamSession", "تم إغلاق الجلسة وتسوية المحاولات الجارية.");
    } else if (session.status === "closed" && session.resultsApprovalStatus !== "approved") {
      addAction("اعتماد النتائج بعد التصحيح", "approveExamResults", "تم اعتماد النتائج.");
    } else if (session.status === "closed" && session.resultsApprovalStatus === "approved" && session.resultsPublished !== true) {
      addAction("إعلان النتائج للمشاركين", "publishExamResults", "تم إعلان النتائج للمشاركين.");
    } else if (session.resultsPublished === true) {
      actions.innerHTML = '<p class="exam-notice success">تم إعلان النتائج واعتمادها.</p>';
    }
    panel.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function init() {
    try {
      if (!window.FIREBASE_CONFIG) throw new Error("Firebase configuration unavailable");
      if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
      auth = firebase.auth();
      db = firebase.database();
      functions = firebase.app().functions("us-central1");
      auth.onAuthStateChanged(async user => {
        currentUser = user;
        if (!user || user.isAnonymous) {
          renderLogin();
          return;
        }
        try { await loadAccess(); }
        catch (error) {
          root.innerHTML = '<section class="exam-panel"><h2>تعذر تحميل الصلاحيات</h2><p class="exam-error">' + esc(error.message) + '</p><button id="retryAccess" class="exam-secondary">إعادة المحاولة</button></section>';
          document.getElementById("retryAccess").addEventListener("click", loadAccess);
        }
      });
    } catch (error) {
      root.innerHTML = '<section class="exam-panel"><p class="exam-error">تعذر تهيئة وحدة الاختبارات.</p></section>';
      console.error(error);
    }
  }

  window.addEventListener("DOMContentLoaded", init);
})();
