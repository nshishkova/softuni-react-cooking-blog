// Sends a request to one of the AI endpoints of our own Worker (worker/index.js)
import { getAccessToken, refreshSession } from "../utils/request";

const send = (path, body, accessToken) => fetch(path, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
  },
  body: JSON.stringify(body),
});

export async function postToWorker(path, body) {
  const accessToken = await getAccessToken();
  let response = await send(path, body, accessToken);

  // The login token was rejected: renew it and try once more
  if (response.status === 401) {
    const session = await refreshSession();

    if (session) {
      response = await send(path, body, session.access_token);
    }
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `The AI is not available (status ${response.status}).`);
  }

  return data;
}
