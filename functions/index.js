"use strict";

const { initializeApp } = require("firebase-admin/app");
const { getDatabase, ServerValue } = require("firebase-admin/database");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineString, defineSecret } = require("firebase-functions/params");
const crypto = require("node:crypto");
const { setGlobalOptions } = require("firebase-functions/v2");

initializeApp();
setGlobalOptions({ region: "us-central1", maxInstances: 10 });

const employeeIdHmacSecret = defineSecret("EMPLOYEE_ID_HMAC_SECRET");
const systemAdminUidsParam = defineString("SYSTEM_ADMIN_UIDS", {
  default: "",
  description: "Comma-separated Firebase Auth UIDs for the initial SPF system administrators."
});

const ROLES = new Set([
  "system_admin",
  "exam_manager",
  "exam_organizer",
  "exam_reviewer",
  "exam_grader",
  "report_viewer"
]);

function db() {
  return getDatabase();
}

function cleanString(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function requireAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول أولاً.");
  return request.auth;
}

function configuredSystemAdmins() {
  return systemAdminUidsParam.value().split(",").map(x => x.trim()).filter(Boolean);
}

async function getActiveRole(uid) {
  if (configuredSystemAdmins().includes(uid)) {
    return { role: "system_admin", active: true, source: "bootstrap" };
  }
  const snap = await db().ref("userRoles/" + uid).get();
  const role = snap.val();
  return role && role.active === true && ROLES.has(role.role) ? role : null;
}

async function requireAnyRole(uid, allowed) {
  const role = await getActiveRole(uid);
  if (!role || !allowed.includes(role.role)) {
    throw new HttpsError("permission-denied", "ليس لديك صلاحية تنفيذ هذا الإجراء.");
  }
  return role;
}

async function writeAudit(actorUid, action, targetType, targetId, details = {}) {
  const ref = db().ref("auditLogs").push();
  await ref.set({
    actorUid,
    action,
    targetType,
    targetId,
    details,
    createdAt: ServerValue.TIMESTAMP
  });
}

exports.bootstrapSystemAdmin = onCall(async request => {
  const auth = requireAuth(request);
  if (!configuredSystemAdmins().includes(auth.uid)) {
    throw new HttpsError("permission-denied", "هذا الحساب غير مدرج ضمن مسؤولي النظام الأوليين.");
  }
  const roleRef = db().ref("userRoles/" + auth.uid);
  const existing = await roleRef.get();
  if (existing.exists() && existing.val().role !== "system_admin") {
    throw new HttpsError("failed-precondition", "يوجد دور سابق لهذا الحساب؛ راجع سجل الصلاحيات قبل التغيير.");
  }
  await roleRef.set({
    uid: auth.uid,
    role: "system_admin",
    active: true,
    assignedBy: "bootstrap",
    assignedAt: ServerValue.TIMESTAMP,
    updatedAt: ServerValue.TIMESTAMP
  });
  await writeAudit(auth.uid, "system_admin_bootstrapped", "user_role", auth.uid);
  return { status: "active", role: "system_admin" };
});

exports.requestOrganizerAccess = onCall(async request => {
  const auth = requireAuth(request);
  const email = cleanString(auth.token.email, 254).toLowerCase();
  const displayName = cleanString(request.data && request.data.displayName, 100);

  if (!email || auth.token.email_verified !== true) {
    throw new HttpsError("failed-precondition", "يجب استخدام بريد إلكتروني موثق لطلب صلاحية المنظم.");
  }
  if (!displayName) {
    throw new HttpsError("invalid-argument", "يرجى إدخال الاسم الوظيفي أو الاسم المعتمد.");
  }

  const existingRole = await getActiveRole(auth.uid);
  if (existingRole) {
    return { status: "active", role: existingRole.role };
  }

  const requestRef = db().ref("roleRequests/" + auth.uid);
  const existing = await requestRef.get();
  if (existing.exists() && existing.val().status === "pending") {
    return { status: "pending" };
  }

  await requestRef.set({
    uid: auth.uid,
    email,
    displayName,
    requestedRole: "exam_organizer",
    status: "pending",
    createdAt: ServerValue.TIMESTAMP,
    updatedAt: ServerValue.TIMESTAMP
  });

  await writeAudit(auth.uid, "role_access_requested", "role_request", auth.uid);
  return { status: "pending" };
});

exports.listRoleRequests = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin"]);
  const snap = await db().ref("roleRequests").orderByChild("status").equalTo("pending").limitToFirst(100).get();
  const requests = [];
  snap.forEach(child => requests.push({ uid: child.key, ...child.val() }));
  return { requests };
});

exports.assignUserRole = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin"]);

  const targetUid = cleanString(request.data && request.data.uid, 128);
  const role = cleanString(request.data && request.data.role, 40);
  const active = request.data && request.data.active !== false;

  if (!targetUid || !ROLES.has(role)) {
    throw new HttpsError("invalid-argument", "معرّف المستخدم أو الدور غير صالح.");
  }
  if (targetUid === auth.uid && role !== "system_admin") {
    throw new HttpsError("failed-precondition", "لا يمكن تغيير دور حساب المدير الحالي بهذه العملية.");
  }

  const record = {
    uid: targetUid,
    role,
    active,
    assignedBy: auth.uid,
    assignedAt: ServerValue.TIMESTAMP,
    updatedAt: ServerValue.TIMESTAMP
  };

  await db().ref("userRoles/" + targetUid).set(record);
  await db().ref("roleRequests/" + targetUid).update({
    status: active ? "approved" : "rejected",
    reviewedBy: auth.uid,
    reviewedAt: ServerValue.TIMESTAMP
  });
  await writeAudit(auth.uid, "user_role_assigned", "user_role", targetUid, { role, active });
  return { status: "success", uid: targetUid, role, active };
});

