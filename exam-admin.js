"use strict";

/* UI intentionally remains read-only until role bootstrap and emulator tests are complete. */
window.addEventListener("DOMContentLoaded", () => {
  if (!window.FIREBASE_CONFIG || !window.firebase) return;
  try {
    if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
    const auth = firebase.auth();
    const functions = firebase.app().functions("us-central1");
    window.officialExamAccess = {
      auth,
      getStatus: () => functions.httpsCallable("getMyExamAccess")()
    };
  } catch (error) {
    console.error("Official exam module initialization failed:", error);
  }
});
