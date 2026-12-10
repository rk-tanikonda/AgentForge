"use client";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Background, Controls, Handle, Position, ReactFlow, type Node, type NodeProps } from "@xyflow/react";
import { Activity, ArrowLeft, Bot, Cable, Check, Clock3, Download as DownloadIcon, List, Network, Play, RotateCcw, Search, Shield, Square, Zap } from "lucide-react";
import { api, cut, date, label, providerLabels, terminal, time } from "./client";
import type { Run, RunConfig, TraceEvent } from "./types";
import type { Start } from "./client";
import { Badge, Button, Code, Download, Empty, ErrorBox, Field, Heading, Loading, Status, eventTone } from "./ui";

const glyph=(kind:string)=>{
  if(kind==="fault"||kind.endsWith("error"))return Zap;
  if(kind.startsWith("policy"))return Shield;
  if(kind.startsWith("model"))return Bot;
  if(kind.startsWith("tool_"))return Cable;
  if(kind==="retry"||kind==="fallback")return RotateCcw;
  if(kind==="evaluation"||kind==="outcome")return Check;
  return Activity;
};
type FlowNode=Node<{event:TraceEvent},"trace">;
function TraceNode({data,selected}:NodeProps<FlowNode>){
  const {event}=data, Icon=glyph(event.kind);
  return <div className={`flow-node ${selected?"selected":""}`}><Handle type="target" position={Position.Left}/><span className={`event-icon tone-${eventTone(event.kind)}`}><Icon size={15}/></span><div><strong>{event.label}</strong><small>{event.tool??label(event.kind)}</small></div><Handle type="source" position={Position.Right}/></div>;
}
const nodeTypes={trace:TraceNode};