exports.createExamDraft = onCall(async request => {
  const auth = requireAuth(request);
  const role = await requireAnyRole(auth.uid, ["system_admin", "exam_manager", "exam_organizer"]);
  const data = request.data || {};
  const title = cleanString(data.title, 180);
  const description = cleanString(data.description, 2000);
  const durationMinutes = Number(data.durationMinutes);

  if (title.length < 3) {
    throw new HttpsError("invalid-argument", "عنوان الاختبار يجب ألا يقل عن ثلاثة أحرف.");
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 480) {
    throw new HttpsError("invalid-argument", "مدة الاختبار يجب أن تكون بين دقيقة و8 ساعات.");
  }

  const ref = db().ref("exams").push();
  const exam = {
    id: ref.key,
    title,
    description,
    durationMinutes,
    status: "draft",
    ownerUid: auth.uid,
    createdByRole: role.role,
    createdAt: ServerValue.TIMESTAMP,
    updatedAt: ServerValue.TIMESTAMP,
    schemaVersion: 1
  };

  await ref.set(exam);
  await writeAudit(auth.uid, "exam_draft_created", "exam", ref.key, { title });
  return { examId: ref.key, status: "draft" };
});

exports.getMyExamAccess = onCall(async request => {
  const auth = requireAuth(request);
  const role = await getActiveRole(auth.uid);
  const requestSnap = await db().ref("roleRequests/" + auth.uid).get();
  return {
    active: !!role,
    role: role ? role.role : null,
    requestStatus: requestSnap.exists() ? requestSnap.val().status : "not_requested"
  };
});

function normalizeEmployeeNumber(value) {
  return cleanString(value, 64).replace(/[\s-]/g, "").toUpperCase();
}

function employeeHash(value) {
  const secret = employeeIdHmacSecret.value();
  if (!secret || secret.length < 32) {
    throw new HttpsError("failed-precondition", "لم تتم تهيئة مفتاح التحقق المؤسسي على الخادم.");
  }
  return crypto.createHmac("sha256", secret).update(normalizeEmployeeNumber(value)).digest("hex");
}

async function requireExamEditor(uid, examId) {
  const role = await requireAnyRole(uid, ["system_admin", "exam_manager", "exam_organizer"]);
  const snap = await db().ref("exams/" + examId).get();
  if (!snap.exists()) throw new HttpsError("not-found", "الاختبار غير موجود.");
  const exam = snap.val();
  if (role.role === "exam_organizer" && exam.ownerUid !== uid) {
    throw new HttpsError("permission-denied", "يمكن للمنظم إدارة اختباراته فقط.");
  }
  return { role, exam };
}

exports.importEmployeeDirectory = onCall({ secrets: [employeeIdHmacSecret] }, async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin", "exam_manager"]);
  const entries = request.data && request.data.entries;
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 200) {
    throw new HttpsError("invalid-argument", "يجب إرسال قائمة من 1 إلى 200 موظف في كل دفعة.");
  }

  const updates = {};
  const seen = new Set();
  for (const entry of entries) {
    const number = normalizeEmployeeNumber(entry && entry.employeeNumber);
    const fullName = cleanString(entry && entry.fullName, 160);
    if (!number || !fullName) {
      throw new HttpsError("invalid-argument", "كل سجل يجب أن يحتوي على رقم وظيفي واسم معتمد.");
    }
    const hash = employeeHash(number);
    if (seen.has(hash)) throw new HttpsError("invalid-argument", "توجد أرقام وظيفية مكررة في الدفعة.");
    seen.add(hash);
    updates["employeeDirectory/" + hash] = {
      fullName,
      active: entry.active !== false,
      updatedAt: ServerValue.TIMESTAMP,
      updatedBy: auth.uid
    };
  }

  await db().ref().update(updates);
  await writeAudit(auth.uid, "employee_directory_imported", "employee_directory", "batch", { count: entries.length });
  return { imported: entries.length };
});

exports.listQuestionBankItems = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin", "exam_manager", "exam_organizer"]);
  const category = cleanString(request.data && request.data.category, 100);
  const snap = await db().ref("questionBank").get();
  const questions = [];
  snap.forEach(child => {
    const item = child.val();
    if (item && item.active === true && (!category || item.category === category)) {
      questions.push({ id: child.key, ...item });
    }
  });
  return { questions: questions.slice(0, 500) };
});

