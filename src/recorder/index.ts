import { SCHEMA_VERSION, type ErrorEvent, type ReplayEvent, type Report } from "../shared/events";
import { describe, isLabelClick } from "./describe";
import { DomRecorder } from "./dom-recorder";
import { History } from "./history";
import { isBlocked, privacyOf } from "./privacy";
import { readForm } from "./serialize";

export { sendTo } from "./transport";
export type { Report } from "../shared/events";

export interface RecorderOptions {
  /**
   * Called with the recording shortly after an error. Nothing is handed over otherwise.
   * `leaving` means the page is being closed, so only synchronous work will still finish.
   */
  onReport(report: Report, context: { leaving: boolean }): void;
  /** How much of the time before an error a report covers. Default one minute. */
  keepMs?: number;
  /** Less than that if there are more events than this. Default 8000. */
  keepEvents?: number;
  /** How long to keep recording after an error, to show what the user did next. Default 1500 ms. */
  afterErrorMs?: number;
  /** Stop reporting after this many reports on one page load. Default 5. */
  maxReports?: number;
}

export interface Recorder {
  /** The recording so far, without waiting for an error. */
  capture(): Report;
  stop(): void;
}

const MOVE_INTERVAL_MS = 50;
const SYNC_INTERVAL_MS = 100;
const SILENT_INTERVAL_MS = 1_000;
/** Merging old events may take this long even when the browser is never idle. */
const MIN_MERGE_MS = 4;
const MAX_ERRORS_PER_REPORT = 10;

