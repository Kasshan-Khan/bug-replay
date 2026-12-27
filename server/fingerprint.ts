// Groups by message and top stack frames, minus whatever changes between users (ids,
// numbers) or releases (line numbers, hashes in file names).
import { createHash } from "node:crypto";

export interface Grouping {
  fingerprint: string;
  title: string;
  /** Where it happened, for the issue list. */
  culprit: string;
}

interface Frame {
  fn: string;
  file: string;
}

const FRAMES_USED = 3;
/** Matching takes four times as long for a line twice as long. Real lines are far shorter. */
const MAX_LINE_LENGTH = 1_000;

export function groupError(error: { message: string; stack?: string }, pageUrl: string): Grouping {
  // Browsers prefix uncaught errors, but not the same error in a rejected promise.
  const title = error.message.replace(/^Uncaught (\(in promise\) )?/, "") || "Unknown error";
  const frames = parseStack(error.stack ?? "").slice(0, FRAMES_USED);
  const page = new URL(pageUrl).pathname;

  const location = frames.length ? frames.map((frame) => `${frame.fn}@${frame.file}`) : [page];
  const fingerprint = createHash("sha256")
    .update([normalizeMessage(title), ...location].join("\n"))
    .digest("hex");

  const top = frames[0];
  const culprit = !top ? page : top.fn === "?" ? top.file : `${top.fn} in ${top.file}`;
  return { fingerprint, title, culprit };
}

export function normalizeMessage(message: string): string {
  return message
    .replace(/https?:\/\/[^\s'")]+/g, "<url>")
    .replace(/\b(?=[0-9a-f-]*\d)[0-9a-f]{8,}(-[0-9a-f]{4,})*\b/gi, "<id>")
    .replace(/"[^"]*"/g, "<text>")
    .replace(/\d+/g, "<n>")
    .trim();
}

export function parseStack(stack: string): Frame[] {
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(0, 50)) {
    if (line.length > MAX_LINE_LENGTH) continue;
    // Chrome and Edge: "at fn (url:1:2)" or "at url:1:2". Firefox and Safari: "fn@url:1:2".
    const match =
      /^\s*at (?:async )?(?:(.*?) \()?([a-z][a-z-]*:\/\/.+?):\d+(?::\d+)?\)?$/.exec(line) ??
      /^(.*?)@([a-z][a-z-]*:\/\/.+?):\d+(?::\d+)?$/.exec(line);
    if (match) frames.push({ fn: cleanFunction(match[1] ?? ""), file: cleanFile(match[2]!) });
  }
  return frames;
}

function cleanFunction(name: string): string {
  // Each browser has its own way to say "no name".
  if (!name || name.includes("<anonymous>") || name.endsWith("<")) return "?";
  return name.replace(/^(new|async) /, "").replace(/ \[as .*\]$/, "");
}

function cleanFile(url: string): string {
  const path = URL.canParse(url) ? new URL(url).pathname : url;
  // "/assets/index-BxY12abc.js" and next week's "/assets/index-Qw93kLmz.js" are the same file.
  return path.replace(/[-.](?=[\w-]*[0-9A-Z])[\w-]{8,}(?=\.\w+$)/, "");
}
