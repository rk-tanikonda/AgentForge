"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, GitCompareArrows } from "lucide-react";
import { api, baseConfig, label, providerLabels, terminal, time, type Start } from "./client";
import type { ProjectView, Run, RunConfig } from "./types";
import { Badge, Button, Empty, ErrorBox, Field, Heading, Loading, ProviderSelect, Status, eventTone } from "./ui";

export function Compare({ project,start,open,canWrite }: {project:ProjectView;start:Start;open:(id:string)=>void;canWrite:boolean}) {
  const [scenario,setScenario]=useState(project.scenarios[0]?.id??"");
  const [configs,setConfigs]=useState<RunConfig[]>([{...baseConfig},{...baseConfig,model:"incident-simulator-secondary"}]);
  const [ids,setIds]=useState<string[]>([]);
  const [error,setError]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  const query=useQuery({queryKey:["comparison",project.project.id,...ids],enabled:ids.length>0,
    queryFn:()=>Promise.all(ids.map(id=>api<Run>(`/projects/${project.project.id}/runs/${id}`))),
    refetchInterval:q=>q.state.data?.every(r=>terminal(r.status))?false:1000});
  const update=(index:number,value:Partial<RunConfig>)=>setConfigs(items=>items.map((c,i)=>i===index?{...c,...value}:c));
  const runs=query.data??[];
  return <><Heading title="Model comparison" detail="Run the same task and seeded faults across two model configurations."/>
    <ErrorBox error={error??query.error}/>
    {canWrite?<form className="panel form-panel" onSubmit={async e=>{
      e.preventDefault();setBusy(true);setError(undefined);setIds([]);
      try{for(const c of configs){const run=await start({...c,scenarioId:scenario},false);setIds(v=>[...v,run.id]);}}catch(e){setError(e);}finally{setBusy(false);}
    }}><Field label="Shared scenario"><select value={scenario} onChange={e=>setScenario(e.target.value)}>{project.scenarios.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></Field>
      <div className="form-grid">{configs.map((c,i)=><fieldset key={i} className="compare-config"><legend>Model {i+1}</legend>
        <ProviderSelect label={`Provider ${i+1}`} providers={project.providers} value={c.provider} onChange={provider=>update(i,{provider,model:provider==="simulator"?"incident-simulator":""})}/>
        <Field label={`Model ${i+1} name`}><input value={c.model} onChange={e=>update(i,{model:e.target.value})} required/></Field></fieldset>)}</div>
      <div className="form-actions"><Button type="submit" variant="primary" disabled={busy}><GitCompareArrows size={16}/> {busy?"Starting…":"Run comparison"}</Button></div>
    </form>:<section className="panel"><Empty title="Editor role required" detail="Workspace editors can start model comparisons."/></section>}
    {query.isLoading&&<Loading label="Loading comparison…"/>}
    {!!runs.length&&<div className="form-grid gap-top">{runs.map(r=>{
      const events=r.events??[], checks=r.checks??[], passed=checks.filter(c=>c.passed).length;
      return <section className="panel comparison-card" key={r.id}><header className="panel-head"><div><h2>{r.config.model}</h2><p>{r.modelVersion??providerLabels[r.config.provider]}</p></div><Status status={r.status}/></header>
      <ul className="plain-list">{[
        ["Evaluations",checks.length?`${passed}/${checks.length} passed`:"—"],
        ["Latency",r.durationMs?time(r.durationMs):"—"],
        ["Tool requests",events.filter(e=>e.kind==="tool_request").length],
        ["Tool selection checks",checks.filter(c=>c.kind==="required_tool"&&c.passed).length+`/${checks.filter(c=>c.kind==="required_tool").length}`],
        ["Recovered from fault",checks.some(c=>c.kind==="recovered"&&c.passed)?"Yes":"—"],
        ["Provider tokens",r.inputTokens+r.outputTokens||"—"],
        ["Estimated cost",r.costUsd==null?"—":`$${r.costUsd.toFixed(5)}`],
        ["Policy denials",events.filter(e=>e.kind==="policy_denied").length],
      ].map(([k,v])=><li key={k}><span>{k}</span><strong>{v}</strong></li>)}</ul>
      <div className="inspector-body">{checks.length>0&&<div className="progress" aria-label={`${passed} of ${checks.length} passed`}><i style={{width:`${passed/checks.length*100}%`}}/></div>}<details className="details compare-trace"><summary>Tool and recovery trace</summary>
        {events.filter(e=>["tool_response","fault","retry","fallback","policy_denied","outcome"].includes(e.kind)).map(e=><div key={e.seq}><Badge tone={eventTone(e.kind)}>{label(e.kind)}</Badge><span>{e.tool??e.label}</span></div>)}
        </details><Button onClick={()=>open(r.id)}>Inspect trace <ArrowRight size={15}/></Button></div>
      </section>;
    })}</div>}
  </>;
}
