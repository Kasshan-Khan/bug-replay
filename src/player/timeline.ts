import type { Report } from "../shared/events";

export interface Step {
  kind: "click" | "input" | "error";
  /** Milliseconds from the start of the recording. */
  time: number;
  text: string;
}

export function stepsOf(report: Report): Step[] {
  const start = report.events[0]?.t ?? 0;
  const steps: Step[] = [];
  let typingIn: number | undefined;

  for (const event of report.events) {
    if (event.type !== "click" && event.type !== "input" && event.type !== "error") continue;
    const time = event.t - start;
    if (event.type === "input") {
      if (event.label === undefined) continue; // Changed by the page, not by the user.
      if (typingIn !== event.id) {
        // Clicking into a field and typing is one step.
        if (steps.at(-1)?.text === `Clicked ${event.label}`) steps.pop();
        steps.push({ kind: "input", time, text: `Changed ${event.label}` });
      }
      typingIn = event.id;
      continue;
    }
    typingIn = undefined;
    if (event.type === "click") steps.push({ kind: "click", time, text: `Clicked ${event.label}` });
    else steps.push({ kind: "error", time, text: event.message });
  }
  return steps;
}

export function formatTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
