import { nodeImage, replaceInstruction, simpleCopy } from "./dockerfile";
import { filename } from "./intake";
import type { RuleContext, Signal } from "./types";

function npmLock(context: RuleContext): Signal | undefined {
  const evidence = context.lines.filter(row => /npm ci.*(?:lock|usage)|(?:existing|valid) (?:package-lock|npm-shrinkwrap)|EUSAGE|package.json.*in sync|Missing:.*from lock file/i.test(row.text)).slice(0, 4);
  if (!evidence.some(row => /npm ci|lock file|package-lock|npm-shrinkwrap|in sync/i.test(row.text))) return;
  const run = context.docker.find(item => item.name === "RUN" && /^npm ci(?: --[\w=-]+)*$/i.test(item.args));
  const mismatch = evidence.some(row => /in sync|Missing:.*from lock file/i.test(row.text));
  const lock = ["package-lock.json", "npm-shrinkwrap.json"].find(context.hasPath);
  const signal: Signal = {
    id: "npm-lock", title: mismatch ? "The npm lockfile is out of sync" : "npm ci could not read a lockfile",
    confidence: "Supported",
    explanation: mismatch ? "npm ci validates the committed lockfile against package.json and stops if they disagree." :
      "npm ci requires a package-lock.json or npm-shrinkwrap.json in the working directory of the build step.",
    verify: "Generate or refresh the lockfile in the project directory with npm install --package-lock-only, then rebuild from the same context.",
    evidence,
  };
  if (!run || mismatch) return signal;
  const copy = context.docker.filter(item => item.stage === run.stage && item.at < run.at && item.name === "COPY")
    .find(item => /^package\.json\s+(?:\.\/|\.)$/i.test(item.args));
  if (lock && copy) {
    signal.edit = replaceInstruction(copy, `COPY package.json ${lock} ./`, "Copy the existing lockfile before npm ci.");
  } else if (!lock && context.input.repo.complete && context.hasPath("package.json")) {
    signal.edit = replaceInstruction(run, "RUN npm install --package-lock=false", "Use npm install for this repository without a lockfile.");
    signal.verify = "Rebuild, then add and commit a lockfile if the project needs reproducible dependency resolution with npm ci.";
  }
  return signal;
}

