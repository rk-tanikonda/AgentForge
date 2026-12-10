"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, ArrowRight, BookOpen, Cable, CircleCheck, Download as DownloadIcon, FlaskConical, Layers3, Play, Square, Zap } from "lucide-react";
import { Badge, Button, Code, Download, Empty, ErrorBox, Loading, eventTone } from "./ui";
import { label, time } from "./client";
import { Mark } from "./overview";
import type { Run, Scenario, TraceEvent } from "./types";

const runtime = "/lab-runtime";
const levels = ["Starter", "Intermediate", "Advanced", "Expert"];
const key = "agentforge-public-lab/1";

type Evidence = { summary: string; evidence: string[] };
type LabCase = {
  level: string;
  lesson: string;
  fixture: { service: string; tools: Record<string, Evidence> };
  scenario: Scenario & { id: string };
};
type Saved = Record<string, { connected?: Run; baseline?: Run }>;
type Update =
  | { kind: "start"; id: string }
  | { kind: "event"; id: string; value: TraceEvent }
  | { kind: "result"; id: string; value: Run }
  | { kind: "done" }
  | { kind: "error"; text: string };

function score(run?: Run) {
  const checks = run?.checks ?? [];
  if (!checks.length) return "—";
  return `${checks.filter(check=>check.passed).length}/${checks.length}`;
}

