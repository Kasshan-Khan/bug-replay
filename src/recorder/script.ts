/**
 * Entry point of bug-replay.js. One tag is all a website needs:
 *
 *   <script src="https://your-server/bug-replay.js" data-key="pk_..."></script>
 *
 * Reports go to the server the script came from. Without a data-key nothing
 * starts, and the page can call BugReplay.startRecorder() itself.
 */
import { sendTo, startRecorder } from "./index";

export { sendTo, startRecorder };

const script = document.currentScript as HTMLScriptElement | null;
const key = script?.dataset.key;
if (script?.src && key) {
  startRecorder({ onReport: sendTo(new URL(`/api/ingest/${encodeURIComponent(key)}`, script.src).href) });
}