exports.saveQuestionBankItem = onCall(async request => {
  const auth = requireAuth(request);
  const role = await requireAnyRole(auth.uid, ["system_admin", "exam_manager", "exam_organizer"]);
  const data = request.data || {};
  const questionId = cleanString(data.questionId, 128);
  const type = data.type;
  const prompt = cleanString(data.prompt, 3000);
  const category = cleanString(data.category, 100);
  const points = Number(data.points);
  if (!prompt || !category || !Number.isInteger(points) || points < 1 || points > 100) {
    throw new HttpsError("invalid-argument", "أدخل نص السؤال وتصنيفه ودرجة صحيحة.");
  }
  let item = { type, prompt, category, points, active: true };
  if (type === "multiple_choice") {
    const options = Array.isArray(data.options) ? data.options.map(x => cleanString(x, 500)) : [];
    const correctOptionIndex = Number(data.correctOptionIndex);
    if (options.length < 2 || options.length > 6 || options.some(x => !x) ||
        !Number.isInteger(correctOptionIndex) || correctOptionIndex < 0 || correctOptionIndex >= options.length) {
      throw new HttpsError("invalid-argument", "خيارات السؤال أو الإجابة الصحيحة غير صالحة.");
    }
    item.options = options;
    item.correctOptionIndex = correctOptionIndex;
    item.explanation = cleanString(data.explanation, 1000);
  } else if (type !== "short_text") {
    throw new HttpsError("invalid-argument", "نوع السؤال غير مدعوم.");
  }
  let ref;
  if (questionId) {
    ref = db().ref("questionBank/" + questionId);
    const existing = await ref.get();
    if (!existing.exists()) throw new HttpsError("not-found", "السؤال غير موجود في البنك.");
    if (role.role === "exam_organizer" && existing.val().createdBy !== auth.uid) {
      throw new HttpsError("permission-denied", "لا يمكن للمنظم تعديل سؤال أضافه مستخدم آخر.");
    }
    item.createdBy = existing.val().createdBy;
    item.createdAt = existing.val().createdAt;
  } else {
    ref = db().ref("questionBank").push();
    item.createdBy = auth.uid;
    item.createdAt = ServerValue.TIMESTAMP;
  }
  item.updatedBy = auth.uid;
  item.updatedAt = ServerValue.TIMESTAMP;
  await ref.set(item);
  await writeAudit(auth.uid, questionId ? "question_bank_item_updated" : "question_bank_item_created", "question_bank_item", ref.key);
  return { questionId: ref.key, status: "saved" };
});

exports.archiveQuestionBankItem = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin", "exam_manager"]);
  const questionId = cleanString(request.data && request.data.questionId, 128);
  if (!questionId) throw new HttpsError("invalid-argument", "حدد السؤال المطلوب أرشفته.");
  const ref = db().ref("questionBank/" + questionId);
  const snap = await ref.get();
  if (!snap.exists()) throw new HttpsError("not-found", "السؤال غير موجود.");
  await ref.update({ active: false, archivedAt: ServerValue.TIMESTAMP, archivedBy: auth.uid });
  await writeAudit(auth.uid, "question_bank_item_archived", "question_bank_item", questionId);
  return { status: "archived" };
});

exports.saveExamDraft = onCall(async request => {
  const auth = requireAuth(request);
  const data = request.data || {};
  const examId = cleanString(data.examId, 128);
  const { exam } = await requireExamEditor(auth.uid, examId);
  if (exam.status !== "draft") {
    throw new HttpsError("failed-precondition", "لا يمكن تعديل اختبار بعد إرساله للمراجعة.");
  }
  const title = cleanString(data.title, 180);
  const description = cleanString(data.description, 2000);
  const durationMinutes = Number(data.durationMinutes);
  const questions = data.questions;
  if (title.length < 3 || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 480) {
    throw new HttpsError("invalid-argument", "تحقق من عنوان الاختبار ومدته.");
  }
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > 200) {
    throw new HttpsError("invalid-argument", "يجب أن يحتوي الاختبار على سؤال واحد على الأقل وبحد أقصى 200 سؤال.");
  }

  const privateQuestions = questions.map((q, index) => {
    const type = q && q.type;
    const prompt = cleanString(q && q.prompt, 3000);
    const points = Number(q && q.points);
    if (!prompt || !Number.isInteger(points) || points < 1 || points > 100) {
      throw new HttpsError("invalid-argument", "بيانات السؤال رقم " + (index + 1) + " غير مكتملة.");
    }
    if (type === "multiple_choice") {
      const options = Array.isArray(q.options) ? q.options.map(x => cleanString(x, 500)) : [];
      const correctOptionIndex = Number(q.correctOptionIndex);
      if (options.length < 2 || options.length > 6 || options.some(x => !x) ||
          !Number.isInteger(correctOptionIndex) || correctOptionIndex < 0 || correctOptionIndex >= options.length) {
        throw new HttpsError("invalid-argument", "خيارات أو إجابة السؤال الموضوعي رقم " + (index + 1) + " غير صالحة.");
      }
      return { type, prompt, points, options, correctOptionIndex, explanation: cleanString(q.explanation, 1000) };
    }
    if (type === "short_text") {
      return { type, prompt, points, maxLength: Math.min(5000, Math.max(1, Number(q.maxLength) || 2000)) };
    }
    throw new HttpsError("invalid-argument", "نوع السؤال رقم " + (index + 1) + " غير مدعوم.");
  });

  await db().ref("examQuestionSets/" + examId).set({
    questions: privateQuestions,
    updatedAt: ServerValue.TIMESTAMP,
    updatedBy: auth.uid
  });
  await db().ref("exams/" + examId).update({
    title,
    description,
    durationMinutes,
    questionCount: privateQuestions.length,
    updatedAt: ServerValue.TIMESTAMP
  });
  await writeAudit(auth.uid, "exam_draft_saved", "exam", examId, { questionCount: privateQuestions.length });
  return { status: "saved", questionCount: privateQuestions.length };
});

exports.submitExamForReview = onCall(async request => {
  const auth = requireAuth(request);
  const examId = cleanString(request.data && request.data.examId, 128);
  const { exam } = await requireExamEditor(auth.uid, examId);
  if (exam.status !== "draft") throw new HttpsError("failed-precondition", "الاختبار ليس في حالة مسودة.");
  const questionSet = await db().ref("examQuestionSets/" + examId + "/questions").get();
  if (!questionSet.exists() || !questionSet.val().length) {
    throw new HttpsError("failed-precondition", "أضف الأسئلة قبل إرسال الاختبار للمراجعة.");
  }
  await db().ref("exams/" + examId).update({
    status: "pending_review",
    submittedForReviewAt: ServerValue.TIMESTAMP,
    submittedForReviewBy: auth.uid,
    updatedAt: ServerValue.TIMESTAMP
  });
  await writeAudit(auth.uid, "exam_submitted_for_review", "exam", examId);
  return { status: "pending_review" };
});

