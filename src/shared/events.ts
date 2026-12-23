/**
 * Every DOM node gets a numeric id. A recording is one full snapshot followed by small
 * changes that refer to those ids.
 */

export const SCHEMA_VERSION = 1;

/** Live state of a form control, which the HTML attributes do not reflect. */
export interface FormState {
  value?: string;
  checked?: boolean;
  selected?: number[];
}

export interface SerializedElement {
  k: "el";
  id: number;
  tag: string;
  /** Namespace, only when it is not plain HTML (SVG, MathML). */
  ns?: string;
  attrs: Record<string, string>;
  children: SerializedNode[];
  /** Rules of a stylesheet, inlined so the replay does not depend on the original file. */
  css?: string;
  form?: FormState;
  scroll?: [x: number, y: number];
  /** Set when the content was left out on purpose. The player draws an empty box this size. */
  box?: [width: number, height: number];
}

export interface SerializedText {
  k: "text";
  id: number;
  text: string;
}

/** Comments keep their place (frameworks use them as anchors) but not their content. */
export interface SerializedComment {
  k: "comment";
  id: number;
}

export type SerializedNode = SerializedElement | SerializedText | SerializedComment;

/** Applied in this order: removes, adds, attrs, texts. */
export interface DomChange {
  removes: number[];
  /** `next` is the sibling to insert before, or null for "at the end". */
  adds: { parent: number; next: number | null; node: SerializedNode }[];
  attrs: { id: number; name: string; value: string | null }[];
  texts: { id: number; text: string }[];
}

export interface SnapshotEvent {
  type: "snapshot";
  t: number;
  root: SerializedElement;
  viewport: [width: number, height: number];
  scroll: [x: number, y: number];
}

export interface ErrorEvent {
  type: "error";
  t: number;
  source: "error" | "unhandledrejection";
  message: string;
  stack?: string;
}

/** `t` is milliseconds since recording started. */
export type ReplayEvent =
  | SnapshotEvent
  | ErrorEvent
  | ({ type: "dom"; t: number } & DomChange)
  /** `label` is set when the user made the change, and missing when the page's own code did. */
  | { type: "input"; t: number; id: number; form: FormState; label?: string }
  | { type: "scroll"; t: number; id: number | null; x: number; y: number }
  | { type: "move"; t: number; x: number; y: number }
  | { type: "click"; t: number; x: number; y: number; label: string }
  | { type: "resize"; t: number; width: number; height: number };

export interface Report {
  version: typeof SCHEMA_VERSION;
  id: string;
  /** Origin and path only. Query strings and hashes often carry tokens. */
  url: string;
  /** Wall-clock time (ms since epoch) that corresponds to t = 0. */
  startedAt: number;
  userAgent: string;
  events: ReplayEvent[];
}
