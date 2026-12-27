import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { SHOP } from "../../playwright.config";
import type { Report } from "../../src/shared/events";

export const EMAIL = "ada@example.com";

/** Signs up a new user in this browser. `shop` is the address of the shop reporting to that user's project. */
export async function newProject(page: Page): Promise<{ id: string; shop: string }> {
  const account = { email: `${randomBytes(6).toString("hex")}@example.test`, password: "correct horse battery" };
  await page.request.post("/api/auth/signup", { data: account });
  const project = await (await page.request.post("/api/projects", { data: { name: "Test shop" } })).json();
  return { id: project.id, shop: `${SHOP}/?key=${project.publicKey}` };
}

/** The steps that trigger the planted bug: a discount outlives the item it was for. */
export async function breakTheShop(page: Page, shop = SHOP): Promise<void> {
  await page.goto(shop);
  await page.getByRole("button", { name: "Add Gooseneck kettle" }).click();
  await page.getByRole("button", { name: "Add Stoneware mug" }).click();
  await page.getByLabel("Discount code").fill("BREW10");
  await page.getByRole("button", { name: "Apply" }).click();
  await page.getByRole("button", { name: "Remove Gooseneck kettle" }).click();
  await page.getByLabel("Name").fill("Ada Lovelace");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("This is a gift").check();
  await page.getByRole("button", { name: "Place order" }).click();
}

export async function countReports(page: Page, projectId: string): Promise<number> {
  const { issues } = await (await page.request.get(`/api/projects/${projectId}/issues`)).json();
  return issues.reduce((sum: number, issue: { reportCount: number }) => sum + issue.reportCount, 0);
}

export async function onlyRecording(page: Page, projectId: string): Promise<Report> {
  await expect.poll(() => countReports(page, projectId)).toBe(1);
  const { issues } = await (await page.request.get(`/api/projects/${projectId}/issues`)).json();
  const { reports } = await (await page.request.get(`/api/issues/${issues[0].id}`)).json();
  return (await page.request.get(`/api/reports/${reports[0].id}/recording`)).json();
}
