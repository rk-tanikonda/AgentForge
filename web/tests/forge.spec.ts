import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const screenshotPath = process.env.FORGE_SCREENSHOTS;

test("opens a sandbox, runs the incident, inspects trace and checks, then replays", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"Give models the tools to do real work."})).toBeVisible();
  if(screenshotPath){
    await mkdir(screenshotPath,{recursive:true});
    await page.screenshot({path:join(screenshotPath,"landing.png"),fullPage:true});
  }
  await page.getByRole("button",{name:"Open interactive demo"}).click();
  await expect(page.getByRole("heading",{name:"Overview"})).toBeVisible();
  await page.getByRole("button",{name:"Run incident demo"}).click();
  await expect(page.getByText("8/8 passed",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:/Injected 503/}).first().click();
  await expect(page.getByRole("heading",{name:"Injected 503"})).toBeVisible();
  await page.getByRole("tab",{name:"Execution graph"}).click();
  await expect(page.locator(".react-flow")).toBeVisible();
  await page.getByRole("tab",{name:"Results"}).click();
  await expect(page.getByText(/validate the payment provider/)).toBeVisible();
  if(screenshotPath)await page.screenshot({path:join(screenshotPath,"incident-results.png"),fullPage:true});
  await page.getByRole("button",{name:"Replay",exact:true}).click();
  await expect(page.getByText(/Recorded MCP replay/)).toBeVisible();
  await expect(page.getByText("8/8 passed",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Overview",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Execution activity"})).toBeVisible();
  if(screenshotPath)await page.screenshot({path:join(screenshotPath,"overview.png"),fullPage:true});
});

test("discovers and invokes an MCP tool, persists theme, and compares two configurations", async ({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Open interactive demo"}).click();
  await page.getByRole("button",{name:"MCP servers",exact:true}).click();
  await page.getByRole("button",{name:/Database sandbox/}).click();
  await page.getByRole("button",{name:"Discover",exact:true}).click();
  await expect(page.getByText(/^MCP \d/)).toBeVisible();
  await page.getByRole("button",{name:"read_failures",exact:true}).click();
  await page.getByRole("button",{name:"Invoke tool"}).click();
  await expect(page.getByText(/provider=NULL/)).toBeVisible();
  await page.getByRole("button",{name:"Use dark theme"}).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.getByRole("button",{name:"Model comparison",exact:true}).click();
  await page.getByRole("button",{name:"Run comparison"}).click();
  await expect(page.getByText("8/8 passed",{exact:true})).toHaveCount(2);
});

test("registers accounts, creates a project, and edits a scenario on mobile",async({page})=>{
  await page.setViewportSize({width:400,height:850});
  await page.goto("/");
  await page.getByRole("button",{name:"Create account",exact:true}).click();
  await page.getByLabel("Email").fill(`agentforge-${Date.now()}@example.org`);
  await page.getByLabel("Password").fill("test-password-for-agentforge");
  await page.getByRole("dialog").getByRole("button",{name:"Create account",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Overview"})).toBeVisible();
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("button",{name:"Settings",exact:true}).click();
  await page.getByLabel("Project name",{exact:true}).fill("Browser test project");
  await page.getByRole("button",{name:"Create project",exact:true}).click();
  await page.getByRole("button",{name:"Open navigation"}).click();
  await expect(page.getByText("Browser test project",{exact:true}).first()).toBeVisible();
  await page.getByRole("button",{name:"Chaos scenarios",exact:true}).click();
  await page.getByRole("button",{name:"New scenario",exact:true}).click();
  await page.getByLabel("Scenario name").fill("Browser timeout exercise");
  await page.getByLabel("Task",{exact:true}).fill("Investigate checkout using the fixture playbook.");
  await page.getByRole("button",{name:"Add fault"}).click();
  await page.getByRole("button",{name:"Save scenario"}).click();
  await expect(page.getByRole("heading",{name:"Browser timeout exercise"})).toBeVisible();
});

test("compares the same fixture with and without MCP and reopens its saved results", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button",{name:"Open interactive demo"}).click();
  await page.getByRole("button",{name:"Measure MCP impact"}).click();
  await expect(page.getByRole("heading",{name:"MCP impact"})).toBeVisible();
  await page.getByRole("button",{name:"Run MCP comparison"}).click();
  const mcp=page.getByRole("region",{name:"With MCP"});
  const baseline=page.getByRole("region",{name:"Model only"});
  await expect(mcp.getByText("1/1 passed",{exact:true})).toBeVisible();
  await expect(mcp.getByText("4 of 6 requests",{exact:true})).toBeVisible();
  await expect(baseline.getByText("0/1 passed",{exact:true})).toBeVisible();
  await expect(baseline.getByText("0 of 0 requests",{exact:true})).toBeVisible();
  await page.reload();
  await expect(mcp.getByText(/Repository evidence: 4f38ac1/)).toBeVisible();
  await expect(baseline.getByText(/service logs are unavailable/)).toBeVisible();
  await expect(page.getByRole("button",{name:"View results",exact:true})).toHaveCount(1);
  if(screenshotPath)await page.screenshot({path:join(screenshotPath,"mcp-impact.png"),fullPage:true});
});
