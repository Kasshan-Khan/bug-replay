import { containsSensitiveRegion, isBlocked, privacyOf } from "./privacy";

const INTERACTIVE = "button,a,summary,label,input,select,textarea,[role=button],[role=link],[role=tab],[role=menuitem]";

export function describe(target: Element): string {
  if (target.closest("[data-replay-block]")) return "hidden element";
  const el = target.closest(INTERACTIVE) ?? target;
  const type = el.getAttribute("type") ?? "";
  const isToggle = el.localName === "input" && (type === "checkbox" || type === "radio");
  const kind = isToggle ? type : (KINDS[el.localName] ?? el.getAttribute("role") ?? el.localName);
  const name = nameOf(el);
  return name ? `${kind} "${name}"` : kind;
}

// The browser follows a label click with a click on its control.
export function isLabelClick(target: Element): boolean {
  const el = target.closest(INTERACTIVE);
  return el?.localName === "label" && (el as HTMLLabelElement).control !== null;
}

const KINDS: Record<string, string> = { a: "link", input: "field", textarea: "field", select: "dropdown" };

function nameOf(el: Element): string {
  if (isBlocked(el) || privacyOf(el) === "mask") return "";
  if (["input", "textarea", "select"].includes(el.localName)) {
    return shorten(el.getAttribute("aria-label") ?? el.getAttribute("name") ?? el.id);
  }
  const label = el.getAttribute("aria-label");
  if (label) return shorten(label);
  if (!el.matches(INTERACTIVE)) return shorten(el.id);
  return containsSensitiveRegion(el) ? "" : shorten(el.textContent ?? "");
}

function shorten(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 40 ? `${clean.slice(0, 39)}…` : clean;
}