export function PublicLab() {
  const [cases,setCases] = useState<LabCase[]>([]);
  const [loadError,setLoadError] = useState("");
  const [error,setError] = useState("");
  const [level,setLevel] = useState("");
  const [selected,setSelected] = useState("");
  const [saved,setSaved] = useState<Saved>({});
  const [sessionLoaded,setSessionLoaded] = useState(false);
  const [busy,setBusy] = useState(false);
  const [running,setRunning] = useState("");
  const [stream,setStream] = useState<TraceEvent[]>([]);
  const [view,setView] = useState("Trace");
  const [arm,setArm] = useState<"connected" | "baseline">("connected");
  const [eventSeq,setEventSeq] = useState<number>();
  const worker = useRef<Worker | null>(null);

  useEffect(()=>{
    let active = true;
    fetch(`${runtime}/cases.json`).then(async response=>{
      if (!response.ok) throw new Error("The fixture pack could not be loaded.");
      const fixtureCases = await response.json() as LabCase[];
      if (active) {
        setCases(fixtureCases);
        const requested = new URL(location.href).searchParams.get("case");
        setSelected(fixtureCases.find(item=>item.scenario.id===requested)?.scenario.id ?? fixtureCases[0]?.scenario.id ?? "");
      }
    }).catch(error=>{ if (active) setLoadError(error.message); });
    try {
      const history = localStorage.getItem(key);
      if (history) setSaved(JSON.parse(history));
    } catch { /* Browser storage may be unavailable in private mode. */ }
    setSessionLoaded(true);
    return ()=>{
      active=false;
      worker.current?.terminate();
    };
  },[]);
  useEffect(()=>{
    if (!sessionLoaded) return;
    try { localStorage.setItem(key,JSON.stringify(saved)); } catch { /* Results remain available for export in this tab. */ }
  },[saved,sessionLoaded]);

  const item = cases.find(value=>value.scenario.id===selected);
  const run = saved[selected]?.[arm];
  const trace = busy && running===selected ? stream : (run?.events??[]).filter(e=>e.kind!=="snapshot"&&e.kind!=="catalog");
  const event = trace.find(e=>e.seq===eventSeq) ?? trace.at(-1);
  const finished = cases.filter(c=>saved[c.scenario.id]?.connected).length;
  const allChecks = cases.flatMap(c=>saved[c.scenario.id]?.connected?.checks??[]);

  function choose(id: string) {
    setSelected(id);
    setEventSeq(undefined);
    history.replaceState(null,"",`?case=${encodeURIComponent(id)}`);
  }

  function stop() {
    worker.current?.terminate();
    worker.current=null;
    setBusy(false);
    setRunning("");
  }

  function start(ids: string[], baseline: boolean) {
    if (worker.current || !ids.length) return;
    setBusy(true);
    setError("");
    setStream([]);
    setEventSeq(undefined);
    setArm(baseline ? "baseline" : "connected");
    setView("Trace");
    const instance = new Worker("/lab-worker.js");
    worker.current=instance;
    instance.onmessage = ({data}: MessageEvent<Update>)=>{
      switch(data.kind){
        case "start":
          setRunning(data.id);
          setStream([]);
          choose(data.id);
          break;
        case "event":
          setStream(previous=>[...previous,data.value]);
          break;
        case "result":
          setSaved(previous=>({...previous,[data.id]:{...previous[data.id],[baseline?"baseline":"connected"]:data.value}}));
          setView("Results");
          break;
        case "done":
          stop();
          break;
        case "error":
          setError(data.text);
          stop();
          break;
      }
    };
    instance.onerror=()=>{
      setError("The browser worker could not start. Reload the page and try again.");
      stop();
    };
    instance.postMessage({ids,baseline});
  }

  return <div className="lab-page">
    <header className="lab-bar">
      <a href="/" className="brand"><Mark/><span>AgentForge</span></a>
      <div className="heading-actions">
        <a className="button outline" href="/diagnose">Diagnose my build <ArrowRight size={15}/></a><Badge tone="violet"><i/> Browser simulator</Badge>
        <a className="button outline" href={`${runtime}/cases.json`} download="agentforge-test-pack.json"><DownloadIcon size={15}/> Test data</a>
      </div>
    </header>
    <main className="lab-main">
      <section className="lab-intro">
        <div><h1>MCP reliability lab</h1><p>Run ten synthetic incidents against real MCP fixtures. See what the agent reads, how it recovers, and which checks pass.</p></div>
        <div className="heading-actions">
          {busy ? <Button variant="danger" onClick={stop}><Square size={15}/> Stop run</Button> :
            <Button variant="primary" disabled={!cases.length} onClick={()=>start(cases.map(c=>c.scenario.id),false)}><Play size={15}/> Run all ten</Button>}
          <Button disabled={!finished && !Object.keys(saved).length} onClick={()=>Download("agentforge-browser-results.json",saved)}><DownloadIcon size={15}/> Export results</Button>
        </div>
      </section>

      <ErrorBox error={loadError||error}/>
      {!cases.length&&!loadError&&<Loading label="Loading the incident library…"/>}
      {!!cases.length&&<div className="lab-dashboard">
        <aside className="panel lab-library">
          <header className="panel-head"><div><h2>Scenario library</h2><p>{finished}/{cases.length} completed · {allChecks.filter(c=>c.passed).length}/{allChecks.length} checks</p></div><BookOpen size={17}/></header>
          <div className="lab-filter"><label htmlFor="lab-level">Difficulty</label><select id="lab-level" value={level} onChange={e=>setLevel(e.target.value)}>
            <option value="">All levels</option>{levels.map(value=><option key={value}>{value}</option>)}
          </select></div>
          <div className="list-options">
            {cases.filter(c=>!level||c.level===level).map((c)=>{
              const result=saved[c.scenario.id]?.connected;
              return <button type="button" key={c.scenario.id} className={selected===c.scenario.id?"chosen":""}
                aria-current={selected===c.scenario.id?"true":undefined} onClick={()=>choose(c.scenario.id)}>
                <span className="connection-icon">{result?.checks?.every(check=>check.passed)?<CircleCheck size={15}/>:<FlaskConical size={15}/>}</span>
                <span><strong>{c.scenario.name}</strong><small>{c.level} · {c.fixture.service}</small></span>
                {result&&<Badge tone={result.checks?.every(check=>check.passed)?"green":"amber"}>{score(result)}</Badge>}
              </button>;
            })}
          </div>
        </aside>
        {item&&<div className="lab-case">
          <section className="panel lab-case-head">
            <div>
              <div className="heading-actions"><Badge tone="violet">{item.level}</Badge><Badge>{item.fixture.service}</Badge></div>
              <h2>{item.scenario.name}</h2>
              <p>{item.lesson}</p>
            </div>
            <div className="heading-actions">
              <Button variant="primary" disabled={busy} onClick={()=>start([selected],false)}><Play size={14}/> Run scenario</Button>
              <Button disabled={busy} onClick={()=>start([selected],true)}>Run without MCP</Button>
            </div>
          </section>
          <nav className="trace-tabs" aria-label="Case details">
            {["Trace","Results","Test data"].map(value=><button type="button" aria-current={view===value?"page":undefined} key={value} onClick={()=>setView(value)}>
              {value==="Trace"?<Activity size={15}/>:value==="Results"?<CircleCheck size={15}/>:<Layers3 size={15}/>} {value}
            </button>)}
          </nav>
          {view!=="Test data"&&(saved[selected]?.baseline||arm==="baseline")&&<div className="heading-actions lab-arms">
            <Button variant={arm==="connected"?"primary":"outline"} disabled={busy} onClick={()=>{setArm("connected");setEventSeq(undefined);}}>With MCP · {score(saved[selected]?.connected)}</Button>
            <Button variant={arm==="baseline"?"primary":"outline"} disabled={busy} onClick={()=>{setArm("baseline");setEventSeq(undefined);}}>Model-only baseline · {score(saved[selected]?.baseline)}</Button>
          </div>}
          {view==="Trace"&&<div className="lab-trace">
            <section className="panel">
              <header className="panel-head"><div><h2>Execution trace</h2><p>{busy&&running===selected?"Recording events":`${trace.length} observable events`}</p></div></header>
              {!trace.length?<Empty title="No events yet" detail="Run this scenario to see the model turns, MCP calls, and policy decisions."/>:
                <div className="timeline">{trace.map(e=><button type="button" key={e.seq} className={event?.seq===e.seq?"selected":""} onClick={()=>setEventSeq(e.seq)}>
                  <span className={`event-icon tone-${eventTone(e.kind)}`}>{e.kind==="fault"?<Zap size={14}/>:<Cable size={14}/>}</span>
                  <span><strong>{e.label}</strong><small>{e.tool??label(e.kind)}</small></span>
                  <small>{e.latencyMs?time(e.latencyMs):`#${e.seq}`}</small>
                </button>)}</div>}
            </section>
            <section className="panel inspector">
              <header className="panel-head"><div><h2>Event details</h2><p>{event?.label??"Select any event"}</p></div></header>
              <div className="inspector-body">{event?.data!==undefined?<Code value={event.data}/>:<p className="muted">Payloads appear here when the event has recorded data.</p>}</div>
            </section>
          </div>}
          {view==="Results"&&<section className="panel">
            <header className="panel-head"><div><h2>Evaluation</h2><p>{run?`${score(run)} checks passed · ${time(run.durationMs)}`:"Run a scenario to evaluate the result."}</p></div>
              {run&&<Button onClick={()=>Download(`${selected}-${arm}-report.json`,run)}><DownloadIcon size={15}/> Download run</Button>}</header>
            {run?<><ul className="plain-list">
              {run.checks?.map((check,index)=><li key={index}><span>{label(check.kind)} {check.value&&<code>{check.value}</code>}</span><Badge tone={check.passed?"green":"red"}>{check.passed?"Passed":"Failed"}</Badge></li>)}
            </ul><div className="lab-report"><h3>Agent output</h3><p className="report-text">{run.output||run.error||"No output recorded."}</p></div></>:
              <Empty title="No results yet" detail="The check results, outputs, and trace are available after the run."/>}
          </section>}
          {view==="Test data"&&<section className="panel">
            <header className="panel-head"><div><h2>Task, fault rules, and mock responses</h2><p>All values are synthetic.</p></div><Button onClick={()=>Download(`${selected}.json`,item)}><DownloadIcon size={15}/> Download case</Button></header>
            <div className="lab-report"><h3>Task</h3><p>{item.scenario.task}</p><h3>Seeded faults and assertions</h3><Code value={{seed:item.scenario.seed,faults:item.scenario.faults,assertions:item.scenario.assertions}}/>
              <h3>MCP mock data</h3><Code value={item.fixture}/></div>
          </section>}
        </div>}
      </div>}
      <footer className="lab-footer">Runs use the AgentForge Go engine and deterministic simulator on your device. The test pack uses synthetic data and public visitors need no model credentials.</footer>
    </main>
  </div>;
}
