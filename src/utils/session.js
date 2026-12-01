// Keeps the saved login (Supabase session) in localStorage and tells the app when it changes.
// The request functions use it to refresh the login token, and AuthContext listens to update the page.

const storageKey = "auth";
const listeners = new Set();

export function getSession() {
  try {
    return JSON.parse(localStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

// reason is "refreshed" (new token, still logged in) or "expired" (the login can't be renewed)
export function saveSession(session, reason = "refreshed") {
  localStorage.setItem(storageKey, JSON.stringify(session));

  listeners.forEach(listener => listener(session, reason));
}

export function expireSession() {
  saveSession(null, "expired");
}

// Returns a function that stops listening
export function onSessionChange(listener) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

// Keep other open tabs in sync, e.g. when one tab refreshes the token or logs out
window.addEventListener("storage", (event) => {
  if (event.key === storageKey) {
    listeners.forEach(listener => listener(getSession(), "other-tab"));
  }
});
