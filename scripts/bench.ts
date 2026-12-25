/**
 * Measures what the recorder costs the page it runs on.
 *
 *   npm run bench              this computer
 *   npm run bench -- --cpu 4   processor slowed down 4 times, roughly a mid-range phone
 *   npm run bench -- --page Large
 *
 * The same page is opened twice, with and without the recorder, and the two take turns so that
 * anything else the computer is doing hits both.
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { chromium, type Page } from "@playwright/test";

interface Bench {
  operations: string[];
  build(size: { rows: number; fields: number; dropdowns: number }): number;
  start(): number;
  measure(name: string): Promise<{ now: number; later: number; longest: number }>;
  finish(name: string): Promise<void>;
  report(): string;
}
declare const bench: Bench;

const PAGES = [
  { name: "Small", rows: 50, fields: 10, dropdowns: 1 },
  { name: "Large", rows: 1_000, fields: 50, dropdowns: 5 },
  { name: "Huge", rows: 10_000, fields: 500, dropdowns: 50 },
];

const { values } = parseArgs({
  options: { cpu: { type: "string", default: "1" }, runs: { type: "string", default: "20" }, page: { type: "string" } },
});
const cpu = Number(values.cpu);
const runs = Number(values.runs);

const files: Record<string, { type: string; body: Buffer }> = {
  "/": { type: "text/html", body: await readFile(new URL("bench.html", import.meta.url)) },
  "/bug-replay.js": {
    type: "text/javascript",
    body: await readFile(new URL("../dist/recorder/bug-replay.js", import.meta.url)),
  },
};
const server = createServer((request, response) => {
  const file = files[request.url ?? ""];
  if (!file) return void response.writeHead(404).end();
  response.writeHead(200, {
    "Content-Type": file.type,
    // Without these two, browsers round their clock to 0.1 ms.
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  });
  response.end(file.body);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

const browser = await chromium.launch();
try {
  console.log(`Chromium ${browser.version()}, ${runs} runs each, processor slowed down ${cpu}x. Medians in ms.`);
  for (const size of PAGES) if (!values.page || size.name === values.page) await benchmark(size);
} finally {
  await browser.close();
  server.close();
}

async function benchmark(size: (typeof PAGES)[number]): Promise<void> {
  const plain = await open();
  const recorded = await open();
  await plain.evaluate((size) => bench.build(size), size);
  const elements = await recorded.evaluate((size) => bench.build(size), size);

  const before = await memoryUsed(recorded);
  const starts: number[] = [];
  for (let i = 0; i < 10; i++) starts.push(await recorded.evaluate(() => bench.start()));
  await recorded.evaluate(() => bench.measure("Change one text"));
  const memory = (await memoryUsed(recorded)) - before;
  const report = await recorded.evaluate(() => bench.report());

  console.log(`\n${size.name} page: ${elements.toLocaleString("en")} elements`);
  console.log(`Starting: ${format(starts)}. Memory: ${kilobytes(memory)}.`);
  console.log(`Snapshot: ${kilobytes(report.length)}, compressed ${kilobytes(gzipSync(report).length)}.`);

  const rows: Record<string, Record<string, string>> = {};
  for (const name of await plain.evaluate(() => bench.operations)) {
    const without: number[] = [];
    const extra: number[] = [];
    const later: number[] = [];
    const longest: number[] = [];
    for (let i = -3; i < runs; i++) {
      const a = await plain.evaluate((name) => bench.measure(name), name);
      const b = await recorded.evaluate((name) => bench.measure(name), name);
      if (i < 0) continue; // Warming up.
      without.push(a.now);
      extra.push(b.now - a.now);
      later.push(b.later);
      longest.push(b.longest);
    }
    for (const page of [plain, recorded]) await page.evaluate((name) => bench.finish(name), name);
    rows[name] = {
      "page alone": format(without),
      "recorder adds": format(extra),
      "and later": format(later),
      "in steps up to": format(longest),
    };
  }
  console.table(rows);
  await plain.close();
  await recorded.close();
}

async function open(): Promise<Page> {
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error("Error on the page:", error));
  page.on("console", (message) => message.type() === "warning" && console.error(message.text()));
  await page.goto(url);
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  return page;
}

async function memoryUsed(page: Page): Promise<number> {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("HeapProfiler.collectGarbage");
  const { usedSize } = await devtools.send("Runtime.getHeapUsage");
  await devtools.detach();
  return usedSize;
}

function format(samples: number[]): string {
  const sorted = samples.toSorted((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  return median < 10 ? median.toFixed(2) : median.toFixed(0);
}

function kilobytes(bytes: number): string {
  return `${Math.round(bytes / 1000).toLocaleString("en")} kB`;
}
