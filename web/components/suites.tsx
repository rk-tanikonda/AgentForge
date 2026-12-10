"use client";

import { useState } from "react";
import { ArrowRight, Download as DownloadIcon } from "lucide-react";
import { api, baseConfig, type Start } from "./client";
import type { ProjectView, Run, Suite } from "./types";
import { Button, Download, Empty, ErrorBox, Field, Heading } from "./ui";

export function Suites({ project,start,changed,open,canWrite }: {project:ProjectView;start:Start;changed:()=>void;open:(id:string)=>void;canWrite:boolean}) {
  const [name,setName]=useState("");
  const [chosen,setChosen]=useState<string[]>([]);
  const [runs,setRuns]=useState<Run[]>([]);
  const [err,setErr]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  async function perform(fn:()=>Promise<void>) {
    setBusy(true);setErr(undefined);
    try {await fn();}catch(e){setErr(e);}finally{setBusy(false);}
  }
  async function launch(suite:Suite) {
    setRuns([]);
    await perform(async()=>{for(const scenario of suite.cases) {
      const value=await start({...baseConfig,scenario},false);
      setRuns(r=>[...r,value]);
    }});
  }
  return <><Heading title="Evaluation suites" detail="Save reusable scenario datasets and run their assertions together."/><ErrorBox error={err}/>
    <div className="split">
      {canWrite&&<form className="panel form-panel" onSubmit={e=>{e.preventDefault();void perform(async()=>{
        await api(`/projects/${project.project.id}/suites`,"POST",{name,cases:project.scenarios.filter(s=>s.id&&chosen.includes(s.id))});setName("");setChosen([]);changed();
      });}}><h2>Create suite</h2><Field label="Suite name"><input value={name} onChange={e=>setName(e.target.value)} required maxLength={100}/></Field>
      <fieldset><legend>Dataset cases</legend><div className="check-grid vertical">{project.scenarios.map(s=><label key={s.id}><input type="checkbox" checked={chosen.includes(s.id??"")} onChange={e=>setChosen(old=>e.target.checked?[...old,s.id!]:old.filter(v=>v!==s.id))}/>{s.name}</label>)}</div></fieldset>
      <div className="form-actions"><Button type="submit" variant="primary" disabled={busy||!chosen.length}>Save suite</Button></div></form>}
      <section className="panel"><header className="panel-head"><div><h2>Saved suites</h2><p>{project.suites.length} reusable datasets</p></div></header>
        {project.suites.length?<ul className="plain-list">{project.suites.map(s=><li key={s.id}><div><strong>{s.name}</strong><small>{s.cases.length} cases</small></div><div className="heading-actions"><Button variant="ghost" aria-label={`Download ${s.name}`} onClick={()=>Download(`${s.id}.json`,s)}><DownloadIcon size={16}/></Button>{canWrite&&<Button disabled={busy} onClick={()=>void launch(s)}>Run suite</Button>}</div></li>)}</ul>:<Empty title="No saved suites" detail="Group one or more scenarios into a dataset to run them together."/>}</section>
    </div>
    {!!runs.length&&<section className="panel gap-top"><header className="panel-head"><h2>Suite executions</h2></header><ul className="plain-list">{runs.map(r=><li key={r.id}>{r.config.scenario?.name}<Button onClick={()=>open(r.id)}>Open trace <ArrowRight size={15}/></Button></li>)}</ul></section>}
  </>;
}
