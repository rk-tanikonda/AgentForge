import type { Edit, Instruction } from "./dockerfile";
import type { EvidenceFile, RepoEvidence } from "./intake";
import type { LogLine } from "./logs";

export type Signal = {
  id: string;
  title: string;
  confidence: "Supported" | "Needs confirmation";
  explanation: string;
  verify: string;
  evidence: LogLine[];
  edit?: Edit;
};

export type Input = { dockerfile?: EvidenceFile; logs: EvidenceFile[]; repo: RepoEvidence; context: string };
export type RuleContext = {
  input: Input;
  lines: LogLine[];
  docker: Instruction[];
  hasPath: (path: string) => boolean;
  lookup: (path: string) => string | undefined;
  paths: string[];
};
export type Report = {
  original?: EvidenceFile;
  proposal?: string;
  generated: boolean;
  edits: Edit[];
  signals: Signal[];
  counts: { lines: number; errors: number; warnings: number };
  highlights: LogLine[];
  notes: string[];
  verification: string;
};
