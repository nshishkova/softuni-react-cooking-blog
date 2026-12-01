// Sends a request to one of the AI endpoints of our own Worker (worker/index.js)
import { toast } from "react-toastify";
import { getAccessToken, refreshSession } from "../utils/request";
import { AI_LIMIT, recordAiRequest, secondsUntilNextRequest } from "../utils/ai-limit";

const send = (path, body, accessToken) => fetch(path, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
  },
  body: JSON.stringify(body),
});

export async function postToWorker(path, body) {
  // The user already sent 5 AI requests this minute: don't send another one
  const waitSeconds = secondsUntilNextRequest();
  if (waitSeconds > 0) {
    throw new Error(`You've used your ${AI_LIMIT} AI requests for this minute. Please wait ${waitSeconds} seconds.`);
  }

  const accessToken = await getAccessToken();
  let response = await send(path, body, accessToken);

  // The login token was rejected: renew it and try once more
  if (response.status === 401) {
    const session = await refreshSession();

    if (session) {
      response = await send(path, body, session.access_token);
    }
  }

  // Count the request, unless it was stopped because the user is not logged in
  const requestsLeft = response.status === 401 ? null : recordAiRequest();
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `The AI is not available (status ${response.status}).`);
  }

  if (requestsLeft === 0) {
    toast.info(
      `That was your ${AI_LIMIT}th AI request this minute. You can ask again in ${secondsUntilNextRequest()} seconds.`,
      { toastId: "ai-limit" }
    );
  }

  return data;
}
