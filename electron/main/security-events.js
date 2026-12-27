const codes = new Set(['ipc-rejected', 'import-rejected', 'integrity-failure', 'operation-failed']);

/** @param {string} code */
function recordSecurityEvent(code) {
  if (!codes.has(code)) return;
  try {
    console.warn({ code, time: new Date().toISOString() });
  } catch {
    // Diagnostics are best effort and must never disrupt a save.
  }
}

module.exports = { recordSecurityEvent };
