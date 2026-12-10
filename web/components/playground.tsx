"use client";

import { useState, type FormEvent } from "react";
import { ChevronDown, FlaskConical, Play } from "lucide-react";
import { baseConfig, commaList, providerLabels, type Start } from "./client";
import type { ProjectView, RunConfig } from "./types";
import { Button, ErrorBox, Field, Heading, ProviderSelect } from "./ui";

export function Playground({ project, start }: { project: ProjectView; start: Start }) {
  const [config,setConfig]=useState<RunConfig>({...baseConfig,scenarioId:project.scenarios[0]?.id,serverIds:project.servers.filter(s=>s.transport==="sandbox").map(s=>s.id)});
  const [error,setError]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  const scenario=project.scenarios.find(s=>s.id===config.scenarioId);
  const change=(value:Partial<RunConfig>)=>setConfig(c=>({...c,...value}));
  async function submit(e:FormEvent) {
    e.preventDefault();setBusy(true);setError(undefined);
    try {await start(config,true);}catch(e){setError(e);}finally{setBusy(false);}
  }
  return <><Heading title="Agent playground" detail="Configure a model, choose the available tools, and run a recorded task."/>
    <form className="panel form-panel" onSubmit={submit}>
      <div className="form-title"><span className="stat-icon lavender"><FlaskConical size={18}/></span><div><h2>Execution configuration</h2><p>All runs enforce the gateway’s read-only tool policy.</p></div></div>
      <div className="form-grid"><Field label="Scenario"><select value={config.scenarioId??""} onChange={e=>change({scenarioId:e.target.value,task:""})}><option value="">Custom task</option>{project.scenarios.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <ProviderSelect providers={project.providers} value={config.provider} onChange={provider=>change({provider,model:provider==="simulator"?"incident-simulator":""})}/></div>
      <Field label="Task"><textarea rows={4} value={config.task??""} aria-describedby="sim-note" placeholder={scenario?.task??"Describe the task and expected result."} onChange={e=>change({task:e.target.value})} required={!scenario?.task}/></Field>
      {config.provider==="simulator"&&<p className="muted" id="sim-note">The simulator follows the checkout fixture playbook. Choose a live model to interpret custom tasks.</p>}
      <div className="form-grid"><Field label="Model name"><input value={config.model} onChange={e=>change({model:e.target.value})} required/></Field><Field label="System prompt"><input placeholder="Optional instructions" value={config.system??""} onChange={e=>change({system:e.target.value})}/></Field></div>
      <fieldset><legend>MCP servers</legend><div className="check-grid">{project.servers.map(s=><label key={s.id}><input type="checkbox" checked={config.serverIds?.includes(s.id)} onChange={e=>change({serverIds:e.target.checked?[...(config.serverIds??[]),s.id]:(config.serverIds??[]).filter(v=>v!==s.id)})}/>{s.name}</label>)}</div></fieldset>
      <details className="details"><summary><ChevronDown size={15}/> Budgets, policy, and fallback</summary><div className="details-content">
        <div className="form-grid four">{[
          ["Deadline (seconds)","timeoutSeconds",1,120],["Max model turns","maxIterations",1,24],["Token budget","maxTokens",1,250000],["Tool retries","retries",0,3],
        ].map(([title,key,min,max])=><Field key={String(key)} label={String(title)}><input type="number" min={min} max={max} value={config[key as "retries"]??0} onChange={e=>change({[key]:Number(e.target.value)})}/></Field>)}</div>
        <div className="form-grid">
          <Field label="Tool allowlist (comma-separated)"><input placeholder="Any trusted read tool" onChange={e=>change({allowedTools:commaList(e.target.value)})}/></Field>
          <Field label="Tool denylist (comma-separated)"><input placeholder="close_incident" onChange={e=>change({deniedTools:commaList(e.target.value)})}/></Field>
          <Field label="Fallback provider"><select value={config.fallbackProvider??""} onChange={e=>change({fallbackProvider:e.target.value,fallbackModel:e.target.value==="simulator"?"incident-simulator-secondary":""})}><option value="">No fallback</option>{Object.entries(project.providers).filter(([,v])=>v).map(([p])=><option value={p} key={p}>{providerLabels[p]}</option>)}</select></Field>
          <Field label="Fallback model"><input value={config.fallbackModel??""} onChange={e=>change({fallbackModel:e.target.value})} disabled={!config.fallbackProvider} required={!!config.fallbackProvider}/></Field>
          <Field label="USD per million input tokens"><input type="number" min="0" step="any" onChange={e=>change({estimatedUsdPerMillionInput:Number(e.target.value)})} placeholder="Optional"/></Field>
          <Field label="USD per million output tokens"><input type="number" min="0" step="any" onChange={e=>change({estimatedUsdPerMillionOutput:Number(e.target.value)})} placeholder="Optional"/></Field>
        </div>
      </div></details>
      <ErrorBox error={error}/><div className="form-actions"><Button type="submit" variant="primary" disabled={busy}><Play size={15}/>{busy?"Starting…":"Start execution"}</Button></div>
    </form></>;
}
