// Talks to the Kitchen Assistant endpoint of our own Worker (worker/index.js)
import { getAccessToken, refreshSession } from "../utils/request";

const send = (message, history, accessToken) => fetch("/api/assistant", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
  },
  body: JSON.stringify({ message, history }),
});

export const ask = async (message, history) => {
  const accessToken = await getAccessToken();
  let response = await send(message, history, accessToken);

  // The login token was rejected: renew it and try once more
  if (response.status === 401) {
    const session = await refreshSession();

    if (session) {
      response = await send(message, history, session.access_token);
    }
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `The assistant is not available (status ${response.status}).`);
  }

  return data;
};
