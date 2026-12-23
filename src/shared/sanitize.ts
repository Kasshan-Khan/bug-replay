// Used by the recorder, and again by the player, which cannot trust what it is given.

export const INERT_TAGS = new Set([
  "script",
  "noscript",
  "template",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "base",
  "meta",
  "portal",
]);

const DROPPED_ATTRS = new Set([
  "srcdoc",
  "action",
  "formaction",
  "ping",
  "nonce",
  "integrity",
  "crossorigin",
  "autofocus",
  "autoplay",
]);

const URL_ATTRS = new Set(["src", "href", "xlink:href", "poster", "background", "data"]);

export function isAllowedAttribute(name: string, value: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith("on") || DROPPED_ATTRS.has(lower)) return false;
  if (URL_ATTRS.has(lower) && !isSafeUrl(value)) return false;
  return true;
}

export function isSafeUrl(value: string): boolean {
  // Browsers ignore control characters and whitespace inside a scheme, so
  // "java\nscript:" has to be caught as well.
  const compact = value.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (compact.startsWith("data:")) return compact.startsWith("data:image/") || compact.startsWith("data:font/");
  return !compact.startsWith("javascript:") && !compact.startsWith("vbscript:");
}
