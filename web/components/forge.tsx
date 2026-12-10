"use client";
import { useEffect, useState, type FormEvent } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, ArrowRight, BookOpen, Cable, ChevronDown, CircleHelp, FlaskConical, GitCompareArrows, House, Layers3, Menu, Moon, Play, Plus, Settings, Shield, Sun, Terminal, X, Zap } from "lucide-react";
import { api, baseConfig, cut, date, type Start } from "./client";
import { Explorer } from "./execution";
import { Compare } from "./model-comparison";
import { MCPImpact } from "./mcp-impact";
import { Playground } from "./playground";
import { Servers } from "./servers";
import { Scenarios } from "./scenarios";
import { Suites } from "./suites";
import { IncidentArt, Mark, Overview, RunTable, Usage } from "./overview";
import type { Audit, ProjectView, Run, Session, Stats, Workspace } from "./types";
import { Badge, Button, Code, Empty, ErrorBox, Field, Heading, Loading } from "./ui";

const nav = [
  {group:"WORKSPACE", items:[
    {id:"overview",label:"Overview",icon:House},{id:"servers",label:"MCP servers",icon:Cable},
    {id:"playground",label:"Playground",icon:Play},{id:"runs",label:"Executions",icon:Activity},
  ]},
  {group:"RELIABILITY",items:[
    {id:"impact",label:"MCP impact",icon:Layers3},{id:"chaos",label:"Chaos scenarios",icon:Zap},{id:"evaluations",label:"Evaluation suites",icon:FlaskConical},
    {id:"compare",label:"Model comparison",icon:GitCompareArrows},
  ]},
  {group:"MANAGE",items:[
    {id:"usage",label:"Usage",icon:Terminal},{id:"audit",label:"Audit log",icon:Shield},
    {id:"settings",label:"Settings",icon:Settings},
  ]},
];
function route() { return typeof window==="undefined"?"overview":window.location.hash.slice(1)||"overview"; }

export function Forge() {
  const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{staleTime:2200,retry:false,refetchOnWindowFocus:false}}}));
  return <QueryClientProvider client={client}><Application/></QueryClientProvider>;
}

