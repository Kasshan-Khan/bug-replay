// The project key is public, so nothing about the body can be trusted.
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { SCHEMA_VERSION, type ErrorEvent, type ReplayEvent, type Report } from "../src/shared/events.ts";

const unzip = promisify(gunzip);

/** Protects against zip bombs. */
export const MAX_UNPACKED_BYTES = 10 * 1024 * 1024;
const MAX_EVENTS = 20_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export class InvalidReport extends Error {
  readonly statusCode = 400;
}

export interface ParsedReport {
  report: Report;
  json: string;
  /** The first error. It decides which issue the report belongs to. */
  error: ErrorEvent;
  durationMs: number;
}

export async function parseReport(body: Buffer, now = Date.now()): Promise<ParsedReport> {
  const data = parseJson(await unpack(body));
  if (!isObject(data)) throw new InvalidReport("The report is not an object.");
  if (data.version !== SCHEMA_VERSION) throw new InvalidReport("This report version is not supported.");
  if (typeof data.id !== "string" || !/^[0-9a-f]{24}$/.test(data.id)) throw new InvalidReport("The id is not valid.");

  const events = parseEvents(data.events);
  const error = events.find((event): event is ErrorEvent => event.type === "error");
  if (!error) throw new InvalidReport("The report contains no error.");

  const report: Report = {
    version: SCHEMA_VERSION,
    id: data.id,
    url: parsePageUrl(data.url),
    startedAt: parseTime(data.startedAt, now),
    userAgent: typeof data.userAgent === "string" ? cleanText(data.userAgent, 500) : "",
    events,
  };
  return {
    report,
    json: toJson(report),
    error: {
      ...error,
      message: cleanText(error.message, 1_000),
      stack: error.stack === undefined ? undefined : cleanText(error.stack, 10_000),
    },
    durationMs: Math.min(Math.round(events.at(-1)!.t - events[0]!.t), 2 ** 31 - 1),
  };
}

async function unpack(body: Buffer): Promise<string> {
  // Checked by magic number, because a Content-Encoding header would trigger a CORS preflight.
  if (body[0] !== 0x1f || body[1] !== 0x8b) return body.toString("utf8");
  try {
    return (await unzip(body, { maxOutputLength: MAX_UNPACKED_BYTES })).toString("utf8");
  } catch {
    throw new InvalidReport("The report could not be unpacked, or it is too large.");
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidReport("The report is not valid JSON.");
  }
}

function toJson(report: Report): string {
  try {
    return JSON.stringify(report);
  } catch {
    throw new InvalidReport("The report is nested too deeply."); // Thousands of levels overflow the stack.
  }
}

function parseEvents(value: unknown): ReplayEvent[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_EVENTS) {
    throw new InvalidReport("The list of events is missing or has the wrong length.");
  }
  let previous = 0;
  for (const event of value) {
    if (!isObject(event) || !isTime(event.t) || event.t < previous || !hasExpectedFields(event)) {
      throw new InvalidReport("The report contains an event that is not valid.");
    }
    previous = event.t;
  }
  if (value[0].type !== "snapshot") throw new InvalidReport("The report does not start with a snapshot.");
  return value as ReplayEvent[];
}

/** Page content is not checked here, the player does that. */
function hasExpectedFields(event: Record<string, unknown>): boolean {
  const numbers = (...names: string[]) => names.every((name) => Number.isFinite(event[name]));
  const lists = (...names: string[]) => names.every((name) => Array.isArray(event[name]));
  const text = (name: string) => typeof event[name] === "string";
  const optionalText = (name: string) => event[name] === undefined || text(name);

  switch (event.type) {
    case "snapshot":
      return isObject(event.root) && event.root.k === "el" && isPair(event.viewport) && isPair(event.scroll);
    case "dom":
      return lists("removes", "adds", "attrs", "texts");
    case "input":
      return numbers("id") && isObject(event.form) && optionalText("label");
    case "scroll":
      return numbers("x", "y") && (event.id === null || numbers("id"));
    case "move":
      return numbers("x", "y");
    case "click":
      return numbers("x", "y") && text("label");
    case "resize":
      return numbers("width", "height");
    case "error":
      return text("message") && optionalText("stack");
    default:
      return false;
  }
}

function parsePageUrl(value: unknown): string {
  const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : undefined;
  if (!url || !/^https?:$/.test(url.protocol)) throw new InvalidReport("The page address is not valid.");
  return cleanText(url.origin + url.pathname, 2_000);
}

/** Falls back to the server's time when the visitor's clock is far off. */
function parseTime(value: unknown, now: number): number {
  return isTime(value) && value > now - 30 * DAY_MS && value < now + DAY_MS ? Math.round(value) : now;
}

/** PostgreSQL cannot store the character U+0000 in text. */
function cleanText(text: string, maxLength: number): string {
  return text.replaceAll("\u0000", "").slice(0, maxLength);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isPair(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2 && value.every((item) => Number.isFinite(item));
}
