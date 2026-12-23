import type { ReplayEvent, SnapshotEvent } from "../shared/events";

/**
 * Ring buffer of segments. Changes only make sense on top of their snapshot, so old
 * events are dropped a whole segment at a time.
 */
export class SegmentBuffer {
  private segments: ReplayEvent[][] = [];

  constructor(private keep = 2) {}

  startSegment(snapshot: SnapshotEvent): void {
    this.segments.push([snapshot]);
    if (this.segments.length > this.keep) this.segments.shift();
  }

  push(event: ReplayEvent): void {
    this.segments.at(-1)?.push(event);
  }

  get segmentStart(): number {
    return this.segments.at(-1)?.[0]?.t ?? 0;
  }

  get segmentLength(): number {
    return this.segments.at(-1)?.length ?? 0;
  }

  events(): ReplayEvent[] {
    return this.segments.flat();
  }
}
