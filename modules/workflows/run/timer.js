"use strict";
// The one timer a waiting run has.

function clearRetryTimer(service, project, slug) {
  const key = service.key(project, slug);
  const prev = service.workflowTimers?.get(key);
  if (prev) {
    clearTimeout(prev);
    service.workflowTimers.delete(key);
  }
}
function hasRetryTimer(service, project, slug) {
  const key = service?.key?.(project, slug);
  return Boolean(key && service.workflowTimers?.has?.(key));
}

module.exports = { clearRetryTimer, hasRetryTimer };
