"use strict";
// Reading a project for statistics without holding up anything else.

// Aggregate views can skip an unreadable project, but must respect cancellation.
function projectReadCancelled(error) {
  return ["AbortError", "CanceledError", "CancelledError"].includes(error?.name) ||
    ["CLOSING", "ABORT_ERR", "ABORTED", "CANCELLED", "CANCELED", "ERR_CANCELED", "ERR_CANCELLED"].includes(error?.code);
}
async function readProjectForStats(service, project) {
  try { return await service.cachedStateAsync?.(project); }
  catch (error) {
    if (service.closing || projectReadCancelled(error)) throw error;
    return null;
  }
}

module.exports = { projectReadCancelled, readProjectForStats };