exports.approveExam = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin", "exam_manager", "exam_reviewer"]);
  const examId = cleanString(request.data && request.data.examId, 128);
  const examRef = db().ref("exams/" + examId);
  const snap = await examRef.get();
  if (!snap.exists() || snap.val().status !== "pending_review") {
    throw new HttpsError("failed-precondition", "الاختبار غير موجود أو ليس بانتظار المراجعة.");
  }
  const reviewerRole = await getActiveRole(auth.uid);
  if (reviewerRole.role !== "system_admin" && snap.val().submittedForReviewBy === auth.uid) {
    throw new HttpsError("permission-denied", "يجب أن يعتمد الاختبار مستخدم مختلف عن منشئه أو مرسله للمراجعة.");
  }
  await examRef.update({
    status: "approved",
    approvedBy: auth.uid,
    approvedAt: ServerValue.TIMESTAMP,
    updatedAt: ServerValue.TIMESTAMP
  });
  await db().ref("examApprovals/" + examId).set({
    status: "approved",
    approvedBy: auth.uid,
    approvedAt: ServerValue.TIMESTAMP
  });
  await writeAudit(auth.uid, "exam_approved", "exam", examId);
  return { status: "approved" };
});

exports.openExamSession = onCall(async request => {
  const auth = requireAuth(request);
  const examId = cleanString(request.data && request.data.examId, 128);
  const { role, exam } = await requireExamEditor(auth.uid, examId);
  if (exam.status !== "approved") throw new HttpsError("failed-precondition", "يجب اعتماد الاختبار قبل فتح الجلسة.");
  const questionSnap = await db().ref("examQuestionSets/" + examId + "/questions").get();
  if (!questionSnap.exists()) throw new HttpsError("failed-precondition", "لم يتم العثور على أسئلة الاختبار.");
  const privateQuestions = questionSnap.val();
  const publicQuestions = privateQuestions.map(q => {
    const safe = { type: q.type, prompt: q.prompt, points: q.points };
    if (q.type === "multiple_choice") safe.options = q.options;
    if (q.type === "short_text") safe.maxLength = q.maxLength;
    return safe;
  });
  const sessionRef = db().ref("examPublicSessions").push();
  const now = Date.now();
  const endsAt = now + Number(exam.durationMinutes) * 60 * 1000;
  const session = {
    id: sessionRef.key,
    examId,
    title: exam.title,
    durationMinutes: exam.durationMinutes,
    status: "open",
    openedAt: now,
    endsAt,
    openedBy: auth.uid,
    questions: publicQuestions
  };
  const keys = privateQuestions.map(q => q.type === "multiple_choice"
    ? { type: q.type, correctOptionIndex: q.correctOptionIndex, points: q.points, explanation: q.explanation || "" }
    : { type: q.type, points: q.points });
  await sessionRef.set(session);
  await db().ref("examSessionKeys/" + sessionRef.key).set({ questions: keys, createdBy: auth.uid, createdAt: ServerValue.TIMESTAMP });
  await db().ref("exams/" + examId).update({ lastSessionId: sessionRef.key, updatedAt: ServerValue.TIMESTAMP });
  await writeAudit(auth.uid, "exam_session_opened", "exam_session", sessionRef.key, { examId, role: role.role });
  return { sessionId: sessionRef.key, endsAt };
});

exports.beginExamAttempt = onCall({ secrets: [employeeIdHmacSecret] }, async request => {
  const auth = requireAuth(request);
  if (auth.token.firebase && auth.token.firebase.sign_in_provider !== "anonymous") {
    throw new HttpsError("permission-denied", "يجب استخدام جلسة مشارك مستقلة.");
  }
  const sessionId = cleanString(request.data && request.data.sessionId, 128);
  const number = normalizeEmployeeNumber(request.data && request.data.employeeNumber);
  if (!sessionId || !number) throw new HttpsError("invalid-argument", "أدخل رمز الجلسة والرقم الوظيفي.");
  const sessionSnap = await db().ref("examPublicSessions/" + sessionId).get();
  if (!sessionSnap.exists()) throw new HttpsError("not-found", "جلسة الاختبار غير موجودة.");
  const session = sessionSnap.val();
  const now = Date.now();
  if (session.status !== "open" || now > Number(session.endsAt)) {
    throw new HttpsError("failed-precondition", "جلسة الاختبار مغلقة أو انتهى وقتها.");
  }
  const hash = employeeHash(number);
  const employeeSnap = await db().ref("employeeDirectory/" + hash).get();
  if (!employeeSnap.exists() || employeeSnap.val().active !== true) {
    throw new HttpsError("permission-denied", "تعذر التحقق من أهلية الرقم الوظيفي.");
  }
  const indexRef = db().ref("examParticipationIndex/" + sessionId + "/" + hash);
  const attemptRef = db().ref("examAttempts").push();
  const reservation = await indexRef.transaction(current => current === null ? { attemptId: attemptRef.key, createdAt: now } : undefined);
  if (!reservation.committed) {
    const priorId = reservation.snapshot.val() && reservation.snapshot.val().attemptId;
    const priorSnap = priorId ? await db().ref("examAttempts/" + priorId).get() : null;
    if (priorSnap && priorSnap.exists() && priorSnap.val().candidateUid === auth.uid) {
      const prior = priorSnap.val();
      if (prior.status === "in_progress" && Date.now() <= Number(prior.expiresAt)) {
        return { attemptId: priorId, candidateName: prior.candidateName, expiresAt: prior.expiresAt, questions: session.questions, title: session.title, answers: prior.answers || {}, resumed: true };
      }
      if (prior.status === "submitted") {
        throw new HttpsError("already-exists", "تم تسليم إجابتك مسبقاً. ستظهر النتيجة بعد اعتمادها.");
      }
    }
    throw new HttpsError("already-exists", "يوجد تسجيل سابق لهذا الرقم الوظيفي في الاختبار.");
  }
  const expiresAt = Math.min(Number(session.endsAt), now + Number(session.durationMinutes) * 60 * 1000);
  await attemptRef.set({
    id: attemptRef.key,
    sessionId,
    candidateUid: auth.uid,
    employeeHash: hash,
    candidateName: employeeSnap.val().fullName,
    status: "in_progress",
    startedAt: now,
    expiresAt,
    answers: {}
  });
  return { attemptId: attemptRef.key, candidateName: employeeSnap.val().fullName, expiresAt, questions: session.questions, title: session.title, answers: {} };
});

