/**
 *   default               typed text is masked; page text and choices are recorded
 *   data-replay-mask      all text and choices inside are masked
 *   data-replay-unmask    typed text inside is recorded (never passwords or card fields)
 *   data-replay-block     the element becomes an empty box
 *
 * The nearest marked ancestor wins.
 */

export type Privacy = "default" | "mask" | "unmask";

const EDITABLE = '[contenteditable]:not([contenteditable="false"])';
const REGION = `[data-replay-mask],[data-replay-unmask],${EDITABLE}`;
const SENSITIVE_REGION = `[data-replay-mask],[data-replay-block],${EDITABLE}`;

export function isPrivacyAttribute(name: string): boolean {
  return name.startsWith("data-replay-") || name === "contenteditable";
}

export function isBlocked(el: Element): boolean {
  return el.hasAttribute("data-replay-block");
}

export function privacyOf(el: Element | null): Privacy {
  const region = el?.closest(REGION);
  if (!region) return "default";
  if (region.hasAttribute("data-replay-mask")) return "mask";
  return region.hasAttribute("data-replay-unmask") ? "unmask" : "mask";
}

export function containsSensitiveRegion(el: Element): boolean {
  return el.querySelector(SENSITIVE_REGION) !== null;
}

export function maskText(text: string): string {
  return text.replace(/\S/g, "•");
}

/** Controls whose value is a label or a choice, not something the user typed. */
const NOT_TYPED = new Set(["button", "submit", "reset", "image", "checkbox", "radio", "range", "color"]);

/** A "show password" toggle turns type=password into type=text, so remember what it was. */
const everPassword = new WeakSet<Element>();

export function maskInputValue(el: Element, value: string, privacy: Privacy): string {
  const type = el.localName === "input" ? (el as HTMLInputElement).type : "text";
  if (type === "password") everPassword.add(el);

  if (everPassword.has(el)) return value ? "•".repeat(8) : ""; // do not reveal the length
  if (type === "hidden") return "";
  if (NOT_TYPED.has(type)) return privacy === "mask" ? maskText(value) : value;

  const autocomplete = el.getAttribute("autocomplete") ?? "";
  const alwaysMask = /\bcc-|one-time-code/.test(autocomplete);
  return privacy === "unmask" && !alwaysMask ? value : maskText(value);
}
