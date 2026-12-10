import type { Run, RunConfig, Scenario } from "./types";

export async function api<T>(path: string, method = "GET", payload?: unknown, key?: string): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    headers: { ...(payload !== undefined ? { "Content-Type": "application/json" } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data as T;
}

export const terminal = (status: string) => ["succeeded", "failed", "cancelled"].includes(status);
export const label = (name: string) => name.replaceAll("_", " ");
export function time(ms: number) { return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`; }
export function date(value: string) { return new Date(value).toLocaleString(undefined, { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" }); }
export function cut(value: string) { return value.slice(0, 8); }
export const baseConfig: RunConfig = {provider:"simulator",model:"incident-simulator",retries:1,timeoutSeconds:25,maxIterations:12,maxTokens:32000};
export const blankScenario: Scenario = {name:"",description:"",task:"",seed:42,playbook:"",faults:[],assertions:[]};
export const providerLabels: Record<string,string> = {simulator:"Deterministic simulator",openai:"OpenAI-compatible",anthropic:"Anthropic",ollama:"Ollama"};

export type Start = (config: RunConfig, open?: boolean) => Promise<Run>;
export const commaList = (value: string) => value.split(",").map(item => item.trim()).filter(Boolean);