exports.saveExamAttemptProgress = onCall(async request => {
  const auth = requireAuth(request);
  const attemptId = cleanString(request.data && request.data.attemptId, 128);
  const answers = request.data && request.data.answers;
  if (!attemptId || !answers || typeof answers !== "object" || Array.isArray(answers)) {
    throw new HttpsError("invalid-argument", "بيانات الحفظ غير صالحة.");
  }
  const attemptRef = db().ref("examAttempts/" + attemptId);
  const attemptSnap = await attemptRef.get();
  if (!attemptSnap.exists() || attemptSnap.val().candidateUid !== auth.uid) {
    throw new HttpsError("permission-denied", "لا يمكن تعديل محاولة لا تخص هذا المستخدم.");
  }
  const attempt = attemptSnap.val();
  if (attempt.status !== "in_progress" || Date.now() > Number(attempt.expiresAt)) {
    throw new HttpsError("failed-precondition", "انتهى وقت المحاولة.");
  }
  const sessionSnap = await db().ref("examPublicSessions/" + attempt.sessionId).get();
  if (!sessionSnap.exists() || sessionSnap.val().status !== "open") throw new HttpsError("failed-precondition", "جلسة الاختبار مغلقة.");
  const questions = sessionSnap.val().questions;
  const normalized = {};
  for (const [indexText, raw] of Object.entries(answers)) {
    if (!/^\\d+$/.test(indexText)) throw new HttpsError("invalid-argument", "رقم السؤال غير صالح.");
    const index = Number(indexText);
    const q = questions[index];
    if (!q) throw new HttpsError("invalid-argument", "السؤال غير موجود.");
    if (q.type === "multiple_choice") {
      const choice = raw === null ? null : Number(raw);
      if (choice !== null && (!Number.isInteger(choice) || choice < 0 || choice >= q.options.length)) {
        throw new HttpsError("invalid-argument", "الخيار المحدد غير صالح.");
      }
      normalized[index] = { value: choice };
    } else {
      normalized[index] = { value: cleanString(raw, Number(q.maxLength) || 2000) };
    }
  }
  await attemptRef.child("answers").update(normalized);
  return { status: "saved" };
});

exports.getMyExamAttempt = onCall(async request => {
  const auth = requireAuth(request);
  const attemptId = cleanString(request.data && request.data.attemptId, 128);
  if (!attemptId) throw new HttpsError("invalid-argument", "معرّف المحاولة غير صالح.");
  const attemptRef = db().ref("examAttempts/" + attemptId);
  let attemptSnap = await attemptRef.get();
  if (!attemptSnap.exists() || attemptSnap.val().candidateUid !== auth.uid) {
    throw new HttpsError("permission-denied", "لا يمكن الوصول إلى هذه المحاولة.");
  }
  let attempt = attemptSnap.val();
  if (attempt.status === "in_progress" && Date.now() > Number(attempt.expiresAt)) {
    await finalizeExpiredAttempt(attemptId, attempt);
    attemptSnap = await attemptRef.get();
    attempt = attemptSnap.val();
  }
  const sessionSnap = await db().ref("examPublicSessions/" + attempt.sessionId).get();
  if (!sessionSnap.exists()) throw new HttpsError("not-found", "جلسة الاختبار غير موجودة.");
  const session = sessionSnap.val();
  if (attempt.status === "submitted") {
    if (session.resultsPublished === true) {
      const resultSnap = await db().ref("examPublicResults/" + attempt.sessionId + "/results/" + attemptId).get();
      if (resultSnap.exists()) return { status: "published", result: resultSnap.val() };
    }
    return { status: "submitted" };
  }
  if (attempt.status !== "in_progress" || session.status !== "open") {
    throw new HttpsError("failed-precondition", "المحاولة مغلقة. ستظهر النتيجة بعد اعتمادها.");
  }
  return {
    status: "in_progress",
    attemptId,
    candidateName: attempt.candidateName,
    expiresAt: attempt.expiresAt,
    title: session.title,
    questions: session.questions,
    answers: attempt.answers || {}
  };
});

