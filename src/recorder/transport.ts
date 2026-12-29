import type { Report } from "../shared/events";
import type { RecorderOptions } from "./index";

const PENDING_KEY = "bug-replay:pending";

/** Browsers refuse larger bodies for requests that outlive the page. */
const MAX_KEEPALIVE_BYTES = 60_000;

/** Reports that cannot be delivered now are kept in the browser and sent on the next visit. */
export function sendTo(endpoint: string): RecorderOptions["onReport"] {
  void retryPending(endpoint);
  return (report, { leaving }) => {
    if (leaving) sendWhileLeaving(endpoint, report);
    else void send(endpoint, report);
  };
}

async function send(endpoint: string, report: Report): Promise<void> {
  const json = JSON.stringify(report);
  try {
    const body = await compress(json);
    // No Content-Type, so that there is no CORS preflight.
    const response = await fetch(endpoint, {
      method: "POST",
      body,
      credentials: "omit",
      keepalive: body.size <= MAX_KEEPALIVE_BYTES,
    });
    if (response.ok) {
      window.dispatchEvent(new CustomEvent("bug-replay:sent", { detail: { id: report.id } }));
    } else if (response.status === 429 || response.status >= 500) {
      keep(json);
    } else {
      // The server will never accept this report. Without a hint, a wrong key would go unnoticed.
      const answer = (await response.json().catch(() => null)) as { message?: string } | null;
      console.warn(`[bug-replay] The report was refused: ${answer?.message ?? response.status}`);
    }
  } catch {
    keep(json); // No connection.
  }
}

/** Not compressed: that is asynchronous, and the page is going away. */
function sendWhileLeaving(endpoint: string, report: Report): void {
  const json = JSON.stringify(report);
  const body = new Blob([json], { type: "text/plain" });
  const sent = body.size <= MAX_KEEPALIVE_BYTES && navigator.sendBeacon(endpoint, body);
  if (!sent) keep(json);
}

async function retryPending(endpoint: string): Promise<void> {
  try {
    const json = localStorage.getItem(PENDING_KEY);
    if (!json) return;
    localStorage.removeItem(PENDING_KEY); // First, so two tabs do not both send it.
    await send(endpoint, JSON.parse(json) as Report);
  } catch {
    // Storage is unavailable or was tampered with.
  }
}

/** Only the latest one, to leave the site's storage alone. */
function keep(json: string): void {
  try {
    localStorage.setItem(PENDING_KEY, json);
  } catch {
    // Storage is full or blocked.
  }
}

async function compress(text: string): Promise<Blob> {
  const blob = new Blob([text]);
  if (!("CompressionStream" in window)) return blob;
  const compressed = await new Response(blob.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  return new Blob([compressed]);
}
