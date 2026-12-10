import type { EvidenceFile } from "./intake";

export type LogLine = { source: string; number: number; text: string; severity: "error" | "warning" | "info" };

export function redact(text: string) {
  return text
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\b(?:gh[pousr]_[\w]{15,}|sk-(?:proj-)?[\w-]{12,}|xox[baprs]-[\w-]{12,}|AKIA[A-Z0-9]{16})\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[\w.+/=~-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(password|passwd|api[_-]?key|access[_-]?token|secret)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,}]+)/gi, "$1=[REDACTED]");
}

export function readLogs(logs: EvidenceFile[]): LogLine[] {
  return logs.flatMap(file => file.text.split(/\r?\n/).flatMap((row, index): LogLine[] => {
    if (!row.trim()) return [];
    let severity: LogLine["severity"] = /\b(error|failed|fatal|exception|panic|permission denied)\b/i.test(row) ? "error" :
      /\bwarn(?:ing)?\b/i.test(row) ? "warning" : "info";
    let message = row;
    if (row.trimStart().startsWith("{")) {
      try {
        const object = JSON.parse(row);
        const level = String(object.level ?? object.severity ?? "").toLowerCase();
        if (["error","fatal","critical","50","60"].includes(level)) severity = "error";
        if (["warn","warning","40"].includes(level)) severity = "warning";
        if (typeof object.message === "string" || typeof object.msg === "string") {
          message = [object.time ?? object.timestamp, level, object.message ?? object.msg, object.code].filter(value=>typeof value==="string"||typeof value==="number").join(" ");
        }
      } catch { /* The raw text is still useful evidence. */ }
    }
    return [{ source: file.path, number: index + 1, text: redact(message).slice(0, 1400), severity }];
  })).slice(0, 12000);
}
