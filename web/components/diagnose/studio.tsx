"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowRight, Check, ChevronRight, CircleHelp, Code2, FileCode2, FolderOpen, Layers3, LockKeyhole, RotateCcw, Terminal, Trophy, UploadCloud, Zap } from "lucide-react";
import { analyze } from "../../lib/diagnose/analyze";
import { challenges, type Challenge } from "../../lib/diagnose/challenges";
import { collectFiles, emptyRepo, isDockerfile, isLog, mergeRepo, type RepoEvidence } from "../../lib/diagnose/intake";
import type { Report } from "../../lib/diagnose/types";
import { DiagnosisReport } from "./report";

const progressKey = "agentforge-build-mastery-v1";
const pasteLimit = 512 * 1024;

function useReveal() {
  useEffect(()=>{
    if (!("IntersectionObserver" in window)) return;
    const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{
      if (entry.isIntersecting) {
        entry.target.classList.add("forge-enter");
        observer.unobserve(entry.target);
      }
    }),{threshold:0.12});
    document.querySelectorAll(".forge-reveal").forEach(node=>observer.observe(node));
    return ()=>observer.disconnect();
  },[]);
}

export function DiagnosisStudio() {
  useReveal();
  const [repo,setRepo]=useState<RepoEvidence>(emptyRepo);
  const [dockerPath,setDockerPath]=useState("");
  const [dockerPaste,setDockerPaste]=useState("");
  const [logPaste,setLogPaste]=useState("");
  const [context,setContext]=useState(".");
  const [pane,setPane]=useState("Logs");
  const [report,setReport]=useState<Report>();
  const [challenge,setChallenge]=useState<Challenge>();
  const [choice,setChoice]=useState<number>();
  const [hints,setHints]=useState(0);
  const [mastered,setMastered]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [dragging,setDragging]=useState(false);
  const [error,setError]=useState("");
  const fileInput=useRef<HTMLInputElement>(null);
  const folderInput=useRef<HTMLInputElement>(null);
  const resultVersion=useRef(0);
  const submitting=useRef(false);

  useEffect(()=>{
    try {
      const value:unknown=JSON.parse(localStorage.getItem(progressKey)??"[]");
      if (Array.isArray(value)) setMastered(challenges.map(item=>item.id).filter(id=>value.includes(id)));
    } catch { /* Progress can be used without browser storage. */ }
  },[]);

  const dockerfiles=repo.files.filter(file=>isDockerfile(file.path));
  const logFiles=repo.files.filter(file=>isLog(file.path) && !isDockerfile(file.path));
  const hasInput=repo.files.length>0||dockerPaste.trim()!==""||logPaste.trim()!=="";

  function focus(id: string) {
    requestAnimationFrame(()=>{
      const target=document.getElementById(id);
      target?.focus({preventScroll:true});
      target?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"start"});
    });
  }

  function clear() {
    setRepo(emptyRepo);setDockerPath("");setDockerPaste("");setLogPaste("");setContext(".");
    setReport(undefined);setChallenge(undefined);setChoice(undefined);setHints(0);setError("");
  }

  async function importEvidence(files: File[]) {
    if (!files.length || submitting.current) return;
    submitting.current=true;
    setBusy(true);setError("");
    try {
      const additional=await collectFiles(files);
      if (!additional.files.length && !additional.paths.length) throw new Error("No readable evidence was found. Choose a Dockerfile, log file, or ZIP.");
      const next=mergeRepo(challenge?emptyRepo:repo,additional);
      const candidates=next.files.filter(file=>isDockerfile(file.path));
      setRepo(next);
      if (challenge) { setDockerPaste(""); setLogPaste(""); setContext("."); }
      setDockerPath(candidates.find(file=>file.path===dockerPath)?.path ?? candidates.find(file=>file.path==="Dockerfile")?.path ?? candidates[0]?.path ?? "");
      setReport(undefined);setChallenge(undefined);setChoice(undefined);setHints(0);
    } catch (error) {
      setError(error instanceof Error?error.message:"Unable to read the selected files.");
    } finally {
      setBusy(false);submitting.current=false;
      if(fileInput.current) fileInput.current.value="";
      if(folderInput.current) folderInput.current.value="";
    }
  }

  function loadChallenge(item: Challenge) {
    clear();
    setChallenge(item);
    setRepo({files:item.files,paths:item.files.map(file=>file.path),complete:true,notes:[]});
    setDockerPath("Dockerfile");
    setPane("Logs");
    focus("investigate");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hasInput || busy) return;
    if (/(?:^|\/)\.\.(?:\/|$)|^\/|\\|[\u0000-\u001f]/.test(context.trim())) {
      setError("Use a directory path relative to the repository root.");
      return;
    }
    const original=dockerPaste.trim() ? {path:"Pasted Dockerfile",text:dockerPaste} : dockerfiles.find(file=>file.path===dockerPath);
    const result=analyze({
      dockerfile:original, repo, context,
      logs:[...logFiles,...(logPaste.trim()?[{path:"Pasted logs",text:logPaste}]:[])],
    });
    resultVersion.current++;
    setError("");
    setReport(result);
    if (challenge && choice===challenge.answer && result.proposal?.includes(challenge.expected) && !mastered.includes(challenge.id)) {
      const next=[...mastered,challenge.id];
      setMastered(next);
      try { localStorage.setItem(progressKey,JSON.stringify(next)); } catch { /* The score remains in this session. */ }
    }
    focus("report");
  }

  return <div className="forge-studio" data-theme="studio">
    <header className="forge-nav">
      <a className="forge-logo" href="#top" aria-label="AgentForge home"><span><Layers3 size={19}/></span>AgentForge</a>
      <nav aria-label="AgentForge navigation">
        <a href="#investigate">Diagnose</a>
        <a href="#challenges">Challenges</a>
        <a className="forge-nav-lab" href="/lab">MCP lab <ArrowRight size={13}/></a>
      </nav>
    </header>
    <main id="top">
      <section className="forge-hero" aria-labelledby="forge-hero-title">
        <div className="forge-hero-inner">
          <div className="forge-hero-copy">
            <div className="forge-kicker"><span/> BUILD DIAGNOSIS</div>
            <h1 id="forge-hero-title">Fix the build.<br/><em>Understand why.</em></h1>
            <p>Bring a repo, Dockerfile, or logs. Get a diagnosis you can trace back to the evidence, a proposed repair, and steps to verify it.</p>
            <div className="forge-hero-actions">
              <a href="#investigate" className="forge-primary">Diagnose my build <ArrowDown size={17}/></a>
              <a href="#challenges" className="forge-secondary">Try a challenge <ChevronRight size={17}/></a>
            </div>
            <div className="forge-privacy"><LockKeyhole size={14}/> Files are read on your device.</div>
          </div>
          <HeroExample/>
        </div>
      </section>

      <section className="forge-workspace forge-reveal" id="investigate" aria-labelledby="forge-workspace-title" tabIndex={-1}>
        <header className="forge-section-heading">
          <div><span className="forge-kicker"><Terminal size={15}/> WORKBENCH</span><h2 id="forge-workspace-title">Bring the evidence.</h2>
          <p>Start with what you have. Add the repository to check paths, dependencies, and build stages.</p></div>
          {hasInput&&<button className="forge-secondary" type="button" onClick={clear} disabled={busy}><RotateCcw size={15}/> Clear session</button>}
        </header>
        <form className="forge-composer" onSubmit={submit}>
          <div className="forge-input-grid">
            <section className="forge-panel forge-upload-panel">
              <header className="forge-panel-heading"><div><span className="forge-tool-icon"><FolderOpen size={18}/></span><div><h3>Repository and files</h3><p>ZIP, folder, Dockerfile, or plain-text logs</p></div></div></header>
              <div className={`forge-drop ${dragging?"is-dragging":""}`}
                onDragOver={event=>{event.preventDefault();setDragging(true);}}
                onDragLeave={()=>setDragging(false)}
                onDrop={event=>{event.preventDefault();setDragging(false);void importEvidence(Array.from(event.dataTransfer.files));}}>
                <UploadCloud size={24}/>
                <strong>{busy?"Reading files…":"Drop files here"}</strong>
                <small>ZIP up to 12 MB · text files up to 512 KB</small>
                <div>
                  <button className="forge-secondary" type="button" disabled={busy} onClick={()=>fileInput.current?.click()}>Choose files</button>
                  <button className="forge-quiet" type="button" disabled={busy} onClick={()=>folderInput.current?.click()}>Choose folder</button>
                </div>
              </div>
              <input ref={fileInput} type="file" aria-label="Repository or evidence files" hidden multiple onChange={event=>void importEvidence(Array.from(event.target.files??[]))}/>
              <input ref={node=>{folderInput.current=node;node?.setAttribute("webkitdirectory","");}} type="file" aria-label="Repository folder" hidden multiple onChange={event=>void importEvidence(Array.from(event.target.files??[]))}/>
              <div className="forge-input-meta">
                {repo.files.length?<><span><Check size={15}/> {repo.files.length} readable files</span><span>{repo.paths.length} paths inspected</span></>:<span>Uploaded evidence appears here.</span>}
              </div>
              {!!dockerfiles.length&&<label className="forge-control"><span>Original Dockerfile</span><select aria-label="Original Dockerfile" value={dockerPath} onChange={e=>{setDockerPath(e.target.value);setReport(undefined);}}>{dockerfiles.map(file=><option key={file.path}>{file.path}</option>)}</select></label>}
              {!!repo.paths.length&&<details className="forge-build-context"><summary>Build context</summary>
                <label className="forge-control"><span>Folder relative to repository root</span><input value={context} onChange={e=>{setContext(e.target.value);setReport(undefined);}} placeholder="."/></label>
              </details>}
            </section>
            <section className="forge-panel forge-paste-panel">
              <header className="forge-panel-heading"><div><span className="forge-tool-icon"><FileCode2 size={18}/></span><div><h3>Paste evidence</h3><p>Build output, application logs, or Dockerfile</p></div></div></header>
              <nav className="forge-file-tabs" aria-label="Paste evidence type">{["Logs","Dockerfile"].map(tab=><button type="button" key={tab} aria-current={pane===tab?"page":undefined} onClick={()=>setPane(tab)}>{tab}</button>)}</nav>
              {pane==="Logs"?<textarea aria-label="Paste build or runtime logs" maxLength={pasteLimit} value={logPaste}
                placeholder={logFiles.length ? `${logFiles.length} log file${logFiles.length===1?"":"s"} attached. Paste more here if needed.` : "Paste the command output around the first error…"}
                onChange={e=>{setLogPaste(e.target.value);setReport(undefined);}}/>:
                <textarea aria-label="Paste Dockerfile" maxLength={pasteLimit} value={dockerPaste}
                  placeholder={dockerPath ? `Using ${dockerPath}. Paste here to analyze a different original.` : "FROM …"}
                  onChange={e=>{setDockerPaste(e.target.value);setReport(undefined);}}/>}
              <div className="forge-input-meta"><span>{pane==="Logs"?`${logFiles.length} log files attached`:dockerPaste.trim()?"Using pasted Dockerfile":dockerPath||"No Dockerfile selected"}</span></div>
            </section>
          </div>
          {challenge&&<section className="forge-question">
            <div><span className="forge-kicker"><Trophy size={15}/> {challenge.level} challenge</span><h3>{challenge.question}</h3></div>
            <div className="forge-answers">{challenge.choices.map((answer,i)=><button type="button" key={answer} aria-pressed={choice===i} onClick={()=>{setChoice(i);setReport(undefined);}}>{answer}</button>)}</div>
            {challenge.hints.slice(0,hints).map(hint=><p key={hint}>{hint}</p>)}
            {hints<challenge.hints.length&&<button type="button" className="forge-quiet" onClick={()=>setHints(hints+1)}><CircleHelp size={15}/> Reveal hint</button>}
            {report&&choice!==undefined&&<p role="status">{choice===challenge.answer?"Correct. Review how the repair addresses the failure.":"Try another answer or use the diagnosis to review the evidence."}</p>}
          </section>}
          {error&&<p className="forge-error" role="alert">{error}</p>}
          <div className="forge-submit">
            <span><LockKeyhole size={15}/> AgentForge reads the files and logs you provide. It does not run your repository.</span>
            <button type="submit" className="forge-primary" disabled={!hasInput||busy}><Zap size={17}/> {challenge?"Reveal diagnosis":"Analyze build"} <ArrowRight size={17}/></button>
          </div>
        </form>
      </section>

      {report&&<div className="forge-workspace forge-workspace-report"><DiagnosisReport report={report} key={resultVersion.current}/></div>}

      <section className="forge-challenges" id="challenges" aria-labelledby="forge-challenge-title">
        <div className="forge-challenge-inner forge-reveal">
          <header className="forge-section-heading">
            <div><span className="forge-kicker"><Trophy size={15}/> PRACTICE MODE</span><h2 id="forge-challenge-title">Train your debugging instincts.</h2>
            <p>Choose a broken build, make a diagnosis, then compare your reasoning with the repair.</p></div>
            <div className="forge-progress-score"><Trophy size={19}/><div><strong>{mastered.length}/{challenges.length} mastered</strong><small>{mastered.length*100} XP earned</small></div></div>
          </header>
          <div className="forge-challenge-grid">
            {challenges.map((item,i)=><button key={item.id} type="button" className="forge-challenge-card" onClick={()=>loadChallenge(item)} disabled={busy}>
              <span className="forge-challenge-card-top"><span className="forge-tool-icon">{mastered.includes(item.id)?<Check size={18}/>:i===2?<Layers3 size={18}/>:i===3?<Terminal size={18}/>:<Code2 size={18}/>}</span><small>{item.level}</small></span>
              <strong>{item.title}</strong>
              <span>{item.summary}</span>
              <span className="forge-card-action">{mastered.includes(item.id)?"Practice again":"Start challenge"}<ArrowRight size={17}/></span>
            </button>)}
          </div>
        </div>
      </section>
    </main>
    <footer className="forge-footer"><span>AgentForge · Evidence-based build diagnosis</span><a href="/lab">Explore ten MCP reliability cases <ArrowRight size={15}/></a></footer>
  </div>;
}

function HeroExample() {
  return <div className="forge-hero-visual" aria-label="Example evidence and Dockerfile repair">
    <div className="forge-visual-glow"/>
    <div className="forge-terminal">
      <div className="forge-terminal-bar"><span className="forge-window-controls"><i/><i/><i/></span><span><Terminal size={14}/> build.log</span><span className="forge-terminal-status">FAILED</span></div>
      <div className="forge-terminal-body">
        <div className="forge-terminal-command"><span>$</span> docker build -t checkout .</div>
        <div className="forge-terminal-muted">[4/5] RUN npm ci</div>
        <div className="forge-terminal-error">npm error code EUSAGE</div>
        <div>npm ci requires an existing lockfile.</div>
      </div>
      <div className="forge-terminal-result"><span><Zap size={15}/> Evidence matched</span><strong>Lockfile missing at install time</strong></div>
    </div>
    <div className="forge-preview-patch">
      <div><FileCode2 size={16}/><span>Dockerfile.fixed</span><span className="forge-preview-badge">PROPOSED</span></div>
      <code><span>− RUN npm ci</span><span>+ RUN npm install --package-lock=false</span></code>
    </div>
  </div>;
}
