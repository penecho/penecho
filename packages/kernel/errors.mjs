// One error shape for every door (HTTP, MCP, CLI, UI): a stable code, words for a person, and the HTTP status it means.
export class KernelError extends Error {
  constructor(code, message, { status = 500, details, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "KernelError";
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }
}

export const fail = (code, message, options) => { throw new KernelError(code, message, options); };

// What may leave the process. A bug's own message stays in the log.
export function publicError(error) {
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
  if (status >= 500 && !(error instanceof KernelError)) return { status:500, body:{ error:"internal_error", message:"Something went wrong. Please try again." } };
  return {
    status,
    body:{ error:String(error.code || "request_failed"), message:String(error.message || "The request failed."), ...(error.details === undefined ? {} : { details:error.details }) },
  };
}
