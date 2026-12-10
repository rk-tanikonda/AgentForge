import type { EvidenceFile } from "./intake";

export type Challenge = {
  id: string;
  level: "Starter" | "Builder" | "Advanced";
  title: string;
  summary: string;
  question: string;
  choices: [string, string, string];
  answer: number;
  hints: [string, string];
  files: EvidenceFile[];
  expected: string;
};

const server = `console.log("Example service started");\n`;
const manifest = JSON.stringify({ name:"forge-sample",version:"1.0.0",private:true,scripts:{start:"node server.js"} },null,2)+"\n";

export const challenges: Challenge[] = [
  {
    id:"lockfile",level:"Starter",title:"The missing lockfile",summary:"The build stops before the application code reaches the image.",
    question:"What does the failing install step need?",
    choices:["A published container port", "A package lockfile inside the image", "A newer shell"],
    answer:1,
    hints:["Find the first npm error. The EXPOSE instruction has not run yet.","npm ci checks an existing dependency lock before installing."],
    files:[
      {path:"Dockerfile",text:`FROM node:24-bookworm-slim\nWORKDIR /app\nCOPY package.json ./\nRUN npm ci\nCOPY server.js ./\nCMD ["npm","start"]\n`},
      {path:"package.json",text:manifest},{path:"server.js",text:server},
      {path:"build.log",text:`#7 [4/5] RUN npm ci\n#7 npm error code EUSAGE\n#7 npm error The npm ci command can only install with an existing package-lock.json or npm-shrinkwrap.json\nERROR: failed to solve: process "/bin/sh -c npm ci" did not complete successfully: exit code: 1\n`},
    ],
    expected:"RUN npm install --package-lock=false",
  },
  {
    id:"context",level:"Starter",title:"The misplaced source file",summary:"BuildKit reports a missing file even though the repository contains it.",
    question:"Where does Docker look for the local COPY source?",
    choices:["In the base image", "In the directory containing the installed Docker CLI", "In the selected build context"],
    answer:2,
    hints:["The error names the missing path at the start of a COPY.","Check the same filename in the repository. The directory name changed."],
    files:[
      {path:"Dockerfile",text:`FROM node:24-bookworm-slim\nWORKDIR /app\nCOPY api/server.js ./server.js\nCMD ["node","server.js"]\n`},
      {path:"src/server.js",text:server},
      {path:"build.log",text:`#6 ERROR: failed to calculate checksum of ref q2fq: "/api/server.js": not found\nERROR: failed to solve: failed to compute cache key: failed to calculate checksum of ref q2fq: "/api/server.js": not found\n`},
    ],
    expected:"COPY src/server.js ./server.js",
  },
  {
    id:"stages",level:"Builder",title:"The missing build artifact",summary:"The compiler succeeds. The runtime image still cannot pick up the output.",
    question:"Which path does the final image need to copy?",
    choices:["/workspace/dist from the build stage","/app/dist from the build stage","/dist from the host filesystem"],
    answer:0,
    hints:["The failing COPY includes --from=build. It reads the builder’s filesystem.","Join the builder’s WORKDIR with the directory created by its RUN step."],
    files:[
      {path:"Dockerfile",text:`FROM node:24-bookworm-slim AS build\nWORKDIR /workspace\nCOPY server.js ./\nRUN mkdir -p dist && cp server.js dist/server.js\nFROM node:24-bookworm-slim\nWORKDIR /app\nCOPY --from=build /app/dist ./dist\nCMD ["node","dist/server.js"]\n`},
      {path:"server.js",text:server},
      {path:"build.log",text:`#7 [build 4/4] RUN mkdir -p dist && cp server.js dist/server.js\n#7 DONE 0.2s\n#9 ERROR: failed to calculate checksum of ref builder-01: "/app/dist": not found\n`},
    ],
    expected:"COPY --from=build /workspace/dist ./dist",
  },
  {
    id:"entrypoint",level:"Advanced",title:"The script that won’t start",summary:"The image builds, but starting the container fails immediately.",
    question:"Why does the container fail before the script runs?",
    choices:["The shell script needs executable permission", "The Docker cache is full", "The app needs a different version tag"],
    answer:0,
    hints:["This error comes from starting the image, after all build layers succeeded.","The script exists in the image. Inspect its permissions where Docker copies it."],
    files:[
      {path:"Dockerfile",text:`FROM node:24-bookworm-slim\nWORKDIR /app\nCOPY entrypoint.sh /app/entrypoint.sh\nENTRYPOINT ["/app/entrypoint.sh"]\n`},
      {path:"entrypoint.sh",text:`#!/bin/sh\nprintf '%s\\n' 'Example entrypoint started'\n`},
      {path:"runtime.log",text:`Image built and tagged forge-entrypoint:broken\nexec /app/entrypoint.sh: permission denied\n`},
    ],
    expected:"COPY --chmod=755 entrypoint.sh /app/entrypoint.sh",
  },
];