function Application(){
  const client=useQueryClient();
  const [page,setPage]=useState("overview");
  const [dark,setDark]=useState(false);
  const [projectId,setProjectId]=useState("");
  const [menu,setMenu]=useState(false);
  const [account,setAccount]=useState(false);
  const [auth,setAuth]=useState<"login"|"signup">();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<unknown>();
  const [days,setDays]=useState(7);
  const [filters,setFilters]=useState({model:"",status:"",server:""});
  useEffect(()=>{
    const sync=()=>{setPage(route());setMenu(false);};
    sync();
    const initial=localStorage.getItem("forge-theme")==="dark";
    document.documentElement.dataset.theme=initial?"dark":"light";setDark(initial);
    window.addEventListener("hashchange",sync);
    return ()=>window.removeEventListener("hashchange",sync);
  },[]);
  function go(next:string){setPage(next);setMenu(false);setAccount(false);window.location.hash=next;window.scrollTo(0,0);}
  function theme(){const next=!dark;setDark(next);document.documentElement.dataset.theme=next?"dark":"light";localStorage.setItem("forge-theme",next?"dark":"light");}
  const session=useQuery({queryKey:["session"],queryFn:async()=>{try{return await api<Session>("/session");}catch(e){if(e instanceof Error&&e.message==="Sign in to continue")return null;throw e;}}});
  const list=session.data?.workspaces??[];
  const workspace=list.find(w=>w.projects.some(p=>p.id===projectId))??list[0];
  const project=workspace?.projects.find(p=>p.id===projectId)??workspace?.projects[0];
  const id=project?.id??"";
  const projectQuery=useQuery({queryKey:["project",id],queryFn:()=>api<ProjectView>(`/projects/${id}`),enabled:!!id});
  const qs=new URLSearchParams({days:String(days),...filters});
  const runs=useQuery({queryKey:["runs",id,qs.toString()],queryFn:()=>api<Run[]>(`/projects/${id}/runs?${qs}`),enabled:!!id,
    refetchInterval:q=>q.state.data?.some(r=>r.status==="queued"||r.status==="running")?2000:false});
  const usage=useQuery({queryKey:["usage",id,qs.toString()],queryFn:()=>api<Stats>(`/projects/${id}/usage?${qs}`),enabled:!!id});
  const audit=useQuery({queryKey:["audit",workspace?.id],queryFn:()=>api<Audit[]>(`/workspaces/${workspace?.id}/audit`),enabled:!!workspace&&page==="audit"});
  const view=projectQuery.data;
  const canWrite=workspace?.role==="editor"||workspace?.role==="owner";
  const owner=workspace?.role==="owner";
  const changed=()=>{void client.invalidateQueries({queryKey:["project",id]});void client.invalidateQueries({queryKey:["runs",id]});void client.invalidateQueries({queryKey:["usage",id]});void client.invalidateQueries({queryKey:["audit",workspace?.id]});};
  const open=(run:string)=>go("run/"+run);
  const start:Start=async(config,openRun)=>{
    const result=await api<Run>(`/projects/${id}/runs`,"POST",config,crypto.randomUUID?.());
    changed();if(openRun)open(result.id);return result;
  };
  async function perform(fn:()=>Promise<void>){
    setBusy(true);setError(undefined);
    try {await fn();}catch(e){setError(e);}finally{setBusy(false);}
  }
  async function authenticate(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=new FormData(e.currentTarget);
    await perform(async()=>{await api(`/${auth}`,"POST",{email:form.get("email"),password:form.get("password")});await session.refetch();setAuth(undefined);go("overview");});
  }
  function demo(){void perform(async()=>{await api("/demo","POST");await session.refetch();go("overview");});}
  function logout(){void perform(async()=>{await api("/logout","POST");client.clear();client.setQueryData(["session"],null);setProjectId("");go("overview");});}
  const themeButton=<Button variant="ghost" className="icon-button" aria-label={dark?"Use light theme":"Use dark theme"} onClick={theme}>{dark?<Sun size={18}/>:<Moon size={18}/>}</Button>;

  if(session.isLoading)return <main className="boot"><Mark size={42}/><Loading label="Opening AgentForge…"/></main>;
  if(!session.data||!workspace){
    if(page==="docs")return <div className="public-site"><header className="public-header"><Brand/><Button onClick={()=>go("overview")}>Back to home</Button></header><main className="public-docs"><Docs/></main></div>;
    return <div className="public-site">
      <header className="public-header"><Brand/><div className="heading-actions"><a className="button ghost" href="/diagnose">Diagnose a build</a><Button variant="ghost" onClick={()=>go("docs")}><BookOpen size={16}/> Documentation</Button>{themeButton}<Button onClick={()=>{setError(undefined);setAuth("login");}}>Sign in</Button></div></header>
      <main>
        <div className="landing-layout"><div className="landing-copy"><Badge tone="violet"><i/> MCP RELIABILITY LAB</Badge><h1>Give models the tools<br/>to do real work.</h1>
          <p>Connect models to your systems with MCP. Run the same task with and without tools to see what they add, then test how the agent responds when a dependency fails.</p>
          <div className="heading-actions"><Button variant="primary" onClick={demo} disabled={busy}><Play size={15} fill="currentColor"/> {busy?"Opening sandbox…":"Open interactive demo"} <ArrowRight size={17}/></Button><Button onClick={()=>{setError(undefined);setAuth("signup");}}>Create account</Button></div>
          {!auth&&<ErrorBox error={error??session.error}/>}</div>
          <div className="landing-visual"><div className="window-bar"><div><i/><i/><i/></div><span><Activity size={13}/> Incident exercise preview</span><Badge tone="violet">Sandbox</Badge></div>
            <IncidentArt/><div className="preview-legend"><span><i className="warning"/> Fault injection</span><span><i className="success"/> Fallback path</span><span><i/> Policy enforcement</span></div></div>
        </div>
        <div className="landing-features">{[[Cable,"Connect real tools","Inspect and call MCP tools over Streamable HTTP or an operator-managed stdio transport."],[Zap,"Reproduce failures","Seed timeouts, malformed responses, and outages inside the AgentForge gateway."],[FlaskConical,"Measure the outcome","Inspect the trace, replay recorded responses, and evaluate observable behavior."]].map(([Icon,title,detail])=>{const Glyph=Icon as typeof Cable;return <section className="panel" key={String(title)}><span className="stat-icon lavender"><Glyph size={19}/></span><h2>{String(title)}</h2><p>{String(detail)}</p></section>;})}</div>
      </main>
      {auth&&<div className="overlay" onClick={()=>setAuth(undefined)}><form className="panel form-panel dialog" role="dialog" aria-modal="true" aria-label={auth==="login"?"Sign in":"Create account"} onSubmit={authenticate} onClick={e=>e.stopPropagation()}>
        <div className="form-title"><Brand/><Button variant="ghost" aria-label="Close authentication" onClick={()=>setAuth(undefined)}><X size={18}/></Button></div><h2>{auth==="login"?"Sign in":"Create an account"}</h2>
        <Field label="Email"><input name="email" type="email" required autoFocus autoComplete="email"/></Field>
        <Field label="Password"><input name="password" type="password" minLength={auth==="signup"?12:undefined} required autoComplete={auth==="signup"?"new-password":"current-password"}/></Field>
        <ErrorBox error={error}/><Button type="submit" variant="primary" disabled={busy}>{auth==="login"?"Sign in":"Create account"}</Button>
        <Button variant="ghost" onClick={()=>{setError(undefined);setAuth(auth==="login"?"signup":"login");}}>{auth==="login"?"Create an account":"Already have an account? Sign in"}</Button>
      </form></div>}
    </div>;
  }
  const currentNav=nav.flatMap(x=>x.items).find(x=>x.id===page.split("/")[0]);
  const viewPage=page.startsWith("run/")?"Executions":currentNav?.label??"Documentation";
  const demoRun=()=>void perform(async()=>{await start({...baseConfig,scenarioId:"incident"},true);});
  function chooseProject(value:string){setProjectId(value);setFilters({model:"",status:"",server:""});go("overview");}
  return <div className="app-shell">
    {menu&&<button type="button" className="mobile-overlay" aria-label="Close navigation" onClick={()=>setMenu(false)}/>}
    <aside className={`sidebar ${menu?"is-open":""}`}>
      <button type="button" className="brand-button" onClick={()=>go("overview")}><Brand/></button>
      <label className="workspace-select"><span className="workspace-icon">{workspace.name.slice(0,1).toUpperCase()}</span><span><small>PROJECT</small><strong>{project?.name??"Select project"}</strong></span><ChevronDown size={15}/>
        <select aria-label="Switch project" value={id} onChange={e=>chooseProject(e.target.value)}>{list.map(w=><optgroup label={w.name} key={w.id}>{w.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>)}</select></label>
      <nav aria-label="Workspace navigation">{nav.map(group=><div className="nav-group" key={group.group}><span>{group.group}</span>{group.items.map(item=><button type="button" key={item.id} aria-current={page.split("/")[0]===item.id||(item.id==="runs"&&page.startsWith("run/"))?"page":undefined} onClick={()=>go(item.id)}><item.icon size={16}/>{item.label}</button>)}</div>)}</nav>
      <div className="sidebar-footer"><button type="button" className="doc-button" onClick={()=>go("docs")}><CircleHelp size={17}/> Documentation <ArrowRight size={14}/></button></div>
    </aside>
    <div className="main-shell">
      <header className="topbar"><div className="breadcrumbs"><Button className="mobile-menu" variant="ghost" aria-label="Open navigation" onClick={()=>setMenu(true)}><Menu size={20}/></Button><span>{workspace.name}</span><span className="slash">/</span><strong>{viewPage}</strong></div>
        <div className="header-actions">{workspace.demo&&<Badge tone="violet"><i/> Simulator mode</Badge>}{themeButton}<button type="button" className="avatar" aria-label="Account menu" aria-expanded={account} onClick={()=>setAccount(!account)}>{workspace.demo?"S":session.data.user.email.charAt(0).toUpperCase()}</button>
          {account&&<div className="account-pop panel"><strong>{workspace.demo?"Sandbox session":session.data.user.email}</strong><Button onClick={logout} disabled={busy}>Sign out</Button></div>}</div></header>
      <main className="workspace-main">
        <ErrorBox error={error??projectQuery.error??runs.error??usage.error}/>
        {page==="docs"?<Docs/>:!view?<Loading label="Loading your project…"/>:<>
          {page==="overview"&&<Overview workspace={workspace} stats={usage.data} runs={runs.data??[]} servers={view.servers} run={demoRun} open={open} go={go} days={days} changeDays={setDays} canRun={canWrite}/>}
          {page==="playground"&&(canWrite?<Playground key={id} project={view} start={start}/>:<Empty title="Editor role required" detail="Ask the workspace owner for editor access to run tasks."/>)}
          {page==="servers"&&<Servers key={id} project={view} owner={owner} canWrite={canWrite} changed={changed}/>}
          {page==="chaos"&&<Scenarios key={id} project={view} start={start} canWrite={canWrite} changed={changed}/>}
          {page==="evaluations"&&<Suites key={id} project={view} start={start} canWrite={canWrite} changed={changed} open={open}/>}
          {(page==="impact"||page.startsWith("impact/"))&&<MCPImpact key={id} project={view} experimentID={page.split("/")[1]} select={value=>go("impact/"+value)} open={open} canWrite={canWrite} changed={changed}/>}
          {page==="compare"&&<Compare key={id} project={view} start={start} open={open} canWrite={canWrite}/>}
          {page==="runs"&&<><Heading title="Executions" detail="Browse recorded tasks, tool activity, and evaluation reports." action={canWrite&&<Button variant="primary" onClick={()=>go("playground")}><Plus size={16}/> New execution</Button>}/>
          <section className="panel"><header className="panel-head wrapping"><div><h2>Run history</h2><p>Showing up to 30 recent runs</p></div><div className="heading-actions">
          <select aria-label="Date range" value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,14,30,90].map(d=><option key={d} value={d}>Last {d} days</option>)}</select>
          <select aria-label="Execution status" value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value})}><option value="">All statuses</option>{["queued","running","succeeded","failed","cancelled"].map(s=><option key={s}>{s}</option>)}</select>
          <select aria-label="MCP server filter" value={filters.server} onChange={e=>setFilters({...filters,server:e.target.value})}><option value="">All servers</option>{view.servers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <input aria-label="Filter by model" placeholder="Exact model name" value={filters.model} onChange={e=>setFilters({...filters,model:e.target.value})}/>
          </div></header><RunTable runs={runs.data??[]} open={open}/></section></>}
          {page.startsWith("run/")&&<Explorer key={page} project={id} id={page.slice(4)} start={start} go={go} canWrite={canWrite} changed={changed}/>}
          {page==="usage"&&<><div className="usage-filter"><select aria-label="Date range" value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,14,30,90].map(d=><option key={d} value={d}>Last {d} days</option>)}</select></div><Usage stats={usage.data}/></>}
          {page==="audit"&&<><Heading title="Audit log" detail="Review workspace changes, execution requests, and blocked tool calls."/><ErrorBox error={audit.error}/><section className="panel">
            <header className="panel-head"><h2>Workspace activity</h2><Badge>{audit.data?.length??0} events</Badge></header>
            {audit.data?.length?<ul className="plain-list audit-list">{audit.data.map((a,i)=><li key={i}><div><strong>{a.action}</strong><small className="mono">Actor {cut(a.actor)} · {a.target}</small></div><span className="muted">{date(a.at)}</span></li>)}</ul>:<Empty title="No audit events" detail="Workspace activity appears here."/>}</section></>}
          {page==="settings"&&<WorkspaceSettings key={workspace.id} workspace={workspace} project={id} changed={()=>{void session.refetch();changed();}} choose={chooseProject}/>}
        </>}
      </main>
    </div>
  </div>;
}