function copyPath(context: RuleContext): Signal | undefined {
  const evidence = context.lines.filter(row => /checksum|failed to (?:copy|calculate)|COPY failed|not found in build context|excluded by \.dockerignore/i.test(row.text) && /not found|excluded|no such file/i.test(row.text)).slice(0, 4);
  if (!evidence.length) return;
  const path = evidence.map(row => /["']([\w./-]+)["'](?::\s*)?\s*(?:not found|no such file)/i.exec(row.text)?.[1]).find(Boolean);
  const copy = context.docker.find(item => item.name === "COPY" && simpleCopy(item)?.from.replace(/^\.?\//, "") === path?.replace(/^\.?\//, ""));
  const parsed = copy ? simpleCopy(copy) : undefined;
  const signal: Signal = {
    id: "copy-path", title: parsed?.stage ? "The build stage did not have the expected artifact path" : "Docker could not find a COPY source",
    confidence: "Supported",
    explanation: parsed?.stage ? "COPY --from reads the filesystem of the named build stage. Its source path is resolved from that stage’s filesystem root." :
      "Docker resolves local COPY sources from the build context. A path outside that context or excluded by .dockerignore is unavailable to the build.",
    verify: "Build from the intended context and check the exact spelling, capitalization, and .dockerignore rules for the copied path.",
    evidence,
  };
  if (!copy || !parsed || !path) return signal;
  if (parsed.stage) {
    const stage = context.docker.find(item => item.name === "FROM" && item.args.toLowerCase().endsWith(" as " + parsed.stage?.toLowerCase()));
    const workdir = stage ? context.docker.filter(item => item.stage === stage.stage && item.name === "WORKDIR").at(-1) : undefined;
    const artifact = filename(parsed.from);
    const buildsArtifact = stage && context.docker.some(item => item.stage === stage.stage && item.name === "RUN" &&
      /^(?:dist|build|out|target)$/.test(artifact) && item.args.split(/[\s;&]+/).includes(artifact) && /\bmkdir\b/.test(item.args));
    if (workdir && buildsArtifact && /^\/[\w./-]+$/.test(workdir.args)) {
      const source = workdir.args.replace(/\/$/, "") + "/" + artifact;
      if (source !== parsed.from) signal.edit = replaceInstruction(copy, `COPY --from=${parsed.stage} ${source} ${parsed.to}`, "Point COPY at the artifact created in the build stage’s WORKDIR.");
    }
    return signal;
  }
  const candidates = context.paths.filter(candidate => candidate !== parsed.from && filename(candidate) === filename(parsed.from));
  const ignored = (context.lookup(".dockerignore") ?? "").split(/\r?\n/);
  // Only rewrite simple paths whose repository inventory is complete and
  // where no ignore rules could change the candidate's availability.
  if (context.input.repo.complete && !context.hasPath(parsed.from) && candidates.length === 1 &&
    !ignored.some(line => line.trim() && !line.trim().startsWith("#")) && /^[\w./-]+$/.test(candidates[0])) {
    signal.edit = replaceInstruction(copy, `COPY ${candidates[0]} ${parsed.to}`, "Use the matching file found in the selected build context.");
  }
  return signal;
}

function entrypointMode(context: RuleContext): Signal | undefined {
  const evidence = context.lines.filter(row => /(?:exec|entrypoint).*\.sh.*permission denied/i.test(row.text)).slice(0, 3);
  if (!evidence.length) return;
  const path = /\bexec\s+(\/[\w./-]+\.sh)\s*:/i.exec(evidence[0].text)?.[1];
  const signal: Signal = {
    id:"entrypoint-mode", title:"The entrypoint script lacks execute permission", confidence:"Supported",
    explanation:"The container runtime tried to launch a shell script directly. That path needs execute permission in the final image.",
    verify:"Rebuild with BuildKit, then start the container and confirm that the entrypoint reaches the application startup logs.",
    evidence,
  };
  const copy = context.docker.filter(item => item.name === "COPY" && item.stage === context.docker.at(-1)?.stage)
    .find(item => {
      const parsed = simpleCopy(item);
      return path && parsed && !parsed.stage && parsed.to===path && parsed.from.endsWith(".sh") && context.hasPath(parsed.from);
    });
  if (copy) signal.edit = replaceInstruction(copy, "COPY --chmod=755 " + copy.args, "Mark the copied entrypoint executable without changing other files.");
  return signal;
}

function nodeVersion(context: RuleContext): Signal | undefined {
  const evidence = context.lines.filter(row=> /\bEBADENGINE\b|requires (?:at least |a minimum of )?Node(?:\.js)?(?: version)?\s/i.test(row.text)).slice(0,4);
  if (!evidence.length) return;
  let engines = "";
  try { const pkg=JSON.parse(context.lookup("package.json") ?? "{}"); if (typeof pkg?.engines?.node==="string") engines=pkg.engines.node.trim(); } catch { /* No usable manifest. */ }
  const required = /^(?:>=|\^|~)?(\d+)(?:\.0){0,2}(?:\.x)?$/.exec(engines);
  const image = context.docker.filter(item=>item.name==="FROM" && nodeImage(item));
  const signal:Signal={
    id:"node-engine",title:"Node.js is outside the project’s supported range",confidence:"Supported",
    explanation:"The dependency installer reported a Node.js engine mismatch. Compare the image tag with the project and dependency engine ranges.",
    verify:"Rebuild and confirm the reported Node.js version satisfies the engine range before installing dependencies.",
    evidence,
  };
  if (required && image.length===1 && Number(required[1])>=18 && Number(required[1])<=30) {
    const parsed=nodeImage(image[0])!;
    if (Number(parsed[1])<Number(required[1])) {
      signal.edit=replaceInstruction(image[0], "FROM " + image[0].args.replace(/^node:\d+(?:\.\d+){0,2}/, "node:"+required[1]), "Update the base image to the major Node.js version declared by the project.");
    }
  }
  return signal;
}

function pythonBuild(context: RuleContext): Signal | undefined {
  const evidence = context.lines.filter(row=>/pg_config.*(?:not found|required)|(?:cannot find|missing).*pg_config/i.test(row.text)).slice(0,4);
  if (!evidence.length) return;
  const signal:Signal={
    id:"python-postgres",title:"The Python build is missing PostgreSQL development tools",confidence:"Supported",
    explanation:"A source build for a PostgreSQL driver needs pg_config and development headers. Slim Debian-based Python images do not include that tool by default.",
    verify:"Rebuild and confirm the driver compiles or choose a wheel compatible with the project’s target platform.",
    evidence,
  };
  const run=context.docker.find(item=>item.name==="RUN" && /^(?:python\s+-m\s+)?pip(?:3)?\s+install\b/.test(item.args));
  const base=context.docker.find(item=>item.name==="FROM" && item.stage===run?.stage);
  if (run && base && /^python:\d+[\w.-]*-slim(?:-[\w.-]+)?(?:\s+as\s+\w+)?$/i.test(base.args) && !/libpq-dev/.test(context.input.dockerfile?.text ?? "")) {
    const nl=run.raw.includes("\r\n")?"\r\n":"\n";
    signal.edit=replaceInstruction(run,`RUN apt-get update && apt-get install -y --no-install-recommends gcc libpq-dev && rm -rf /var/lib/apt/lists/*${nl}${run.raw.trimStart().trimEnd()}`,"Install the minimal packages required by the PostgreSQL driver build.");
  }
  return signal;
}

function runtimeNetwork(context: RuleContext): Signal | undefined {
  const evidence=context.lines.filter(row=>/listening|running on|started server/i.test(row.text)&&/(?:127\.0\.0\.1|localhost):\d+/i.test(row.text)).slice(0,3);
  if (!evidence.length) return;
  const command=context.docker.find(item=>["CMD","ENTRYPOINT"].includes(item.name) && /\buvicorn\b/.test(item.args) &&
    /(?:"--host"\s*,\s*"127\.0\.0\.1"|--host[ =]127\.0\.0\.1)/.test(item.args));
  return {
    id:"loopback", title:"The application is listening on loopback", confidence:"Supported", evidence,
    explanation:"An application bound to 127.0.0.1 inside a container is reachable only from that container. Use an all-interface bind when the service is meant to accept requests through a published port.",
    verify:"Run the container with the intended port mapping and request its health endpoint from the host.",
    edit:command ? replaceInstruction(command, command.name+" "+command.args.replace(/127\.0\.0\.1/, "0.0.0.0"),"Bind Uvicorn to the container network interface.") : undefined,
  };
}

function runtimeFallback(context: RuleContext): Signal | undefined {
  const evidence=context.lines.filter(row=>/\b(?:ECONNREFUSED|EADDRINUSE|ETIMEDOUT|ENOTFOUND|MODULE_NOT_FOUND|ModuleNotFoundError|OOMKilled)\b|exec format error|bad interpreter|no space left on device|manifest unknown/i.test(row.text)).slice(0,5);
  if (!evidence.length) return;
  const first=evidence[0].text;
  const address=/EADDRINUSE/i.test(first);
  const module=/MODULE_NOT_FOUND|ModuleNotFoundError/i.test(first);
  const architecture=/exec format error|bad interpreter/i.test(first);
  return {
    id:"runtime-signal",
    title:address?"The service tried to bind an occupied port":module?"The runtime could not load a module":architecture?"The entrypoint could not be executed":"The build or service logged an availability error",
    confidence:"Needs confirmation", evidence,
    explanation:address?"A process already owns the reported listener. Check the host port mapping and the application port separately.":
      module?"The runtime must contain the required module. Inspect the dependency manifest and the final stage, especially after a multi-stage copy.":
      architecture?"Check whether the binary matches the image architecture and whether a script uses an available interpreter with Unix line endings.":
      "Check the failing endpoint or resource in the log and verify how the runtime is configured before changing the image.",
    verify:"Reproduce the failure with the same build context and runtime settings. Capture the earliest failing step and its full output.",
  };
}

export const rules = [npmLock, copyPath, entrypointMode, nodeVersion, pythonBuild, runtimeNetwork, runtimeFallback];