export function Explorer({ project,id,start,go,canWrite,changed }:{project:string;id:string;start:Start;go:(page:string)=>void;canWrite:boolean;changed:()=>void}) {
  const path=`/projects/${project}/runs/${id}`, key=["run",id];
  const client=useQueryClient();
  const query=useQuery({queryKey:key,queryFn:()=>api<Run>(path),refetchInterval:q=>q.state.data&&!terminal(q.state.data.status)?1800:false});
  const run=query.data;
  const [tab,setTab]=useState("timeline");
  const [filter,setFilter]=useState("all");
  const [search,setSearch]=useState("");
  const [event,setEvent]=useState<number>();
  const [err,setErr]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  const [rerun,setRerun]=useState(false);
  const [copy,setCopy]=useState<Partial<RunConfig>>({});
  const status=run?.status;
  useEffect(()=>{
    if(!status||terminal(status))return;
    const source=new EventSource(`/api${path}/events`);
    source.addEventListener("run",e=>{
      const value=JSON.parse(e.data) as Run;
      client.setQueryData(["run",id],value);
      if(terminal(value.status)){source.close();void client.invalidateQueries({queryKey:["runs",project]});void client.invalidateQueries({queryKey:["usage",project]});void client.invalidateQueries({queryKey:["project",project]});}
    });
    source.onerror=()=>source.close();
    return ()=>source.close();
  },[client,id,path,project,status]);

  async function perform(fn:()=>Promise<void>){setBusy(true);setErr(undefined);try{await fn();}catch(e){setErr(e);}finally{setBusy(false);}}
  if(query.error)return <ErrorBox error={query.error}/>;
  if(!run)return <Loading label="Loading execution…"/>;
  const events=run.events??[];
  const visible=events.filter(e=>(filter==="all"?e.kind!=="catalog"&&e.kind!=="snapshot":filter==="raw"||e.kind===filter)&&
    (!search||`${e.label} ${e.tool??""} ${JSON.stringify(e.data??"")}`.toLowerCase().includes(search.toLowerCase())));
  const selected=events.find(e=>e.seq===event);
  const checks=run.checks??[], passed=checks.filter(c=>c.passed).length;
  const details=selected??visible.at(-1);
  const nodes:FlowNode[]=visible.map((e,i)=>({id:String(e.seq),type:"trace",position:{x:i*246,y:i%2?32:0},data:{event:e},selected:e.seq===details?.seq,draggable:false}));
  const edges=visible.slice(1).map((e,i)=>({id:`edge-${e.seq}`,source:String(visible[i].seq),target:String(e.seq),style:{stroke:"#9d8bdf",strokeWidth:2}}));
  return <>
    <div className="back-link"><Button variant="ghost" onClick={()=>go("runs")}><ArrowLeft size={16}/> Executions</Button><span className="muted mono">{cut(run.id)}</span></div>
    <Heading title={run.config.scenario?.name??"Custom execution"} detail={run.config.replayOf?`Recorded MCP replay · source ${cut(run.config.replayOf)}`:`${providerLabels[run.config.provider]??run.config.provider} · ${run.config.model}`}
      action={<div className="heading-actions"><Status status={run.status}/><Button variant="ghost" aria-label="Download execution report" onClick={()=>Download(`run-${cut(run.id)}.json`,run)}><DownloadIcon size={17}/></Button>
      {canWrite&&(terminal(run.status)?<><Button disabled={busy} onClick={()=>void perform(async()=>{await start({...run.config,replayOf:run.id,scenarioId:undefined},true);})}><RotateCcw size={15}/> Replay</Button><Button onClick={()=>{setRerun(!rerun);setCopy({provider:run.config.provider,model:run.config.model,task:run.config.task,system:run.config.system});}}><Play size={14}/> Re-run live</Button></>:
      <Button variant="danger" disabled={busy} onClick={()=>void perform(async()=>{await api(`${path}/cancel`,"POST");await query.refetch();changed();})}><Square size={14}/> Cancel execution</Button>)}</div>}/>
    <ErrorBox error={err}/>
    {rerun&&<form className="panel form-panel" onSubmit={e=>{e.preventDefault();void perform(async()=>{await start({...run.config,...copy,replayOf:undefined,scenarioId:undefined},true);});}}><h2>New live execution</h2>
      <div className="form-grid"><Field label="Provider"><select value={copy.provider} onChange={e=>setCopy(v=>({...v,provider:e.target.value}))}>{Object.entries(providerLabels).map(([p,name])=><option key={p} value={p}>{name}</option>)}</select></Field>
      <Field label="Model"><input value={copy.model??""} onChange={e=>setCopy(v=>({...v,model:e.target.value}))} required/></Field></div>
      <Field label="Task"><textarea value={copy.task??""} onChange={e=>setCopy(v=>({...v,task:e.target.value}))} rows={4}/></Field>
      <Field label="System prompt"><textarea value={copy.system??""} onChange={e=>setCopy(v=>({...v,system:e.target.value}))} rows={2}/></Field>
      <div className="form-actions"><Button type="submit" variant="primary" disabled={busy}>Start live run</Button></div>
    </form>}
    <div className="trace-summary panel"><div><Clock3 size={17}/><span>Duration</span><strong>{run.durationMs?time(run.durationMs):"—"}</strong></div>
      <div><Cable size={17}/><span>MCP requests</span><strong>{events.filter(e=>e.kind==="tool_request").length}</strong></div>
      <div><Zap size={17}/><span>Injected faults</span><strong>{events.filter(e=>e.kind==="fault").length}</strong></div>
      <div><Check size={17}/><span>Evaluation</span><strong>{checks.length?`${passed}/${checks.length} passed`:"—"}</strong></div></div>
    <div className="trace-tabs" role="tablist" aria-label="Execution views">{[
      ["timeline","Timeline",List],["graph","Execution graph",Network],["results","Results",Check],
    ].map(([value,name,Icon])=>{const Glyph=Icon as typeof List;return <button type="button" role="tab" aria-selected={tab===value} key={String(value)} onClick={()=>setTab(String(value))}><Glyph size={16}/>{String(name)}</button>;})}</div>
    {tab==="results"?<div className="split trace-split"><section className="panel"><header className="panel-head"><h2>Evaluation results</h2><Badge tone={passed===checks.length?"green":"amber"}>{passed}/{checks.length} passed</Badge></header>
      {checks.length?<ul className="plain-list eval-list">{checks.map((c,i)=><li key={i}><div><strong>{label(c.kind)} {c.value&&<code>{c.value}</code>}</strong><small>{c.kind==="rubric"?"Model judgement · ":"Deterministic · "}{c.detail}</small></div><Badge tone={c.passed?"green":"red"}>{c.passed?"Passed":"Failed"}</Badge></li>)}</ul>:<Empty title="No evaluations recorded" detail="Add assertions to the scenario to grade the run."/>}</section>
      <section className="panel"><header className="panel-head"><h2>Task outcome</h2></header><div className="inspector-body">{run.output?<div className="report-text">{run.output}</div>:<p className="muted">{run.error??"The final answer will appear when the run finishes."}</p>}</div></section></div>:
      <div className="split trace-split">
        <section className="panel trace-panel"><header className="panel-head"><div><h2>{tab==="graph"?"Execution graph":"Event timeline"}</h2><p>{visible.length} observable events</p></div><div className="heading-actions trace-filter">
          <label className="search-box"><Search size={15}/><input aria-label="Search trace" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search events"/></label>
          <select aria-label="Filter event type" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Key events</option><option value="raw">All events</option>{[...new Set(events.map(e=>e.kind))].map(k=><option key={k} value={k}>{label(k)}</option>)}</select>
        </div></header>
        {!visible.length?<Empty title={terminal(run.status)?"No matching events":"Waiting for execution events"} detail="Events appear as the worker processes the run."/>:tab==="graph"?
          <div className="flow-wrap"><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodeClick={(_,node)=>setEvent(Number(node.id))} fitView minZoom={0.08} maxZoom={1.5} nodesConnectable={false} elementsSelectable onNodeDoubleClick={(_,node)=>setEvent(Number(node.id))}><Background gap={18}/><Controls showInteractive={false}/></ReactFlow></div>:
          <div className="timeline">{visible.map(e=>{const Icon=glyph(e.kind);return <button type="button" className={details?.seq===e.seq?"selected":""} key={e.seq} onClick={()=>setEvent(e.seq)}><span className={`event-icon tone-${eventTone(e.kind)}`}><Icon size={15}/></span><span><strong>{e.label}</strong><small>{e.tool??label(e.kind)}</small></span><small className="mono">{e.latencyMs?time(e.latencyMs):`#${e.seq}`}</small></button>;})}</div>}
        </section>
        <section className="panel inspector"><header className="panel-head"><div><h2>Event details</h2><p>{details?date(details.at):"Choose an event to inspect"}</p></div>{details&&<Badge tone={eventTone(details.kind)}>{label(details.kind)}</Badge>}</header>
        {details?<div className="inspector-body"><h3>{details.label}</h3>{details.tool&&<p className="muted mono">{details.tool}</p>}{details.data!==undefined?<Code value={details.data}/>:<p className="muted">No payload recorded for this event.</p>}
          {run.output&&<><h3>Final output</h3><div className="report-text">{run.output}</div></>}{run.error&&<ErrorBox error={run.error}/>}</div>:
          <Empty title="Select an event" detail="Inspect sanitized payloads, policy decisions, and latency."/>}</section>
      </div>}
  </>;
}
