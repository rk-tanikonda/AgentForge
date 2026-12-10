"use client";

import { useState } from "react";
import { ArrowRight, Download as DownloadIcon, Plus, Trash2, Upload, Zap } from "lucide-react";
import { api, baseConfig, blankScenario, label, type Start } from "./client";
import type { Fault, ProjectView, Scenario } from "./types";
import { Badge, Button, Download, ErrorBox, Field, Heading } from "./ui";

export function Scenarios({ project, start, changed, canWrite }: { project:ProjectView; start:Start; changed:()=>void; canWrite:boolean }) {
  const [draft,setDraft]=useState<Scenario>();
  const [err,setErr]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  const update=(values:Partial<Scenario>)=>setDraft(v=>v?{...v,...values}:v);
  const editFault=(index:number,value:Partial<Fault>)=>update({faults:draft?.faults.map((f,i)=>i===index?{...f,...value}:f)});
  async function execute(fn:()=>Promise<void>) {setBusy(true);setErr(undefined);try{await fn();}catch(e){setErr(e);}finally{setBusy(false);}}
  function importCase(file?:File) {
    if(!file)return;
    void execute(async()=>{
      const value=JSON.parse(await file.text()) as Scenario;
      if(!value || typeof value.name!=="string" || !Array.isArray(value.faults) || !Array.isArray(value.assertions))throw new Error("Expected a scenario JSON with name, faults, and assertions.");
      setDraft({...blankScenario,...value,id:undefined});
    });
  }
  return <><Heading title="Chaos scenarios" detail="Create reproducible faults at the gateway and evaluate how your agent recovers." action={canWrite&&<div className="heading-actions"><label className="button outline file-button"><Upload size={15}/> Import JSON<input aria-label="Import scenario JSON" type="file" accept=".json,application/json" onChange={e=>{importCase(e.currentTarget.files?.[0]);e.currentTarget.value="";}}/></label><Button variant="primary" onClick={()=>{setDraft({...blankScenario});setErr(undefined);}}><Plus size={16}/> New scenario</Button></div>}/>
    <ErrorBox error={err}/>
    {draft&&<form className="panel form-panel" onSubmit={e=>{e.preventDefault();void execute(async()=>{await api(`/projects/${project.project.id}/scenarios`,"POST",draft);setDraft(undefined);changed();});}}>
      <div className="form-title"><span className="stat-icon lavender"><Zap size={17}/></span><h2>Scenario editor</h2></div>
      <div className="form-grid"><Field label="Scenario name"><input value={draft.name} onChange={e=>update({name:e.target.value})} required maxLength={100}/></Field><Field label="Seed"><input type="number" value={draft.seed} onChange={e=>update({seed:Number(e.target.value)})} required/></Field></div>
      <Field label="Description"><input value={draft.description} onChange={e=>update({description:e.target.value})}/></Field>
      <Field label="Task"><textarea rows={3} value={draft.task} onChange={e=>update({task:e.target.value})} required/></Field>
      <fieldset><legend>Fault rules</legend>{draft.faults.map((f,i)=><div className="rule" key={i}>
        <Field label="Tool or model"><input value={f.target} onChange={e=>editFault(i,{target:e.target.value})} required placeholder="query_metrics"/></Field>
        <Field label="Failure"><select value={f.kind} onChange={e=>editFault(i,{kind:e.target.value})}>{project.faultKinds.map(k=><option value={k} key={k}>{label(k)}</option>)}</select></Field>
        <Field label="Phase"><select value={f.phase} onChange={e=>editFault(i,{phase:e.target.value})}><option>before</option><option>after</option></select></Field>
        <Field label="Probability"><input type="number" min="0" max="1" step="0.01" value={f.probability} onChange={e=>editFault(i,{probability:Number(e.target.value)})}/></Field>
        <Field label="Limit"><input type="number" min="1" max="20" value={f.limit} onChange={e=>editFault(i,{limit:Number(e.target.value)})}/></Field>
        <Field label="Delay (ms)"><input type="number" min="0" max="15000" value={f.delayMs??0} onChange={e=>editFault(i,{delayMs:Number(e.target.value)})}/></Field>
        <Button variant="ghost" aria-label={`Remove fault ${i+1}`} onClick={()=>update({faults:draft.faults.filter((_,n)=>n!==i)})}><Trash2 size={15}/></Button>
      </div>)}
      <Button onClick={()=>update({faults:[...draft.faults,{target:"query_metrics",kind:"timeout",phase:"before",probability:1,limit:1}]})}><Plus size={15}/> Add fault</Button></fieldset>
      <fieldset><legend>Assertions</legend>{draft.assertions.map((a,i)=><div className="assertion-rule" key={i}>
        <Field label="Check"><select value={a.kind} onChange={e=>update({assertions:draft.assertions.map((a,n)=>n===i?{...a,kind:e.target.value}:a)})}>{project.checkKinds.map(k=><option value={k} key={k}>{label(k)}</option>)}</select></Field>
        <Field label="Expected value or rubric"><input value={a.value} onChange={e=>update({assertions:draft.assertions.map((a,n)=>n===i?{...a,value:e.target.value}:a)})}/></Field>
        <Button variant="ghost" aria-label={`Remove assertion ${i+1}`} onClick={()=>update({assertions:draft.assertions.filter((_,n)=>n!==i)})}><Trash2 size={15}/></Button></div>)}
      <Button onClick={()=>update({assertions:[...draft.assertions,{kind:"outcome",value:"succeeded"}]})}><Plus size={15}/> Add assertion</Button></fieldset>
      <div className="form-actions"><Button onClick={()=>setDraft(undefined)}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>Save scenario</Button></div>
    </form>}
    <div className="scenario-grid">{project.scenarios.map(s=><section className="panel scenario-card" key={s.id}><div className="scenario-top"><span className="stat-icon lavender"><Zap size={17}/></span><Badge>{s.playbook?"Fixture playbook":"Custom"}</Badge></div>
      <h2>{s.name}</h2><p>{s.description||s.task}</p><div className="chip-row">{s.faults.slice(0,3).map((f,i)=><Badge key={i} tone="amber">{label(f.kind)}</Badge>)}</div>
      <div className="card-actions"><Button variant="ghost" aria-label={`Export ${s.name}`} onClick={()=>Download(`${s.id??"scenario"}.json`,s)}><DownloadIcon size={16}/></Button>
      {canWrite&&<><Button variant="ghost" onClick={()=>setDraft({...s,id:undefined,name:`${s.name.slice(0,90)} copy`})}>Duplicate</Button><Button disabled={busy} onClick={()=>void execute(async()=>{await start({...baseConfig,scenarioId:s.id},true);})}>Run <ArrowRight size={15}/></Button></>}</div></section>)}</div>
  </>;
}
