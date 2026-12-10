"use client";

import { useState } from "react";
import { BookOpen, CheckCircle2, ChevronDown, Download, FileCode2, FileDiff, Terminal } from "lucide-react";
import { redact } from "../../lib/diagnose/logs";
import { reportMarkdown } from "../../lib/diagnose/analyze";
import type { Report } from "../../lib/diagnose/types";

export function downloadText(name: string, content: string, type="text/plain") {
  const url=URL.createObjectURL(new Blob([content], { type }));
  const link=document.createElement("a");
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function DiagnosisReport({ report }: { report: Report }) {
  return <section className="forge-results forge-reveal" id="report" aria-labelledby="report-heading" tabIndex={-1}>
    <header className="forge-section-heading">
      <div><span className="forge-kicker"><CheckCircle2 size={15}/> Diagnosis complete</span><h2 id="report-heading">{report.signals[0]?.title ?? "Review the strongest signals."}</h2>
      <p>{report.signals.length ? `${report.signals.length} finding${report.signals.length === 1 ? "" : "s"} across ${report.counts.lines} log lines.` : "The current evidence does not establish a specific Dockerfile defect."}</p></div>
      <button type="button" className="forge-secondary" onClick={()=>downloadText("agentforge-diagnosis.md",reportMarkdown(report))}><Download size={16}/> Download report</button>
    </header>
    <div className="forge-results-grid">
      <div className="forge-result-stack">
        {report.signals.length?report.signals.map((signal,index)=><details className="forge-panel forge-finding" key={signal.id} open={index===0?true:undefined}>
          <summary><span><small>{signal.confidence}</small><strong>{signal.title}</strong></span><ChevronDown size={18}/></summary>
          <div className="forge-finding-copy"><p>{signal.explanation}</p>
          <h3><Terminal size={15}/> Evidence</h3>
          {signal.evidence.map(row=><div className="forge-logline" key={`${row.source}-${row.number}`}><span>{row.source}:{row.number}</span><code>{row.text}</code></div>)}
          <h3><BookOpen size={15}/> How to verify</h3><p>{signal.verify}</p></div>
        </details>):<section className="forge-panel forge-finding-copy">
          <h3>Log signals</h3>
          <p>{report.counts.errors} errors · {report.counts.warnings} warnings</p>
          {report.highlights.map(row=><div className="forge-logline" key={`${row.source}-${row.number}`}><span>{row.source}:{row.number}</span><code>{row.text}</code></div>)}
          {!report.highlights.length&&<p>Add log output to trace a failed build or runtime step.</p>}
        </section>}
        {report.notes.length>0&&<div className="forge-analysis-notes">{report.notes.map((note,index)=><p key={index}>{note}</p>)}</div>}
      </div>
      <div className="forge-result-stack">
        <FileReview report={report}/>
        <div className="forge-panel forge-finding-copy"><h3><Terminal size={16}/> Validate the repair</h3><p>{report.verification}</p></div>
      </div>
    </div>
  </section>;
}

function FileReview({ report }: { report:Report }) {
  const [view,setView]=useState(report.edits.length?"Changes":report.proposal?"Proposed":"Original");
  const tabs = [
    ...(report.edits.length?["Changes"]:[]),
    ...(report.original?["Original"]:[]),
    ...(report.proposal?["Proposed"]:[]),
  ];
  const content=view==="Original"?report.original?.text:report.proposal;
  return <section className="forge-panel forge-file-review">
    <header className="forge-panel-heading"><div><span className="forge-tool-icon"><FileDiff size={18}/></span><div><h3>Dockerfile review</h3><p>{report.generated?"Generated starting point":report.original?.path??"Dockerfile required for a patch"}</p></div></div></header>
    {tabs.length?<>
      <nav className="forge-file-tabs" aria-label="Dockerfile versions">{tabs.map(tab=><button type="button" key={tab} aria-current={view===tab?"page":undefined} onClick={()=>setView(tab)}>{tab}</button>)}</nav>
      <div className="forge-file-content">
        {view==="Changes"?report.edits.map(edit=><div className="forge-diff" key={edit.at}>
          <strong>{edit.summary}</strong>
          <pre>{redact(report.original?.text.slice(edit.at,edit.end)??"").trimEnd().split("\n").map((line,i)=><span className="forge-diff-remove" key={i}>− {line}</span>)}
          {redact(edit.replacement).trimEnd().split("\n").map((line,i)=><span className="forge-diff-add" key={i}>+ {line}</span>)}</pre>
        </div>):<pre>{redact(content??"")}</pre>}
      </div>
      <div className="forge-file-actions">
        {report.original&&<button type="button" className="forge-secondary" onClick={()=>downloadText("Dockerfile.original",report.original!.text)}><Download size={15}/> Original</button>}
        {report.proposal&&<button type="button" className="forge-primary" onClick={()=>downloadText(report.generated?"Dockerfile.suggested":"Dockerfile.fixed",report.proposal!)}><Download size={15}/> {report.generated?"Suggested Dockerfile":"Fixed Dockerfile"}</button>}
      </div>
    </>:<p className="forge-file-empty"><FileCode2 size={18}/> Add your Dockerfile to compare it with a proposed repair.</p>}
  </section>;
}
