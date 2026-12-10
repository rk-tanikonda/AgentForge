import { Activity, ArrowDownRight, ArrowRight, ArrowUpRight, CheckCircle2, Clock3, Database, GitBranch, Layers3, Play, Radio, Shield, Zap } from "lucide-react";
import type { Run, Server, Stats, Workspace } from "./types";
import { Badge, Button, Empty, Heading, Status } from "./ui";
import { cut, date, time } from "./client";

export function Mark({ size = 34 }: { size?: number }) {
  return <span className="brand-mark" style={{width:size,height:size}}><Layers3 size={size*.56} strokeWidth={2.35} /></span>;
}

export function IncidentArt() {
  return <div className="incident-art" aria-hidden="true">
    <div className="art-grid" />
    <div className="art-beam one" /><div className="art-beam two" /><div className="art-beam three" />
    <div className="art-node art-commit"><span><GitBranch size={15}/></span><div><strong>Deployment</strong><small>checkout / 4f38ac1</small></div></div>
    <div className="art-node art-fault"><span><Zap size={15}/></span><div><strong>Monitoring</strong><small>503 unavailable</small></div><i/></div>
    <div className="art-node art-recovery"><span><Database size={15}/></span><div><strong>Read replica</strong><small>Fallback available</small></div><i/></div>
  </div>;
}
export function RunTable({ runs, open }: { runs: Run[]; open: (id: string) => void }) {
  if (!runs.length) return <Empty title="No executions yet" detail="Run a scenario to record a trace, tool responses, and evaluation results." />;
  return <div className="table-scroll"><table><thead><tr><th>Execution</th><th>Status</th><th>Model</th><th>Duration</th><th>Started</th><th><span className="sr-only">Open</span></th></tr></thead>
    <tbody>{runs.map(r=><tr key={r.id}><td><strong>{r.config.scenario?.name || "Custom task"}</strong><small className="mono run-short">{cut(r.id)}{r.config.replayOf ? " · replay" : ""}</small></td><td><Status status={r.status}/></td>
      <td className="mono table-model">{r.config.model}</td><td>{r.durationMs ? time(r.durationMs) : "—"}</td><td>{date(r.created)}</td><td><Button variant="ghost" aria-label={`Open execution ${cut(r.id)}`} onClick={()=>open(r.id)}><ArrowUpRight size={17}/></Button></td></tr>)}</tbody></table></div>;
}

function ActivityChart({ stats, days }: { stats?: Stats; days: number }) {
  const pointCount=Math.min(days,14);
  const values=Array.from({length:pointCount},(_,i)=>{
    const d=new Date();
    d.setUTCDate(d.getUTCDate()-(pointCount-1-i));
    const key=d.toISOString().slice(0,10);
    return {key,label:d.toLocaleDateString(undefined,{month:"short",day:"numeric",timeZone:"UTC"}),count:stats?.activity[key]??0};
  });
  const peak=Math.max(...values.map(v=>v.count),1);
  return <div className="activity-chart" aria-label={`Run volume over ${pointCount} days`}>
    <div className="grid-lines"/><div className="bars">{values.map((v,i)=><div className="bar-column" key={v.key}>
      <div className="bar-space" title={`${v.label} · ${v.count} executions`}><div className={`bar ${v.count?"filled":""}`} style={{height:`${v.count ? Math.max(10,v.count/peak*100) : 3}%`}}/></div>
      <small>{i===0 || i===values.length-1 || (values.length<=7 && i%2===0) ? v.label : ""}</small>
    </div>)}</div>
  </div>;
}