function Brand(){return <span className="brand"><Mark/><span>AgentForge</span></span>;}

function WorkspaceSettings({workspace,project,changed,choose}:{workspace:Workspace;project:string;changed:()=>void;choose:(id:string)=>void}){
  const [err,setErr]=useState<unknown>();
  const [notice,setNotice]=useState("");
  const [token,setToken]=useState("");
  const [busy,setBusy]=useState(false);
  async function perform(fn:()=>Promise<void>){
    setBusy(true);setErr(undefined);setNotice("");
    try{await fn();}catch(e){setErr(e);}finally{setBusy(false);}
  }
  const owner=workspace.role==="owner";
  return <><Heading title="Settings" detail="Manage workspace access, projects, run quotas, and CLI authentication."/><ErrorBox error={err}/>{notice&&<div className="inline-notice" role="status">{notice}</div>}
    <div className="form-grid">
    <section className="panel form-panel"><h2>Active workspace</h2><p className="muted">{workspace.name} · {workspace.role} · {workspace.dailyLimit} runs per rolling 24 hours</p>
      <Field label="Project ID"><input className="mono" readOnly value={project}/></Field>
      {owner&&!workspace.demo&&<form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void perform(async()=>{
        await api(`/workspaces/${workspace.id}`,"PATCH",{name:data.get("name"),dailyLimit:Number(data.get("limit"))});changed();setNotice("Workspace settings saved.");
      });}}><Field label="Workspace name"><input name="name" required maxLength={100} defaultValue={workspace.name}/></Field><Field label="Daily run limit"><input name="limit" type="number" required min={1} max={500} defaultValue={workspace.dailyLimit}/></Field><Button disabled={busy} type="submit">Save settings</Button></form>}
    </section>
    {workspace.role!=="viewer"&&<form className="panel form-panel" onSubmit={e=>{e.preventDefault();const form=e.currentTarget,data=new FormData(form);void perform(async()=>{
      const value=await api<{id:string}>(`/workspaces/${workspace.id}/projects`,"POST",{name:data.get("name")});form.reset();changed();setNotice("Project created.");choose(value.id);
    });}}><h2>New project</h2><p className="muted">Each new project starts with the five local MCP fixtures.</p><Field label="Project name"><input name="name" required maxLength={100}/></Field><Button disabled={busy} type="submit"><Plus size={15}/> Create project</Button></form>}
    {owner&&!workspace.demo&&<><form className="panel form-panel" onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void perform(async()=>{
      await api(`/workspaces/${workspace.id}`,"PATCH",{email:data.get("email"),role:data.get("role")});changed();setNotice("Membership updated.");
    });}}><h2>Workspace members</h2><Field label="Registered email"><input name="email" required type="email"/></Field><Field label="Role"><select name="role"><option value="editor">Editor</option><option value="viewer">Viewer</option><option value="remove">Remove access</option></select></Field><Button type="submit" disabled={busy}>Update access</Button></form>
    <form className="panel form-panel" onSubmit={e=>{e.preventDefault();const form=e.currentTarget,data=new FormData(form);void perform(async()=>{
      await api("/workspaces","POST",{name:data.get("name")});form.reset();changed();setNotice("Workspace created. Select its project in the sidebar.");
    });}}><h2>New workspace</h2><Field label="New workspace name"><input name="name" required maxLength={100}/></Field><Button type="submit" disabled={busy}>Create workspace</Button></form></>}
    <section className="panel form-panel"><h2>CLI and MCP token</h2><p className="muted">Generate a bearer token tied to your workspace membership. It expires in 24 hours.</p>
      <Button disabled={busy} onClick={()=>void perform(async()=>{const r=await api<{token:string}>("/token","POST");setToken(r.token);})}>Generate token</Button>{token&&<Field label="Token"><input className="mono" readOnly value={token} onFocus={e=>e.target.select()}/></Field>}</section>
    </div></>;
}

