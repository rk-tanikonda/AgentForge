import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

test.skip(process.env.FORGE_PUBLIC_LAB !== "1", "Requires the public WebAssembly lab build");

test("a public visitor runs every MCP case, inspects results, and compares a baseline", async ({page})=>{
  const errors: string[] = [];
  page.on("pageerror",error=>errors.push(error.message));
  await page.goto("/lab.html");
  await expect(page.getByRole("heading",{name:"MCP reliability lab"})).toBeVisible();
  await page.getByRole("button",{name:"Run all ten"}).click();
  await expect(page.getByText("10/10 completed · 59/59 checks")).toBeVisible({timeout:45_000});
  await expect(page.getByText("6/6 checks passed",{exact:false})).toBeVisible();
  await expect(page.getByText(/Incident channel:/)).toBeVisible();
  const screenshot=process.env.FORGE_SCREENSHOTS;
  if(screenshot){
    await mkdir(screenshot,{recursive:true});
    await page.screenshot({path:join(screenshot,"public-lab.png"),fullPage:true});
  }
  await page.getByRole("button",{name:"Run without MCP"}).click();
  await expect(page.getByRole("button",{name:/Model-only baseline · 2\/6/})).toBeVisible();
  await expect(page.getByText(/service logs are unavailable/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("10/10 completed · 59/59 checks")).toBeVisible();
  await expect(page.getByRole("link",{name:"Test data"})).toHaveAttribute("href","/lab-runtime/cases.json");
  expect(errors).toEqual([]);
});

test("a mobile visitor can filter difficulty and inspect downloadable fixture data",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/lab.html");
  await page.getByLabel("Difficulty").selectOption("Expert");
  await expect(page.getByRole("button",{name:/Compound fulfillment outage/})).toBeVisible();
  await expect(page.getByRole("button",{name:/Rate-limited inventory/})).toHaveCount(0);
  await page.getByRole("button",{name:/Compound fulfillment outage/}).click();
  await page.getByRole("button",{name:"Test data",exact:true}).click();
  await expect(page.getByRole("heading",{name:"MCP mock data"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Download case"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