export function Overview({ stats, runs, servers, workspace, run, open, go, days, changeDays, canRun }: {
  stats?: Stats; runs: Run[]; servers: Server[]; workspace: Workspace; run: () => void; open: (id:string)=>void;
  go: (page:string)=>void; days: number; changeDays: (days:number)=>void; canRun: boolean;
}) {
  const completed=(stats?.succeeded??0)+(stats?.failed??0), rate=completed ? Math.round((stats!.succeeded/completed)*100) : null;
  const healthy=servers.filter(s=>s.health==="healthy").length;
  const statsCards=[
    {name:"Executions",value:stats?.total??0,note:stats?.total ? `${stats.succeeded} succeeded · ${stats.failed} failed` : "No runs in this window",icon:Activity,accent:"lavender"},
    {name:"Execution success",value:rate===null?"—":`${rate}%`,note:completed?`${completed} completed runs`:"No completed runs",icon:CheckCircle2,accent:"mint"},
    {name:"P95 latency",value:stats?.p95Ms ? time(stats.p95Ms) : "—",note:stats?.averageMs?`${time(stats.averageMs)} average`:"Across completed runs",icon:Clock3,accent:"blue"},
    {name:"Fault recovery",value:stats?.faultRuns?`${Math.round(stats.recovered/stats.faultRuns*100)}%`:"—",note:stats?.faultRuns?`${stats.recovered} of ${stats.faultRuns} faulted runs recovered`:"No injected faults yet",icon:Shield,accent:"peach"},
  ];
  return <>
    <Heading title="Overview" detail="Track how your agents behave when tools and models fail." action={<div className="heading-actions"><select aria-label="Date range" value={days} onChange={e=>changeDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={14}>Last 14 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select>{canRun&&<Button variant="primary" onClick={()=>go("playground")}><Play size={15}/> New execution</Button>}</div>}/>
    <section className="hero-panel">
      <div className="hero-copy"><span className="hero-kicker"><Zap size={13}/> INTERACTIVE SANDBOX</span><h2>Production incident investigator</h2>
        <p>Follow a failed checkout deployment, recover from a monitoring outage, and see which actions your policy blocks.</p>
        {canRun&&<div className="heading-actions">
          <Button variant="primary" onClick={run}><Play size={14} fill="currentColor"/> Run incident demo <ArrowRight size={15}/></Button>
          <Button variant="outline" onClick={()=>go("impact")}>Measure MCP impact</Button>
        </div>}
      </div><IncidentArt/>
    </section>
    <div className="stat-grid">{statsCards.map(c=><section className="panel stat-card" key={c.name}><div className="stat-label"><span className={`stat-icon ${c.accent}`}><c.icon size={16}/></span>{c.name}</div><strong>{c.value}</strong><small>{c.note}</small></section>)}</div>
    <div className="dashboard-row">
      <section className="panel activity-panel"><header className="panel-head"><div><h2>Execution activity</h2><p>Daily volume · last {Math.min(days,14)} days</p></div><span className="activity-legend"><i/> Executions</span></header><ActivityChart stats={stats} days={days}/></section>
      <section className="panel health-panel"><header className="panel-head"><div><h2>MCP connections</h2><p>{healthy} healthy · {servers.length} registered</p></div><Button variant="ghost" onClick={()=>go("servers")} aria-label="Open MCP registry"><ArrowUpRight size={17}/></Button></header>
        <div className="health-list">{servers.slice(0,5).map(s=><div key={s.id}><span className="connection-icon"><Radio size={14}/></span><span>{s.name}</span><Badge tone={s.health==="healthy"?"green":s.health==="offline"?"red":"neutral"}><i/>{s.health || "Unchecked"}</Badge></div>)}
        {!servers.length&&<p className="muted">Register an MCP server to check its connection.</p>}</div>
      </section>
    </div>
    <section className="panel"><header className="panel-head"><div><h2>Recent executions</h2><p>{workspace.demo?"Runs from this sandbox workspace":"Runs in the selected project"}</p></div><Button variant="ghost" onClick={()=>go("runs")}>View all <ArrowRight size={15}/></Button></header><RunTable runs={runs.slice(0,5)} open={open}/></section>
  </>;
}

export function Usage({ stats }: { stats?: Stats }) {
  return <><Heading title="Usage" detail="Read the tokens, durations, and policy outcomes recorded by this project."/>
    <div className="stat-grid">{[
      ["Tokens",stats?.tokens.toLocaleString()??"0","Provider-reported input and output"],
      ["Estimated cost",stats?.costUsd==null?"—":`$${stats.costUsd.toFixed(5)}`,"Uses the rates supplied at execution"],
      ["Policy denials",stats?.policyDenials??0,"Attempts blocked before dispatch"],
      ["Eval regressions",stats?.regressions??0,"A previously passing check failed"],
    ].map(([name,value,note])=><section className="panel stat-card" key={name}><div className="stat-label">{name}</div><strong>{value}</strong><small>{note}</small></section>)}</div>
    <section className="panel"><header className="panel-head"><div><h2>Tool failures</h2><p>Failed MCP attempts in the selected window</p></div><ArrowDownRight size={19}/></header>
    {stats&&Object.keys(stats.toolErrors).length?<ul className="plain-list">{Object.entries(stats.toolErrors).map(([name,value])=><li key={name}><code>{name}</code><Badge tone="red">{value}</Badge></li>)}</ul>:<Empty title="No failed tool calls" detail="Run a scenario with an injected failure to inspect the breakdown."/>}</section></>;
}