exports.submitExamAttempt = onCall(async request => {
  const auth = requireAuth(request);
  const attemptId = cleanString(request.data && request.data.attemptId, 128);
  const answers = request.data && request.data.answers;
  if (!attemptId || !answers || typeof answers !== "object" || Array.isArray(answers)) {
    throw new HttpsError("invalid-argument", "بيانات تسليم الإجابة غير صالحة.");
  }
  const attemptRef = db().ref("examAttempts/" + attemptId);
  const attemptSnap = await attemptRef.get();
  if (!attemptSnap.exists() || attemptSnap.val().candidateUid !== auth.uid) {
    throw new HttpsError("permission-denied", "لا يمكن تسليم محاولة لا تخص هذا المستخدم.");
  }
  const attempt = attemptSnap.val();
  if (attempt.status !== "in_progress") {
    throw new HttpsError("failed-precondition", "تم تسليم المحاولة مسبقاً.");
  }
  const expired = Date.now() > Number(attempt.expiresAt);
  const submittedAnswers = expired
    ? Object.fromEntries(Object.entries(attempt.answers || {}).map(([key, item]) => [key, item && item.value]))
    : answers;
  const [sessionSnap, keySnap] = await Promise.all([
    db().ref("examPublicSessions/" + attempt.sessionId).get(),
    db().ref("examSessionKeys/" + attempt.sessionId + "/questions").get()
  ]);
  if (!sessionSnap.exists() || !keySnap.exists()) throw new HttpsError("not-found", "بيانات جلسة الاختبار غير مكتملة.");
  const questions = sessionSnap.val().questions;
  const keys = keySnap.val();
  if (Object.keys(answers).some(k => !/^\d+$/.test(k) || Number(k) >= questions.length)) {
    throw new HttpsError("invalid-argument", "تحتوي الإجابات على سؤال غير موجود.");
  }
  let autoScore = 0;
  let hasManual = false;
  const normalizedAnswers = {};
  questions.forEach((q, index) => {
    const raw = submittedAnswers[index];
    if (q.type === "multiple_choice") {
      const choice = raw === undefined || raw === null ? null : Number(raw);
      if (choice !== null && (!Number.isInteger(choice) || choice < 0 || choice >= q.options.length)) {
        throw new HttpsError("invalid-argument", "إجابة السؤال رقم " + (index + 1) + " غير صالحة.");
      }
      normalizedAnswers[index] = { value: choice };
      if (choice !== null && choice === Number(keys[index].correctOptionIndex)) autoScore += Number(q.points);
    } else if (q.type === "short_text") {
      const value = cleanString(raw, Number(q.maxLength) || 2000);
      normalizedAnswers[index] = { value };
      if (value) hasManual = true;
    }
  });
  await attemptRef.update({
    answers: normalizedAnswers,
    status: "submitted",
    submittedAt: ServerValue.TIMESTAMP,
    autoScore,
    manualScore: 0,
    totalScore: autoScore,
    gradingStatus: hasManual ? "pending_manual" : "auto_graded"
  });
  if (hasManual) {
    await db().ref("examGrading/" + attemptId).set({
      attemptId,
      assignedGraderUid: null,
      status: "pending",
      createdAt: ServerValue.TIMESTAMP
    });
  }
  return { status: "submitted", message: "تم تسليم إجابتك بنجاح. ستُعلن النتيجة بعد اعتمادها." };
});

exports.listMyGradingTasks = onCall(async request => {
  const auth = requireAuth(request);
  const role = await requireAnyRole(auth.uid, ["system_admin", "exam_manager", "exam_grader"]);
  const snap = await db().ref("examGrading").get();
  const tasks = [];
  const entries = [];
  snap.forEach(child => entries.push({ id: child.key, ...child.val() }));
  for (const entry of entries) {
    if (entry.status === "completed") continue;
    if (role.role === "exam_grader" && entry.assignedGraderUid !== auth.uid) continue;
    const attemptSnap = await db().ref("examAttempts/" + entry.id).get();
    if (!attemptSnap.exists()) continue;
    const attempt = attemptSnap.val();
    const sessionSnap = await db().ref("examPublicSessions/" + attempt.sessionId).get();
    if (!sessionSnap.exists()) continue;
    const questions = sessionSnap.val().questions;
    const questionScores = entry.questionScores || {};
    const textQuestions = questions.map((q, index) => ({
      index,
      prompt: q.prompt,
      points: q.points,
      answer: attempt.answers && attempt.answers[index] ? attempt.answers[index].value : "",
      score: questionScores[index] ? questionScores[index].score : null,
      feedback: questionScores[index] ? questionScores[index].feedback || "" : ""
    })).filter(q => q.answer && q.answer.length && q.prompt);
    tasks.push({
      attemptId: entry.id,
      candidateName: attempt.candidateName,
      sessionTitle: sessionSnap.val().title,
      status: entry.status,
      assignedGraderUid: entry.assignedGraderUid || null,
      questions: textQuestions
    });
    if (tasks.length >= 50) break;
  }
  return { tasks };
});

exports.assignExamGrader = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin", "exam_manager"]);
  const attemptId = cleanString(request.data && request.data.attemptId, 128);
  const graderUid = cleanString(request.data && request.data.graderUid, 128);
  if (!attemptId || !graderUid) throw new HttpsError("invalid-argument", "حدد المحاولة والمصحح.");
  await requireAnyRole(graderUid, ["exam_grader"]);
  const attemptSnap = await db().ref("examAttempts/" + attemptId).get();
  if (!attemptSnap.exists() || attemptSnap.val().status !== "submitted") {
    throw new HttpsError("failed-precondition", "المحاولة غير موجودة أو لم تُسلّم بعد.");
  }
  const gradingRef = db().ref("examGrading/" + attemptId);
  const gradingSnap = await gradingRef.get();
  if (!gradingSnap.exists() || gradingSnap.val().status === "completed") {
    throw new HttpsError("failed-precondition", "لا توجد إجابات نصية بانتظار التصحيح.");
  }
  await gradingRef.update({
    assignedGraderUid: graderUid,
    assignedBy: auth.uid,
    assignedAt: ServerValue.TIMESTAMP
  });
  await writeAudit(auth.uid, "exam_grader_assigned", "exam_attempt", attemptId, { graderUid });
  return { status: "assigned" };
});

