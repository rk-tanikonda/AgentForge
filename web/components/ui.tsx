import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ComponentProps, ReactNode } from "react";
import { AlertCircle, Box, LoaderCircle } from "lucide-react";
import { providerLabels } from "./client";

const buttonVariants = cva("button", {
  variants: { variant: { primary: "primary", outline: "outline", ghost: "ghost", danger: "danger" } },
  defaultVariants: { variant: "outline" },
});
export function Button({ className, variant, ...props }: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return <button type="button" className={twMerge(clsx(buttonVariants({ variant }), className))} {...props} />;
}
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`badge tone-${tone}`}>{children}</span>;
}
export function Empty({ title, detail }: { title: string; detail: string }) {
  return <div className="empty"><span className="empty-icon"><Box size={19} /></span><strong>{title}</strong><p>{detail}</p></div>;
}
export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="error-box" role="alert"><AlertCircle size={16} />{error instanceof Error ? error.message : String(error)}</div>;
}
export function Loading({ label = "Loading…" }: { label?: string }) {
  return <div className="loading" role="status"><LoaderCircle size={17} className="spin" />{label}</div>;
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
export function Code({ value }: { value: unknown }) {
  return <pre className="code">{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>;
}
export function Heading({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{detail}</p></div>{action}</div>;
}
export function Status({ status }: { status: string }) {
  const tone = status === "succeeded" ? "green" : status === "failed" ? "red" : status === "running" ? "violet" : "neutral";
  return <Badge tone={tone}><i />{status}</Badge>;
}
export function Download(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + "\n"], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  queueMicrotask(() => URL.revokeObjectURL(url));
}


export function ProviderSelect({ providers, value, onChange, label = "Model provider" }: {
  providers: Record<string, boolean>;
  value: string;
  onChange: (provider: string) => void;
  label?: string;
}) {
  return <Field label={label}>
    <select value={value} onChange={event => onChange(event.target.value)}>
      {Object.entries(providers).map(([provider, enabled]) =>
        <option key={provider} value={provider} disabled={!enabled}>
          {providerLabels[provider] ?? provider}{enabled ? "" : " · not configured"}
        </option>
      )}
    </select>
  </Field>;
}

export const eventTone=(kind:string)=>kind==="policy_denied"||kind.endsWith("error")?"red":kind==="fault"||kind==="retry"?"amber":kind==="fallback"||kind==="evaluation"?"green":"violet";
