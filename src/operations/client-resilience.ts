type Failure = { status?: number; code?: string };
/** Access loss clears the screen; a rejected action does not end a valid session. */
export function losesOperationalAccess(error: Failure) {
  return (
    error.status === 401 ||
    error.status === 402 ||
    [
      "ACTOR_CHANGED",
      "COMPANY_SCOPE_REQUIRED",
      "COMPANY_NOT_PROVISIONED",
      "COMPANY_BLOCKED",
      "COMPANY_MODULE_DISABLED",
      "SUBSCRIPTION_REQUIRED",
      "PLAN_INCOMPLETE",
    ].includes(error.code || "")
  );
}
export function retryableOperationalFailure(error: Failure) {
  return (
    !error.status ||
    [408, 425, 429].includes(error.status) ||
    error.status >= 500
  );
}
export const preserveQueuedWork = (error: Failure) =>
  losesOperationalAccess(error) || retryableOperationalFailure(error);
