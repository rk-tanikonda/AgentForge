import { unzipSync } from "fflate";

export type EvidenceFile = { path: string; text: string };
export type RepoEvidence = { files: EvidenceFile[]; paths: string[]; complete: boolean; notes: string[] };

const MAX_ARCHIVE = 12 * 1024 * 1024;
const MAX_FILE = 512 * 1024;
const MAX_TEXT = 3 * 1024 * 1024;
const MAX_ENTRIES = 6000;
const decoder = new TextDecoder();

export const emptyRepo: RepoEvidence = { files: [], paths: [], complete: false, notes: [] };
export const filename = (value: string) => value.split("/").at(-1) ?? value;

export function isDockerfile(path: string) {
  return /^(?:Dockerfile(?:[.-][\w.-]+)?|Containerfile(?:[.-][\w.-]+)?|[\w.-]+\.dockerfile)$/i.test(filename(path));
}

export function isLog(path: string) {
  if (/^requirements(?:[-.]\w+)?\.txt$/i.test(filename(path))) return false;
  return /\.(?:log(?:\.\d+)?|txt|out|err|jsonl|ndjson)$/i.test(path) ||
    /(?:^|\/)(?:logs?|build-output|stderr|stdout|errors?|events?)(?:[.-][\w.-]+)?\.json$/i.test(path);
}

function isEvidence(path: string) {
  return isDockerfile(path) || isLog(path) || /^(?:\.dockerignore|package(?:-lock)?\.json|npm-shrinkwrap\.json|[^/]+\.lock|requirements(?:[-.]\w+)?\.txt|pyproject\.toml|go\.(?:mod|sum)|(?:main|app)\.py|main\.go|[^/]+\.sh)$/i.test(filename(path));
}

function allowedPath(raw: string): string | undefined {
  const path = raw.replaceAll("\\", "/").replace(/^\.\//, "");
  const parts = path.split("/");
  if (!path || path.length > 512 || /[\u0000-\u001f\u007f]/.test(path) || /^[a-z]:/i.test(path) ||
    parts.some(part => !part || part === ".." || part === "." || /^\.(?:git|svn|hg|ssh|env|aws|vercel)(?:\.|$)/i.test(part) ||
      /^(?:node_modules|__macosx|\.next|\.venv|venv|\.npmrc|\.pypirc|credentials(?:\.json)?|secrets?(?:\.[^.]+)?)$/i.test(part)) ||
    /\.(?:pem|key|pfx|p12)$/i.test(path)) return undefined;
  return path;
}

function normalize(bundle: RepoEvidence): RepoEvidence {
  const first = bundle.paths[0]?.split("/")[0];
  if (!bundle.complete || !first || !bundle.paths.every(path => path.startsWith(first + "/"))) return bundle;
  const trim = (path: string) => path.slice(first.length + 1);
  return { ...bundle, paths: bundle.paths.map(trim), files: bundle.files.map(file => ({ ...file, path: trim(file.path) })) };
}

export function readRepoZip(data: Uint8Array): RepoEvidence {
  if (data.length > MAX_ARCHIVE) throw new Error("ZIP files are limited to 12 MB. Remove large dependencies or choose a smaller folder.");
  const paths: string[] = [];
  let entries = 0;
  let bytes = 0;
  const notes: string[] = [];
  const raw = unzipSync(data, { filter(entry) {
    if (++entries > MAX_ENTRIES) throw new Error("This ZIP contains more than 6,000 entries. Remove vendored dependencies or choose a smaller folder.");
    const name = allowedPath(entry.name);
    if (!name) return false;
    paths.push(name);
    if (!isEvidence(name)) return false;
    if (entry.originalSize > MAX_FILE || bytes + entry.originalSize > MAX_TEXT) {
      notes.push(`Skipped large evidence file ${name}. Add a short excerpt separately if needed.`);
      return false;
    }
    bytes += entry.originalSize;
    return true;
  }});
  if (!paths.length) throw new Error("The archive did not contain any supported paths.");
  const files = Object.entries(raw).flatMap(([path, content]) => {
    const clean = allowedPath(path);
    return clean && content.length <= MAX_FILE && !content.includes(0) ? [{ path: clean, text: decoder.decode(content) }] : [];
  });
  return normalize({ paths: [...new Set(paths)], files, complete: true, notes });
}

export async function collectFiles(files: File[]): Promise<RepoEvidence> {
  if (files.length > MAX_ENTRIES) throw new Error("Choose a folder with at most 6,000 files. Exclude dependency folders.");
  const archives = files.filter(file => /\.zip$/i.test(file.name));
  if (archives.length > 1) throw new Error("Choose one repository ZIP for each investigation.");
  const archive = archives[0];
  if (archive && archive.size > MAX_ARCHIVE) throw new Error("ZIP files are limited to 12 MB. Choose a smaller archive.");
  const folder = files.length > 0 && files.every(file => !!file.webkitRelativePath);
  const selection: RepoEvidence = { files: [], paths: [], complete: folder, notes: [] };
  let bytes = 0;
  for (const file of files) {
    if (file === archive) continue;
    const path = allowedPath(file.webkitRelativePath || file.name);
    if (!path) continue;
    selection.paths.push(path);
    if (!isEvidence(path)) continue;
    if (bytes + file.size > MAX_TEXT || file.size > MAX_FILE) {
      selection.notes.push(`Skipped large evidence file ${path}. Paste the relevant excerpt instead.`);
      continue;
    }
    bytes += file.size;
    const text = await file.text();
    if (!text.includes("\u0000")) selection.files.push({ path, text });
  }
  const normalized = normalize(selection);
  return archive ? mergeRepo(readRepoZip(new Uint8Array(await archive.arrayBuffer())), normalized) : normalized;
}

export function mergeRepo(existing: RepoEvidence, addition: RepoEvidence): RepoEvidence {
  const base = addition.complete ? emptyRepo : existing;
  return {
    files: [...new Map([...base.files, ...addition.files].map(file => [file.path, file])).values()],
    paths: [...new Set([...base.paths, ...addition.paths])],
    complete: base.complete || addition.complete,
    notes: [...base.notes, ...addition.notes].slice(0, 12),
  };
}
