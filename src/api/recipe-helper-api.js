// Recipe Helper (AI workflow), see worker/recipe-helper.js
import { postToWorker } from "./worker-request";

export const draft = (title, notes) => postToWorker("/api/recipe-helper", { title, notes });
