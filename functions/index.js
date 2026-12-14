"use strict";

const { initializeApp } = require("firebase-admin/app");
const { getDatabase, ServerValue } = require("firebase-admin/database");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineString } = require("firebase-functions/params");
const { setGlobalOptions } = require("firebase-functions/v2");

initializeApp();
setGlobalOptions({ region: "us-central1", maxInstances: 10 });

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