export function startRecorder(options: RecorderOptions): Recorder {
  const { onReport, keepMs = 60_000, keepEvents = 8_000, afterErrorMs = 1_500, maxReports = 5 } = options;

  const startedAt = Date.now();
  const origin = performance.now();
  const now = () => Math.round(performance.now() - origin);

  const history = new History();
  const listeners = new AbortController();
  const scrolled = new Set<Element>();
  let pageScroll = "";
  let syncTimer: number | undefined;
  let silentTimer: number | undefined;
  let reportTimer: number | undefined;
  let merging = false;
  let stopped = false;
  let reports = 0;
  let errorsInReport = 0;
  let lastMove = -Infinity;

  function guard<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
    return (...args) => {
      if (stopped) return;
      try {
        fn(...args);
      } catch (error) {
        stop();
        console.warn("[bug-replay] Recording stopped because of an internal error.", error);
      }
    };
  }

  const dom = new DomRecorder(
    document,
    {
      onChange: (change) => {
        push({ type: "dom", t: now(), ...change });
        scheduleSync();
      },
      onRootReplaced: () => snapshot(),
    },
    guard,
  );

  function push(event: ReplayEvent): void {
    history.push(event);
    if (history.length > 2 * keepEvents) history.mergeOldest(); // The browser cannot keep up.
    // Not for every single event that gets too old.
    if (!merging && hasOldEvents(1.1)) scheduleMerge();
  }

  function hasOldEvents(tolerance = 1): boolean {
    return history.oldest < now() - keepMs * tolerance || history.length > keepEvents * tolerance;
  }

  function scheduleMerge(): void {
    merging = true;
    const merge = guard((deadline?: IdleDeadline) => {
      const until = performance.now() + Math.max(deadline?.timeRemaining() ?? 0, MIN_MERGE_MS);
      while (hasOldEvents() && performance.now() < until) history.mergeSome();
      merging = false;
      if (hasOldEvents()) scheduleMerge();
    });
    if ("requestIdleCallback" in window) requestIdleCallback(merge, { timeout: 2_000 });
    else setTimeout(merge, 0);
  }

  function snapshot(): void {
    pageScroll = `${Math.round(scrollX)},${Math.round(scrollY)}`;
    push({
      type: "snapshot",
      t: now(),
      root: dom.snapshot(),
      viewport: [innerWidth, innerHeight],
      scroll: [Math.round(scrollX), Math.round(scrollY)],
    });
  }

  /** Records everything up to this moment. */
  function flush(): void {
    dom.flush();
    flushSilent();
    sync();
  }

  function flushSilent(): void {
    clearTimeout(silentTimer);
    silentTimer = undefined;
    dom.flushSilent();
  }

  function scheduleSync(): void {
    syncTimer ??= window.setTimeout(
      guard(() => {
        dom.flush();
        sync();
      }),
      SYNC_INTERVAL_MS,
    );
    silentTimer ??= window.setTimeout(guard(flushSilent), SILENT_INTERVAL_MS);
  }

  /** Scroll positions and form values change without a DOM mutation. */
  function sync(): void {
    clearTimeout(syncTimer);
    syncTimer = undefined;
    recordPageScroll();
    for (const el of scrolled) {
      if (dom.isRecorded(el) && !isBlocked(el)) {
        const id = dom.mirror.get(el)!;
        push({ type: "scroll", t: now(), id, x: Math.round(el.scrollLeft), y: Math.round(el.scrollTop) });
      }
    }
    scrolled.clear();

    // Setting input.value from code fires no event.
    for (const el of document.querySelectorAll("input,textarea,select")) recordForm(el);
  }

  /** Scroll events arrive a frame late, so read the position when it has to be exact. */
  function recordPageScroll(): void {
    const x = Math.round(scrollX);
    const y = Math.round(scrollY);
    if (pageScroll === `${x},${y}`) return;
    pageScroll = `${x},${y}`;
    push({ type: "scroll", t: now(), id: null, x, y });
  }

  function recordForm(el: Element, label?: string): void {
    if (!dom.isRecorded(el) || isBlocked(el)) return;
    const form = readForm(el, privacyOf(el));
    if (!form) return;
    const state = JSON.stringify(form);
    if (label === undefined && state === dom.mirror.forms.get(el)) return;
    dom.mirror.forms.set(el, state);
    push({ type: "input", t: now(), id: dom.mirror.get(el)!, form, label });
  }

  function onInput(event: Event): void {
    const el = event.target;
    if (!(el instanceof Element)) return;
    dom.flush(); // The field itself may have been added a moment ago.
    recordForm(el, describe(el));
  }

  function onError(error: Omit<ErrorEvent, "type" | "t">): void {
    if (reports >= maxReports || errorsInReport >= MAX_ERRORS_PER_REPORT) return;
    flush();
    errorsInReport += 1;
    push({ type: "error", t: now(), ...error });
    reportTimer ??= window.setTimeout(guard(() => sendReport(false)), afterErrorMs);
  }

  function sendReport(leaving: boolean): void {
    if (reportTimer === undefined) return;
    clearTimeout(reportTimer);
    reportTimer = undefined;
    errorsInReport = 0;
    reports += 1;
    onReport(capture(), { leaving });
  }

  function capture(): Report {
    if (!stopped) flush();
    return {
      version: SCHEMA_VERSION,
      id: randomId(),
      url: location.origin + location.pathname,
      startedAt,
      userAgent: navigator.userAgent,
      events: history.since(now() - keepMs),
    };
  }

  function stop(): void {
    stopped = true;
    dom.stop();
    listeners.abort();
    clearTimeout(syncTimer);
    clearTimeout(silentTimer);
    clearTimeout(reportTimer);
  }

  function listen<E extends Event>(target: EventTarget, type: string, handler: (event: E) => void): void {
    // Capture phase, so a page that calls stopPropagation() is still recorded.
    const options = { capture: true, passive: true, signal: listeners.signal };
    target.addEventListener(type, guard(handler) as EventListener, options);
  }

  listen(document, "input", onInput);
  listen(document, "change", onInput);
  listen<PointerEvent>(document, "pointermove", (event) => {
    const t = now();
    if (t - lastMove < MOVE_INTERVAL_MS) return;
    lastMove = t;
    push({ type: "move", t, x: Math.round(event.clientX), y: Math.round(event.clientY) });
  });
  listen<MouseEvent>(document, "click", (event) => {
    const target = event.target instanceof Element ? event.target : document.documentElement;
    if (isLabelClick(target)) return;
    recordPageScroll(); // So the cursor lands on what was clicked.
    let { clientX: x, clientY: y } = event;
    if (event.detail === 0) {
      // Keyboard or script: there is no pointer position.
      const box = target.getBoundingClientRect();
      x = box.x + box.width / 2;
      y = box.y + box.height / 2;
    }
    push({ type: "click", t: now(), x: Math.round(x), y: Math.round(y), label: describe(target) });
    scheduleSync();
  });
  listen(document, "scroll", (event) => {
    if (event.target instanceof Element) {
      scrolled.add(event.target);
      dom.mirror.scrolled.add(event.target);
    }
    scheduleSync();
  });
  listen(window, "resize", () => {
    push({ type: "resize", t: now(), width: innerWidth, height: innerHeight });
    scheduleSync();
  });
  listen(document, "load", scheduleSync); // Stylesheets and iframes.
  listen<globalThis.ErrorEvent>(window, "error", (event) => {
    if (event.target !== window) return; // A failed image or script, not a JavaScript error.
    onError({ source: "error", message: event.message, stack: event.error?.stack });
  });
  listen<PromiseRejectionEvent>(window, "unhandledrejection", (event) => {
    const { reason } = event;
    const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    onError({ source: "unhandledrejection", message, stack: reason instanceof Error ? reason.stack : undefined });
  });
  // The user may leave before the timer fires.
  listen(window, "pagehide", () => sendReport(true));

  guard(() => {
    snapshot();
    dom.start();
  })();

  return { capture, stop };
}

function randomId(): string {
  // crypto.randomUUID() only exists on HTTPS pages; this works everywhere.
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