exports.gradeShortAnswers = onCall(async request => {
  const auth = requireAuth(request);
  const role = await requireAnyRole(auth.uid, ["system_admin", "exam_manager", "exam_grader"]);
  const attemptId = cleanString(request.data && request.data.attemptId, 128);
  const scores = request.data && request.data.scores;
  const feedback = request.data && request.data.feedback;
  if (!attemptId || !scores || typeof scores !== "object" || Array.isArray(scores)) {
    throw new HttpsError("invalid-argument", "بيانات التصحيح غير صالحة.");
  }
  const [attemptSnap, gradingSnap] = await Promise.all([
    db().ref("examAttempts/" + attemptId).get(),
    db().ref("examGrading/" + attemptId).get()
  ]);
  if (!attemptSnap.exists() || !gradingSnap.exists()) throw new HttpsError("not-found", "لم يتم العثور على المحاولة أو سجل التصحيح.");
  const attempt = attemptSnap.val();
  const grading = gradingSnap.val();
  if (attempt.status !== "submitted" || grading.status === "completed") {
    throw new HttpsError("failed-precondition", "المحاولة ليست بانتظار التصحيح.");
  }
  if (role.role === "exam_grader" && grading.assignedGraderUid !== auth.uid) {
    throw new HttpsError("permission-denied", "هذه المحاولة غير مسندة إليك.");
  }
  const sessionSnap = await db().ref("examPublicSessions/" + attempt.sessionId).get();
  const keySnap = await db().ref("examSessionKeys/" + attempt.sessionId + "/questions").get();
  if (!sessionSnap.exists() || !keySnap.exists()) throw new HttpsError("not-found", "تعذر تحميل نموذج التصحيح.");
  const questions = sessionSnap.val().questions;
  const keys = keySnap.val();
  const currentScores = grading.questionScores || {};
  const nextScores = { ...currentScores };
  for (const [indexText, rawScore] of Object.entries(scores)) {
    if (!/^\d+$/.test(indexText)) throw new HttpsError("invalid-argument", "رقم السؤال غير صالح.");
    const index = Number(indexText);
    const question = questions[index];
    const answer = attempt.answers && attempt.answers[index] && attempt.answers[index].value;
    if (!question || question.type !== "short_text" || !answer) {
      throw new HttpsError("invalid-argument", "يمكن تصحيح الإجابات النصية المقدمة فقط.");
    }
    const score = Number(rawScore);
    if (!Number.isInteger(score) || score < 0 || score > Number(keys[index].points)) {
      throw new HttpsError("invalid-argument", "درجة السؤال تتجاوز الدرجة المحددة.");
    }
    nextScores[index] = {
      score,
      feedback: cleanString(feedback && feedback[index], 1000),
      gradedBy: auth.uid,
      gradedAt: Date.now()
    };
  }

  const required = questions.map((q, index) => ({ q, index }))
    .filter(x => x.q.type === "short_text" && attempt.answers && attempt.answers[x.index] && attempt.answers[x.index].value);
  const complete = required.every(x => nextScores[x.index] && Number.isInteger(nextScores[x.index].score));
  const manualScore = required.reduce((sum, x) => sum + (nextScores[x.index] ? nextScores[x.index].score : 0), 0);
  await db().ref("examGrading/" + attemptId).update({
    questionScores: nextScores,
    status: complete ? "completed" : "in_progress",
    lastGradedBy: auth.uid,
    updatedAt: ServerValue.TIMESTAMP
  });
  await db().ref("examAttempts/" + attemptId).update({
    manualScore,
    totalScore: Number(attempt.autoScore || 0) + manualScore,
    gradingStatus: complete ? "completed" : "pending_manual"
  });
  await writeAudit(auth.uid, "short_answers_graded", "exam_attempt", attemptId, { completed: complete });
  return { status: complete ? "completed" : "in_progress", manualScore };
});

exports.closeExamSession = onCall(async request => {
  const auth = requireAuth(request);
  const sessionId = cleanString(request.data && request.data.sessionId, 128);
  const sessionRef = db().ref("examPublicSessions/" + sessionId);
  const sessionSnap = await sessionRef.get();
  if (!sessionSnap.exists()) throw new HttpsError("not-found", "جلسة الاختبار غير موجودة.");
  const session = sessionSnap.val();
  const { role, exam } = await requireExamEditor(auth.uid, session.examId);
  if (session.openedBy !== auth.uid && role.role === "exam_organizer" && exam.ownerUid !== auth.uid) {
    throw new HttpsError("permission-denied", "لا تملك صلاحية إغلاق هذه الجلسة.");
  }
  if (session.status === "closed") return { status: "closed" };
  await sessionRef.update({ status: "closed", closedAt: ServerValue.TIMESTAMP, closedBy: auth.uid });
  const attemptsSnap = await db().ref("examAttempts").orderByChild("sessionId").equalTo(sessionId).get();
  const now = Date.now();
  const pending = [];
  attemptsSnap.forEach(child => {
    const attempt = child.val();
    if (attempt.status === "in_progress") pending.push({ id: child.key, ...attempt });
  });
  for (const attempt of pending) {
    await db().ref("examAttempts/" + attempt.id).update({ expiresAt: now - 1 });
    await finalizeExpiredAttempt(attempt.id, { ...attempt, expiresAt: now - 1 });
  }
  await writeAudit(auth.uid, "exam_session_closed", "exam_session", sessionId, { attemptsFinalized: pending.length });
  return { status: "closed", attemptsFinalized: pending.length };
});

