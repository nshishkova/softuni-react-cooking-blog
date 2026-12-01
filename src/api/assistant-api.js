// Talks to the Kitchen Assistant endpoint of our own Worker (worker/index.js)

export const ask = async (message, history, accessToken) => {
  const response = await fetch("/api/assistant", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ message, history }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `The assistant is not available (status ${response.status}).`);
  }

  return data;
};