function Docs(){return <><Heading title="Documentation" detail="Run your first incident exercise, then connect the CLI and MCP clients."/>
  <section className="panel form-panel docs"><h2>Run the checkout incident</h2><ol><li>Open a sandbox session from the landing page.</li><li>Choose <strong>Run incident demo</strong> from Overview.</li><li>Inspect the injected 503, tool retry, replica fallback, and policy denial.</li><li>Open Results for the assertions and the incident report. Use Replay to reuse recorded tool responses.</li></ol>
  <h2>Run from CI</h2><p>Generate a 24-hour token in Settings. Use the project ID from that page and pass the token in the environment.</p>
  <Code value={"export FORGE_URL=http://127.0.0.1:8080\nexport FORGE_PROJECT=<project-id>\nexport FORGE_TOKEN=<bearer-token>\ngo run ./cmd/forgectl -scenario incident -threshold 1"}/>
  <h2>Connect an MCP client</h2><p>Use Streamable HTTP at <code>/mcp</code> with a bearer token. The platform server can list suites, start a fixture exercise, and retrieve evaluation results.</p>
  <p>External server registration requires an operator-approved HTTPS host or a configured stdio profile. Declare which tools you have verified as read-only before invoking them.</p>
  <a className="button outline" href="/openapi.json" target="_blank" rel="noreferrer"><BookOpen size={16}/> OpenAPI specification <ArrowRight size={15}/></a>
  </section></>;}
