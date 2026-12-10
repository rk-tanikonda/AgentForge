export type Instruction = { name: string; args: string; at: number; end: number; raw: string; stage: number };
export type Edit = { at: number; end: number; replacement: string; summary: string };

export function instructions(source: string): Instruction[] {
  const result: Instruction[] = [];
  const rows = source.split(/(?<=\n)/);
  let offset = 0;
  let stage = -1;
  const heredocs: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const at = offset;
    offset += row.length;
    if (heredocs.length) {
      if (row.trim() === heredocs[0]) heredocs.shift();
      continue;
    }
    const match = /^\s*([A-Za-z]+)[ \t]+(.+?)\r?\n?$/.exec(row);
    if (!match) continue;
    const name = match[1].toUpperCase();
    if (name === "FROM") stage++;
    let raw = row;
    while (/\\[ \t]*\r?\n$/.test(raw) && i + 1 < rows.length) {
      const continuation = rows[++i];
      raw += continuation;
      offset += continuation.length;
    }
    const args = raw.replace(/^\s*[A-Za-z]+[ \t]+/, "").replace(/\\[ \t]*\r?\n/g, " ").trim();
    for (const match of args.matchAll(/(?:^|\s)<<-?(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g)) heredocs.push(match[2]);
    result.push({ name, args, at, end: offset, raw, stage });
  }
  return result;
}

export function nodeImage(instruction: Instruction) {
  return /^node:(\d+)(?:\.\d+){0,2}((?:-[\w.-]+)?)(?:\s+(?:AS)\s+[\w.-]+)?$/i.exec(instruction.args);
}

export function replaceInstruction(instruction: Instruction, replacement: string, summary: string): Edit {
  const ending = /\r?\n$/.exec(instruction.raw)?.[0] ?? "";
  const indentation = /^[ \t]*/.exec(instruction.raw)?.[0] ?? "";
  return { at: instruction.at, end: instruction.end, replacement: indentation + replacement + ending, summary };
}

export function applyEdits(original: string, candidates: Edit[]) {
  const edits: Edit[] = [];
  for (const candidate of candidates) {
    if (!edits.some(edit => candidate.at < edit.end && candidate.end > edit.at)) edits.push(candidate);
  }
  edits.sort((a, b) => a.at - b.at);
  let cursor = 0;
  let fixed = "";
  for (const edit of edits) {
    fixed += original.slice(cursor, edit.at) + edit.replacement;
    cursor = edit.end;
  }
  return { fixed: edits.length ? fixed + original.slice(cursor) : "", edits };
}

export function simpleCopy(parsed: Instruction) {
  const match = /^(--from=([\w.-]+)\s+)?([\w./-]+)\s+([\w./-]+)$/.exec(parsed.args);
  return match ? { stage: match[2], from: match[3], to: match[4] } : undefined;
}
