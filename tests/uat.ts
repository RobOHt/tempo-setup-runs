// Walks through the page the way a reader would and stops at the first surprise.
//
//   node tests/uat.ts https://tempo-setup-runs.robinzhongsh2.workers.dev [folder for pictures]
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import type { Page } from "playwright-core";

const [url = "http://localhost:5188", folder] = process.argv.slice(2);
if (folder) mkdirSync(folder, { recursive: true });
const browser = await chromium.launch();
const problems: string[] = [];

async function open(path: string, options: Parameters<typeof browser.newPage>[0]): Promise<Page> {
  const page = await browser.newPage(options);
  page.on("console", (message) => message.type() === "error" && problems.push(`${path}: ${message.text()}`));
  page.on("pageerror", (error) => problems.push(`${path}: ${error.message}`));
  page.on("response", (response) => response.status() >= 400 && problems.push(`${path}: ${response.status()} ${response.url()}`));
  await page.goto(url + path, { waitUntil: "networkidle" });
  return page;
}
const shot = (page: Page, name: string, fullPage = false) => (folder ? page.screenshot({ path: join(folder, `${name}.png`), fullPage }) : undefined);
const transform = (page: Page) => page.locator(".world").evaluate((element) => (element as HTMLElement).style.transform);
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function step(name: string, work: () => Promise<void>): Promise<void> {
  await work();
  console.log(`ok  ${name}`);
}

const desk = { viewport: { width: 1440, height: 900 } };
const page = await open("/", desk);

await step("the first screen shows a canvas for all 12 apps, and every picture loads", async () => {
  assert.equal(await page.locator(".hero .frame").count(), 12);
  const broken = await page.locator(".hero .frame img").evaluateAll((images) => images.filter((image) => !(image as HTMLImageElement).naturalWidth).length);
  assert.equal(broken, 0);
  await shot(page, "home");
});

await step("dragging moves the canvas and does not open a run", async () => {
  const before = await transform(page);
  const frame = await page.locator(".hero .frame").nth(4).boundingBox();
  assert.ok(frame);
  await page.mouse.move(frame.x + 30, frame.y + 30);
  await page.mouse.down();
  await page.mouse.move(frame.x + 130, frame.y + 90, { steps: 8 });
  await page.mouse.up();
  assert.notEqual(await transform(page), before);
  assert.equal(new URL(page.url()).hash, "");
});

await step("the buttons zoom, and Fit puts everything back", async () => {
  await page.getByRole("button", { name: "Fit" }).click();
  const fitted = await transform(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  assert.notEqual(await transform(page), fitted);
  await shot(page, "zoomed");
  await page.getByRole("button", { name: "Fit" }).click();
  assert.equal(await transform(page), fitted);
});

await step("clicking a canvas opens its run, with the log", async () => {
  await page.locator(".hero .frame", { hasText: "Chatwoot" }).click();
  await page.waitForURL(/#\/chatwoot\/1$/);
  await page.locator(".run h1", { hasText: "Chatwoot" }).waitFor();
  await page.locator(".steps li").first().waitFor();
  assert.ok((await page.locator(".steps li").count()) > 10);
  await shot(page, "run");
});

await step("every run opens, shows a picture and a log", async () => {
  await page.getByRole("link", { name: "All apps" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".hero .frame").length === 12);
  const links = await page.locator(".plot .row > a").evaluateAll((all) => all.map((link) => (link as HTMLAnchorElement).getAttribute("href") ?? ""));
  const tabs = new Set(links);
  for (const link of links) {
    await page.goto(`${url}/${link}`);
    for (const tab of await page.locator(".run nav a").evaluateAll((all) => all.map((item) => (item as HTMLAnchorElement).getAttribute("href") ?? ""))) tabs.add(tab);
  }
  for (const tab of tabs) {
    await page.goto(`${url}/${tab}`);
    await page.locator(".steps li").first().waitFor({ timeout: 10_000 });
    await page.locator(".run .stage img").waitFor({ timeout: 10_000 });
  }
  console.log(`    ${tabs.size} runs`);
});

await step("the back button returns to the first screen", async () => {
  await page.goto(`${url}/#/memos/1`);
  await page.getByRole("link", { name: "All apps" }).click();
  await page.locator(".hero").waitFor();
  await page.goBack();
  await page.locator(".run h1").waitFor();
  await page.goBack();
});

await step("the canvas works from the keyboard", async () => {
  await page.goto(`${url}/#/`);
  await page.reload({ waitUntil: "networkidle" });
  await page.keyboard.press("Tab");
  const target = await page.evaluate(() => document.activeElement?.getAttribute("href"));
  assert.match(target ?? "", /^#\/[a-z-]+\/\d$/);
  await page.keyboard.press("Enter");
  await page.locator(".run h1").waitFor();
});

await step("every canvas can be seen when the keyboard reaches it", async () => {
  await page.goto(`${url}/#/`);
  await page.reload({ waitUntil: "networkidle" });
  for (let index = 0; index < 12; index++) {
    // A real key press. A call to focus() from a script scrolls the page in a way no reader would see.
    await page.keyboard.press("Tab");
    await page.waitForTimeout(120);
    const seen = await page.locator(":focus").evaluate((element) => {
      const a = element.getBoundingClientRect();
      const b = element.closest(".stage")!.getBoundingClientRect();
      const width = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0);
      const height = Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top, 0);
      return (Math.max(0, width) * Math.max(0, height)) / (a.width * a.height);
    });
    assert.ok(seen > 0.95, `canvas ${index + 1} is ${Math.round(seen * 100)}% visible`);
  }
});

await step("a link to a finding opens at that finding, with every Expo release in its table", async () => {
  const linked = await open("/#expo", desk);
  await linked.waitForFunction(() => Math.abs(document.getElementById("expo")?.getBoundingClientRect().top ?? 999) < 60);
  assert.equal(await linked.locator("#expo tbody tr").count(), 7);
  assert.equal(await linked.locator("#expo td.bad").count(), 5 + 7);
  assert.equal(await linked.locator("#expo tbody td:last-child", { hasText: "Renders" }).count(), 7);
  await shot(linked, "expo");
  await linked.close();
});

await step("nothing runs off the side at 360, 390, 768 and 1024 pixels", async () => {
  for (const width of [360, 390, 768, 1024]) {
    const narrow = await open("/", { viewport: { width, height: 800 } });
    assert.ok((await sideways(narrow)) <= 0, `home at ${width}`);
    if (width === 390) await shot(narrow, "phone", true);
    await narrow.goto(`${url}/#/chat-ui/1`);
    await narrow.locator(".steps li").first().waitFor();
    assert.ok((await sideways(narrow)) <= 0, `run at ${width}`);
    await narrow.close();
  }
});

await step("dark mode has its own colours", async () => {
  const dark = await open("/", { ...desk, colorScheme: "dark" });
  const ground = await dark.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(ground, "rgb(13, 14, 20)");
  await shot(dark, "dark", true);
  await dark.close();
});

await step("no errors in the console and no failed requests", async () => {
  assert.deepEqual(problems, []);
});
await browser.close();