async function finalizeExpiredAttempt(attemptId, attempt) {
  if (attempt.status !== "in_progress" || Date.now() <= Number(attempt.expiresAt)) return attempt;
  const [sessionSnap, keySnap] = await Promise.all([
    db().ref("examPublicSessions/" + attempt.sessionId).get(),
    db().ref("examSessionKeys/" + attempt.sessionId + "/questions").get()
  ]);
  if (!sessionSnap.exists() || !keySnap.exists()) {
    throw new HttpsError("failed-precondition", "تعذر إغلاق محاولة منتهية بسبب نقص بيانات الجلسة.");
  }
  const questions = sessionSnap.val().questions;
  const keys = keySnap.val();
  const saved = attempt.answers || {};
  let autoScore = 0;
  let hasManual = false;
  const normalizedAnswers = {};
  questions.forEach((q, index) => {
    const raw = saved[index] ? saved[index].value : null;
    if (q.type === "multiple_choice") {
      const choice = raw === null || raw === undefined ? null : Number(raw);
      if (choice !== null && choice === Number(keys[index].correctOptionIndex)) autoScore += Number(q.points);
      normalizedAnswers[index] = { value: choice };
    } else {
      const value = cleanString(raw, Number(q.maxLength) || 2000);
      normalizedAnswers[index] = { value };
      if (value) hasManual = true;
    }
  });
  const gradingStatus = hasManual ? "pending_manual" : "auto_graded";
  await db().ref("examAttempts/" + attemptId).update({
    answers: normalizedAnswers,
    status: "submitted",
    submittedAt: ServerValue.TIMESTAMP,
    autoScore,
    manualScore: 0,
    totalScore: autoScore,
    gradingStatus,
    autoSubmittedAfterExpiry: true
  });
  if (hasManual) {
    await db().ref("examGrading/" + attemptId).set({
      attemptId,
      assignedGraderUid: null,
      status: "pending",
      createdAt: ServerValue.TIMESTAMP
    });
  }
  return { ...attempt, status: "submitted", autoScore, manualScore: 0, totalScore: autoScore, gradingStatus };
}

exports.approveExamResults = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin", "exam_manager", "exam_reviewer"]);
  const sessionId = cleanString(request.data && request.data.sessionId, 128);
  const sessionRef = db().ref("examPublicSessions/" + sessionId);
  const sessionSnap = await sessionRef.get();
  if (!sessionSnap.exists()) throw new HttpsError("not-found", "جلسة الاختبار غير موجودة.");
  let session = sessionSnap.val();
  if (session.status !== "closed") {
    if (Date.now() < Number(session.endsAt)) {
      throw new HttpsError("failed-precondition", "أغلق جلسة الاختبار قبل اعتماد النتائج.");
    }
    await sessionRef.update({ status: "closed", closedAt: ServerValue.TIMESTAMP, closedBy: "system_timeout" });
    session = { ...session, status: "closed" };
  }
  const attemptsSnap = await db().ref("examAttempts").orderByChild("sessionId").equalTo(sessionId).get();
  const attempts = [];
  attemptsSnap.forEach(child => attempts.push({ id: child.key, ...child.val() }));
  if (!attempts.length) throw new HttpsError("failed-precondition", "لا توجد محاولات لتدقيق نتائجها.");
  for (let i = 0; i < attempts.length; i++) {
    attempts[i] = await finalizeExpiredAttempt(attempts[i].id, attempts[i]);
  }
  if (attempts.some(a => a.status !== "submitted" || a.gradingStatus === "pending_manual")) {
    throw new HttpsError("failed-precondition", "لا يمكن اعتماد النتائج قبل اكتمال تسليم وتصحيح جميع المحاولات.");
  }
  const approval = {
    sessionId,
    status: "approved",
    attemptCount: attempts.length,
    approvedBy: auth.uid,
    approvedAt: ServerValue.TIMESTAMP
  };
  await db().ref("examApprovals/" + session.examId + "/" + sessionId).set(approval);
  await sessionRef.update({ resultsApprovalStatus: "approved", resultsApprovedBy: auth.uid, resultsApprovedAt: ServerValue.TIMESTAMP });
  await writeAudit(auth.uid, "exam_results_approved", "exam_session", sessionId, { attemptCount: attempts.length });
  return { status: "approved", attemptCount: attempts.length };
});

exports.publishExamResults = onCall(async request => {
  const auth = requireAuth(request);
  await requireAnyRole(auth.uid, ["system_admin", "exam_manager"]);
  const sessionId = cleanString(request.data && request.data.sessionId, 128);
  const sessionRef = db().ref("examPublicSessions/" + sessionId);
  const sessionSnap = await sessionRef.get();
  if (!sessionSnap.exists() || sessionSnap.val().resultsApprovalStatus !== "approved") {
    throw new HttpsError("failed-precondition", "يجب اعتماد النتائج قبل إعلانها.");
  }
  const attemptsSnap = await db().ref("examAttempts").orderByChild("sessionId").equalTo(sessionId).get();
  const attempts = [];
  attemptsSnap.forEach(child => attempts.push({ id: child.key, ...child.val() }));
  attempts.sort((a, b) => Number(b.totalScore || 0) - Number(a.totalScore || 0));
  let previousScore = null;
  let previousRank = 0;
  const results = {};
  attempts.forEach((attempt, index) => {
    const score = Number(attempt.totalScore || 0);
    const rank = score === previousScore ? previousRank : index + 1;
    previousScore = score;
    previousRank = rank;
    results[attempt.id] = {
      candidateName: attempt.candidateName,
      totalScore: score,
      rank
    };
  });
  await db().ref("examPublicResults/" + sessionId).set({
    published: true,
    publishedAt: ServerValue.TIMESTAMP,
    results
  });
  await sessionRef.update({ resultsPublished: true, resultsPublishedAt: ServerValue.TIMESTAMP });
  await writeAudit(auth.uid, "exam_results_published", "exam_session", sessionId, { attemptCount: attempts.length });
  return { status: "published", attemptCount: attempts.length };
});
