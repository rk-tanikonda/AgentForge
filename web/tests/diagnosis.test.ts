import assert from "node:assert/strict";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { analyze, reportMarkdown } from "../lib/diagnose/analyze";
import { challenges } from "../lib/diagnose/challenges";
import { emptyRepo, isLog, readRepoZip } from "../lib/diagnose/intake";

for (const fixture of challenges) {
  test(`repairs the ${fixture.id} sample and preserves the original Dockerfile`,()=>{
    const original=fixture.files.find(file=>file.path==="Dockerfile")!;
    const repo={files:fixture.files,paths:fixture.files.map(file=>file.path),complete:true,notes:[]};
    const result=analyze({dockerfile:original,logs:fixture.files.filter(file=>isLog(file.path)),repo,context:"."});
    assert.equal(result.original?.text,original.text);
    assert.ok(result.proposal?.includes(fixture.expected));
    assert.equal(result.edits.length,1);
    assert.ok(result.signals[0]?.evidence.length);
  });
}

test("keeps npm ci when the uploaded repository contains the existing lockfile",()=>{
  const fixture=challenges[0];
  const files=[...fixture.files,{path:"package-lock.json",text:"{}"}];
  const report=analyze({dockerfile:files[0],repo:{files,paths:files.map(file=>file.path),complete:true,notes:[]},logs:files.filter(file=>isLog(file.path)),context:"."});
  assert.match(report.proposal!,/COPY package.json package-lock.json \.\//);
  assert.match(report.proposal!,/RUN npm ci/);
});

test("does not replace an npm command for a manifest and lockfile mismatch",()=>{
  const original={path:"Dockerfile",text:"FROM node:24-slim\nRUN npm ci\n"};
  const report=analyze({dockerfile:original,repo:emptyRepo,logs:[{path:"build.log",text:"npm ci can only install packages when package.json and package-lock.json are in sync."}],context:"."});
  assert.equal(report.proposal,undefined);
  assert.match(report.signals[0]?.title,/out of sync/);
});

test("does not patch a generic log error or invent an original Dockerfile",()=>{
  const report=analyze({repo:emptyRepo,context:".",logs:[{path:"app.log",text:'{"level":"error","msg":"ECONNREFUSED","api_key":"anything"}'}]});
  assert.equal(report.original,undefined);
  assert.equal(report.proposal,undefined);
  assert.equal(report.counts.errors,1);
  assert.match(report.signals[0]?.title,/availability error/);
  assert.doesNotMatch(reportMarkdown(report),/anything/);
});

test("reads safe files from a repository ZIP, ignores private paths, and strips a wrapper",()=>{
  const archive=zipSync({
    "repo/Dockerfile":strToU8("FROM node:24-slim\n"),
    "repo/src/server.js":strToU8("ignored content, retained in path inventory"),
    "repo/logs/error.log":strToU8("build error"),
    "repo/.env":strToU8("test-only-value"),
    "../unsafe.log":strToU8("should not appear"),
  });
  const result=readRepoZip(archive);
  assert.equal(result.complete,true);
  assert.deepEqual(result.paths,["Dockerfile","src/server.js","logs/error.log"]);
  assert.deepEqual(result.files.map(file=>file.path),["Dockerfile","logs/error.log"]);
});

test("skips oversized evidence without losing repository inventory",()=>{
  const result=readRepoZip(zipSync({"app/Dockerfile":strToU8("FROM scratch"),"app/build.log":new Uint8Array(600*1024)}));
  assert.equal(result.files.length,1);
  assert.ok(result.paths.includes("build.log"));
  assert.equal(result.notes.length,1);
});

test("generates a starting Dockerfile only when supported project files identify an entrypoint",()=>{
  const files=[{path:"package.json",text:'{"scripts":{"start":"node index.js"}}'},{path:"package-lock.json",text:"{}"}];
  const report=analyze({repo:{files,paths:files.map(file=>file.path),complete:true,notes:[]},logs:[],context:"."});
  assert.equal(report.original,undefined);
  assert.equal(report.generated,true);
  assert.match(report.proposal!,/RUN npm ci/);
});

test("does not patch a missing path when the suggested replacement might be ignored",()=>{
  const fixture=challenges[1];
  const files=[...fixture.files,{path:".dockerignore",text:"src\n"}];
  const report=analyze({dockerfile:files[0],repo:{files,paths:files.map(file=>file.path),complete:true,notes:[]},logs:files.filter(file=>isLog(file.path)),context:"."});
  assert.equal(report.proposal,undefined);
});
