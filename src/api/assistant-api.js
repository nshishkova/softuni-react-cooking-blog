// Kitchen Assistant (AI agent), see worker/index.js
import { postToWorker } from "./worker-request";

export const ask = (message, history) => postToWorker("/api/assistant", { message, history });
