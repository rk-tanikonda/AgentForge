import { applyEdits, instructions } from "./dockerfile";
import { readLogs, redact } from "./logs";
import { rules } from "./rules";
import type { Input, Report, RuleContext } from "./types";

function contextPath(root: string, path: string) {
  const prefix = root.trim().replace(/^\.\//, "").replace(/\/$/, "");
  return (!prefix || prefix==="." ? "" : prefix + "/") + path.replace(/^\.\//, "");
}

function template(context: RuleContext) {
  if (context.hasPath("package.json")) {
    try {
      const manifest = JSON.parse(context.lookup("package.json") ?? "{}");
      if (typeof manifest?.scripts?.start !== "string") return "";
      const locked = ["package-lock.json","npm-shrinkwrap.json"].find(context.hasPath);
      const version = /^(?:>=|\^|~)?(2[0246])(?:\.0){0,2}$/.exec(String(manifest.engines?.node ?? ""))?.[1] ?? "24";
      return [
        `FROM node:${version}-bookworm-slim`, "WORKDIR /app",
        `COPY package.json${locked ? " " + locked : ""} ./`, locked ? "RUN npm ci" : "RUN npm install --package-lock=false",
        "COPY . .", 'CMD ["npm", "start"]', "",
      ].join("\n");
    } catch { return ""; }
  }
  const app = ["main.py", "app.py"].find(context.hasPath);
  if (context.hasPath("requirements.txt") && app) return [
    "FROM python:3.12-slim", "WORKDIR /app", "COPY requirements.txt ./",
    "RUN pip install --no-cache-dir -r requirements.txt", "COPY . .", `CMD ["python", "${app}"]`, "",
  ].join("\n");
  return "";
}

export function analyze(input: Input): Report {
  const lines=readLogs(input.logs);
  const context: RuleContext = {
    input, lines,
    docker:instructions(input.dockerfile?.text ?? ""),
    hasPath: path => input.repo.paths.includes(contextPath(input.context,path)),
    lookup: path => input.repo.files.find(file=>file.path===contextPath(input.context,path))?.text,
    paths:input.repo.paths.flatMap(path=>{
      const prefix=contextPath(input.context,"");
      return path.startsWith(prefix)?[path.slice(prefix.length)]:[];
    }),
  };
  const signals=rules.flatMap(rule=>rule(context) ?? []);
  const original=input.dockerfile;
  const {fixed,edits}=original ? applyEdits(original.text,signals.flatMap(signal=>signal.edit??[])) : {fixed:"",edits:[]};
  const generated=original? "" : template(context);
  const notes=[...input.repo.notes];
  if (original && !fixed) notes.push("No Dockerfile edit was justified by the supplied evidence. The findings show what to confirm next.");
  if (!original && !generated) notes.push("Include the build’s Dockerfile or a supported project manifest to get a proposed file.");
  if (generated) notes.push("This is a starting Dockerfile inferred from the project files. Review its entrypoint and add a project-specific .dockerignore before building.");
  const errors=lines.filter(line=>line.severity==="error");
  const warnings=lines.filter(line=>line.severity==="warning");
  return {
    original, proposal:fixed||generated||undefined, generated:!!generated, signals, edits, notes,
    highlights:(errors.length ? errors : warnings.length ? warnings : lines).slice(0,8),
    counts:{lines:lines.length,errors:errors.length,warnings:warnings.length},
    verification:fixed||generated ? "Save or review the proposal as Dockerfile.fixed. From the original build context run docker build -f Dockerfile.fixed -t app:review . Then repeat the health check or command that failed." :
      "Repeat the original build command after addressing the finding and capture the earliest failing step if it persists.",
  };
}

export function reportMarkdown(report: Report) {
  const findings=report.signals.flatMap(signal=>[
    "## " + signal.title, "", signal.explanation, "", ...signal.evidence.map(row=>`- ${row.source}:${row.number} · ${row.text}`),
    "", signal.edit?.summary ?? "", signal.verify, "",
  ]);
  return redact(["# Build diagnosis","", ...findings,"## Verification","",report.verification,"",...report.notes].join("\n"))+"\n";
}
