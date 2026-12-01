import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import { createServer } from "vite";

const server = await createServer({ server: { host: "127.0.0.1", port: 0, strictPort: true } });
let browser;
try {
  await server.listen();
  const { port } = server.httpServer.address();
  const base = `http://127.0.0.1:${port}/`;
  browser = await puppeteer.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.goto(base, { waitUntil: "networkidle0" });
  await page.waitForSelector(".recent-row");
  await page.click(".recent-row");
  await page.waitForSelector(".doc-title-input");
  const title = "TRAMA synthetic smoke fixture";
  await page.$eval(".doc-title-input", input => { input.focus(); input.select(); });
  await page.type(".doc-title-input", title);
  assert.equal(await page.$eval(".doc-title-input", input => input.value), title);
  // Leave before the debounce expires: navigation must flush the current revision.
  await page.click(".doc-header-back-btn");
  await page.waitForSelector(".dashboard-screen");
  await page.waitForFunction(expected => [...document.querySelectorAll(".recent-row strong")].some(el => el.textContent === expected), {}, title);
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(expected => [...document.querySelectorAll(".recent-row strong")].some(el => el.textContent === expected), {}, title);
  await page.click(".recent-row");
  await page.waitForSelector(".doc-title-input");
  assert.equal(await page.$eval(".doc-title-input", input => input.value), title);
  assert.deepEqual(errors, []);
  console.log("PASS: isolated browser, edit, immediate close, recent list, reload, reopen; no uncaught page errors.");
} finally {
  if (browser) await browser.close();
  await server.close();
}
