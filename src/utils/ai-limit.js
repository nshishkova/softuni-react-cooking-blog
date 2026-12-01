// Counts the AI requests (Kitchen Assistant and Recipe Helper together) sent from this browser,
// so the page can warn the user before the Worker's rate limit (5 per minute) stops them.
// The real limit is checked by the Worker; this is only for friendly messages.

export const AI_LIMIT = 5;
const PERIOD_MS = 60 * 1000;
const STORAGE_KEY = "aiRequests";

// The times of the requests sent in the last minute
function getRecentRequests() {
  try {
    const times = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? [];

    return times.filter(time => Date.now() - time < PERIOD_MS);
  } catch {
    return [];
  }
}

export function recordAiRequest() {
  const times = [...getRecentRequests(), Date.now()];

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(times));
  } catch {
    // Storage can be blocked (for example in a private window); the Worker still checks the limit
  }

  return AI_LIMIT - times.length;
}

// How many seconds until the user can send again (0 if they can send now)
export function secondsUntilNextRequest() {
  const times = getRecentRequests();

  if (times.length < AI_LIMIT) {
    return 0;
  }

  return Math.ceil((times[0] + PERIOD_MS - Date.now()) / 1000);
}
