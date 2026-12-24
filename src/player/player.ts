import type { ReplayEvent, Report, SnapshotEvent } from "../shared/events";
import { Rebuilder } from "./rebuilder";

const CSP = "default-src 'none'; img-src * data: blob:; media-src *; font-src * data:; style-src * 'unsafe-inline'";

export interface PlayerState {
  time: number;
  duration: number;
  playing: boolean;
}

/** All times are milliseconds from the start of the recording. */
export class Player {
  readonly duration: number;
  speed = 1;
  onUpdate: (state: PlayerState) => void = () => {};

  private events: ReplayEvent[];
  private start: number;
  private time = 0;
  /** Index of the first event that has not been applied yet. */
  private position = 0;
  private playing = false;
  private lastFrame = 0;

  private stage = document.createElement("div");
  private frame = document.createElement("iframe");
  private cursor = document.createElement("div");
  private rebuilder: Rebuilder;
  private viewport: [number, number] = [0, 0];
  private resizeObserver: ResizeObserver;

  constructor(
    private container: HTMLElement,
    report: Report,
  ) {
    this.events = report.events;
    const first = this.events[0];
    if (first?.type !== "snapshot") throw new Error("This recording does not start with a page snapshot.");
    this.start = first.t;
    this.duration = this.events.at(-1)!.t - this.start;

    this.stage.className = "replay-stage";
    this.cursor.className = "replay-cursor";
    this.cursor.hidden = true;
    this.frame.className = "replay-frame";
    this.frame.title = "Replay of the recorded page";
    this.frame.tabIndex = -1;
    // No "allow-scripts": nothing in the recording can run, even if it gets past the sanitiser.
    this.frame.setAttribute("sandbox", "allow-same-origin");
    this.stage.append(this.frame, this.cursor);
    container.append(this.stage);

    const doc = this.frame.contentDocument!;
    doc.open();
    // The doctype matters: without it the page would be laid out in quirks mode.
    doc.write(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${CSP}"></head></html>`);
    doc.close();
    this.rebuilder = new Rebuilder(doc);

    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(container);
    this.seek(0);
  }

  play(): void {
    if (this.playing) return;
    if (this.time >= this.duration) this.seek(0);
    this.playing = true;
    this.lastFrame = performance.now();
    requestAnimationFrame(this.tick);
    this.notify();
  }

  pause(): void {
    this.playing = false;
    this.notify();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(time: number): void {
    const target = Math.min(Math.max(time, 0), this.duration);
    const until = this.start + target;

    // Start from the closest snapshot before the target, unless simply playing on is shorter.
    let snapshot = 0;
    this.events.forEach((event, index) => {
      if (event.type === "snapshot" && event.t <= until) snapshot = index;
    });
    if (target < this.time || snapshot >= this.position) {
      this.loadSnapshot(this.events[snapshot] as SnapshotEvent);
      this.position = snapshot + 1;
    }
    this.advance(until, false);
    this.time = target;
    this.notify();
  }

  destroy(): void {
    this.playing = false;
    this.resizeObserver.disconnect();
    this.stage.remove();
  }

  private tick = (frameTime: number): void => {
    if (!this.playing) return;
    const elapsed = Math.max(0, frameTime - this.lastFrame);
    this.lastFrame = Math.max(this.lastFrame, frameTime);
    this.time = Math.min(this.time + elapsed * this.speed, this.duration);
    this.advance(this.start + this.time, true);
    if (this.time >= this.duration) this.playing = false;
    else requestAnimationFrame(this.tick);
    this.notify();
  };

  private advance(until: number, animate: boolean): void {
    for (let event = this.events[this.position]; event && event.t <= until; event = this.events[this.position]) {
      this.position += 1;
      try {
        this.apply(event, animate);
      } catch (error) {
        // Recordings come from outside. One damaged event should not end the replay.
        console.warn("Skipped a damaged event in the recording.", error);
      }
    }
  }

  private apply(event: ReplayEvent, animate: boolean): void {
    switch (event.type) {
      case "snapshot":
        // While playing, the page already looks like this. Rebuilding it would only cause a flicker.
        break;
      case "dom":
        this.rebuilder.applyDom(event);
        break;
      case "input":
        this.rebuilder.applyForm(event.id, event.form);
        break;
      case "scroll":
        if (event.id === null) this.scrollPage(event.x, event.y);
        else this.rebuilder.scrollElement(event.id, event.x, event.y);
        break;
      case "resize":
        this.viewport = [event.width, event.height];
        this.fit();
        break;
      case "move":
        this.moveCursor(event.x, event.y);
        break;
      case "click":
        this.moveCursor(event.x, event.y);
        if (animate) this.showClick(event.x, event.y);
        break;
      case "error":
        break;
    }
  }

  private loadSnapshot(event: SnapshotEvent): void {
    this.viewport = [...event.viewport];
    this.fit(); // Before loading, so the page is laid out at the right size when it is scrolled.
    this.rebuilder.load(event.root);
    this.scrollPage(...event.scroll);
    this.cursor.hidden = true;
  }

  private scrollPage(x: number, y: number): void {
    this.frame.contentWindow?.scrollTo({ left: x, top: y, behavior: "instant" });
  }

  private moveCursor(x: number, y: number): void {
    this.cursor.hidden = false;
    this.cursor.style.transform = `translate(${x}px, ${y}px)`;
  }

  private showClick(x: number, y: number): void {
    const ripple = document.createElement("div");
    ripple.className = "replay-click";
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    ripple.addEventListener("animationend", () => ripple.remove());
    this.stage.append(ripple);
  }

  private fit(): void {
    const [width, height] = this.viewport;
    if (!width || !height) return;
    const scale = Math.min(this.container.clientWidth / width, this.container.clientHeight / height, 1);
    this.frame.style.width = this.stage.style.width = `${width}px`;
    this.frame.style.height = this.stage.style.height = `${height}px`;
    this.stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }

  private notify(): void {
    this.onUpdate({ time: this.time, duration: this.duration, playing: this.playing });
  }
}
