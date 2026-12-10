import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { challenges } from "../lib/diagnose/challenges";

const screenshot = process.env.FORGE_DIAGNOSIS_SCREENSHOTS;
const path = process.env.FORGE_PUBLIC_LAB==="1" ? "/" : "/diagnose";

test("diagnoses an uploaded repo ZIP, shows evidence, and saves the original and fixed Dockerfile", async ({page})=>{
  const fixture=challenges[1];
  const marker="agentforge_upload_must_stay_local_83ed8c";
  const files=fixture.files.map(file=>file.path==="Dockerfile"?{...file,text:file.text+`# ${marker}\n`}:file);
  const packet=Buffer.from(zipSync(Object.fromEntries(files.map(file=>[`fixture/${file.path}`,strToU8(file.text)]))));
  const markerBase64=Buffer.from(marker).toString("base64");
  const evidenceRequests: string[]=[];
  page.on("request",request=>{
    const body=request.postDataBuffer();
    const contentType=request.headers()["content-type"]??"";
    if (request.url().includes(marker)||body?.includes(marker)||body?.includes(markerBase64)||body?.includes(packet)||
      /^(?:multipart\/form-data|application\/zip)\b/i.test(contentType)) {
      evidenceRequests.push(request.method());
    }
  });
  await page.goto(path);
  await expect(page.getByRole("heading",{name:/Fix the build.*Understand why/})).toBeVisible();
  if(screenshot){await mkdir(screenshot,{recursive:true});await page.screenshot({path:join(screenshot,"diagnose-home.png"),animations:"disabled"});}
  await page.getByLabel("Repository or evidence files").setInputFiles({
    name:"fixture.zip",mimeType:"application/zip",buffer:packet,
  });
  await expect(page.getByText("2 readable files")).toBeVisible();
  await page.getByRole("button",{name:"Analyze build"}).click();
  await expect(page.getByRole("heading",{name:"Docker could not find a COPY source"})).toBeVisible();
  await expect(page.getByText(/\+ COPY src\/server.js/)).toBeVisible();
  const original=page.waitForEvent("download");
  await page.getByRole("button",{name:"Original",exact:true}).last().click();
  const originalFile=await original;
  expect(originalFile.suggestedFilename()).toBe("Dockerfile.original");
  expect(await readFile((await originalFile.path())!,"utf8")).toBe(files[0].text);
  const fixed=page.waitForEvent("download");
  await page.getByRole("button",{name:"Fixed Dockerfile",exact:true}).click();
  const fixedFile=await fixed;
  expect(fixedFile.suggestedFilename()).toBe("Dockerfile.fixed");
  expect(await readFile((await fixedFile.path())!,"utf8")).toContain(fixture.expected);
  expect(evidenceRequests).toEqual([]);
  if(screenshot)await page.locator("#report").screenshot({path:join(screenshot,"diagnose-results.png"),animations:"disabled"});
});

test("offers hints, awards mastery for a correct diagnosis, and fits a phone",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto(path);
  await page.getByRole("button",{name:/The missing build artifact/}).click();
  await expect(page.getByRole("heading",{name:"Which path does the final image need to copy?"})).toBeVisible();
  await page.getByRole("button",{name:"Reveal hint"}).click();
  await expect(page.getByText(/reads the builder’s filesystem/)).toBeVisible();
  await page.getByRole("button",{name:"/workspace/dist from the build stage",exact:true}).click();
  await page.getByRole("button",{name:"Reveal diagnosis"}).click();
  await expect(page.getByText("1/4 mastered")).toBeVisible();
  await expect(page.getByText(/\+ COPY --from=build \/workspace\/dist/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("1/4 mastered")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("analyzes pasted logs without fabricating a Dockerfile",async({page})=>{
  await page.goto(path);
  await page.getByLabel("Paste build or runtime logs").fill('{"level":"error","msg":"ECONNREFUSED: upstream unavailable"}');
  await page.getByRole("button",{name:"Analyze build"}).click();
  await expect(page.getByRole("heading",{name:"The build or service logged an availability error"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Fixed Dockerfile",exact:true})).toHaveCount(0);
});
