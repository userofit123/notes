// Why something is off or failed, in words (shown and copied through core/tip.js).

// A control that is off for a reason: <button v-bind="off(reason)">. No reason, and it is on. For a moment's wait ("Saving…")
// use :disabled instead.
export const off = (why) => (why ? { "aria-disabled": "true", "data-why": why } : {});

// Why a call() to the Notes server failed.
export function reason(e) {
  if (e?.name === "TimeoutError") return "The Notes server didn't answer in time. It may be busy. Try again in a moment.";
  if (!e?.status) return "The Notes server didn't answer. Check that it's running and that this device can reach it.";
  if (e.data?.error === "admin-only") return "Only an admin can do this.";
  if (e.status === 401) return "You're signed out. Sign in again, then retry.";
  if (e.data?.id) return `Something went wrong on the Notes server. Its log says what, under ${e.data.id}.`;
  return `The Notes server answered with an error: ${e.data?.detail ?? e.data?.error ?? "no reason given"} (${e.status}).`;
}

