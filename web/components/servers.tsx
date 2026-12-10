"use client";

import { useState, type FormEvent } from "react";
import { Cable, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { api, commaList } from "./client";
import type { Catalog, ProjectView, Server, Tool } from "./types";
import { Badge, Button, Code, Empty, ErrorBox, Field, Heading, Loading } from "./ui";

export function Servers({ project, owner, canWrite, changed }: { project:ProjectView; owner:boolean; canWrite:boolean; changed:()=>void }) {
  const [selected,setSelected]=useState("");
  const [catalog,setCatalog]=useState<Catalog>();
  const [picked,setPicked]=useState<Tool>();
  const [output,setOutput]=useState<unknown>();
  const [error,setError]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  const [form,setForm]=useState(false);
  const [transport,setTransport]=useState("http");
  const [args,setArgs]=useState('{\n  "service": "checkout"\n}');
  const current=project.servers.find(s=>s.id===selected);
  const path=`/projects/${project.project.id}/servers`;
  async function request(fn:()=>Promise<void>) {
    setBusy(true);setError(undefined);
    try {await fn();}catch(e){setError(e);}finally{setBusy(false);}
  }
  function register(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();const data=new FormData(e.currentTarget);
    void request(async()=>{
      const server=await api<Server>(path,"POST",{name:data.get("name"),transport,endpoint:data.get("endpoint"),secret:data.get("secret")||"",trustedReadTools:commaList(String(data.get("read")??""))});
      changed();setForm(false);setCatalog(undefined);setPicked(undefined);setOutput(undefined);setSelected(server.id);
    });
  }
  function discover() {
    setPicked(undefined);setOutput(undefined);setCatalog(undefined);
    void request(async()=>{try {setCatalog(await api<Catalog>(`${path}/${selected}/discover`,"POST"));}finally{changed();}});
  }
  return <><Heading title="MCP servers" detail="Register connections, discover protocol capabilities, and invoke permitted tools."
    action={owner&&<Button variant="primary" onClick={()=>{setForm(!form);setError(undefined);}}><Plus size={16}/>{form?"Close registration":"Register server"}</Button>}/>
    {form&&<form className="panel form-panel" onSubmit={register}>
      <div className="form-grid"><Field label="Server name"><input name="name" required maxLength={100}/></Field><Field label="Transport"><select value={transport} onChange={e=>setTransport(e.target.value)}><option value="http">Streamable HTTP</option><option value="stdio">Operator stdio profile</option><option value="sandbox">Built-in sandbox fixture</option></select></Field>
      {transport==="stdio"?<Field label="Operator profile"><select name="endpoint" required><option value="">Choose profile</option>{project.profiles.map(p=><option key={p}>{p}</option>)}</select></Field>:
        transport==="sandbox"?<Field label="Fixture"><select name="endpoint">{["Repository","Database","Messaging","Monitoring","Incidents"].map(p=><option key={p}>{p}</option>)}</select></Field>:
        <Field label="Approved HTTPS MCP URL"><input name="endpoint" type="url" placeholder="https://tools.example.com/mcp" required/></Field>}
      {transport==="http"&&<Field label="Bearer credential"><input name="secret" type="password" autoComplete="new-password"/></Field>}
      {transport!=="sandbox"&&<Field label="Verified read-only tool names"><input name="read" placeholder="list_records,get_record"/></Field>}</div>
      <div className="form-actions"><Button type="submit" variant="primary" disabled={busy}>Register connection</Button></div>
    </form>}
    <ErrorBox error={error}/>
    <div className="split">
      <section className="panel"><header className="panel-head"><div><h2>Registry</h2><p>{project.servers.length} registered connections</p></div></header>
      <div className="list-options">{project.servers.map(s=><button type="button" className={selected===s.id?"chosen":""} disabled={busy} key={s.id} onClick={()=>{setSelected(s.id);setCatalog(undefined);setPicked(undefined);setOutput(undefined);setError(undefined);}}>
        <span className="connection-icon"><Cable size={16}/></span><span><strong>{s.name}</strong><small>{s.transport}</small></span><Badge tone={s.health==="healthy"?"green":s.health==="offline"?"red":"neutral"}>{s.health??"Unchecked"}</Badge></button>)}</div>
      </section>
      <section className="panel inspector">
        {!current?<Empty title="Choose a connection" detail="Select an MCP server to discover its tools, prompts, and resources."/>:<>
          <header className="panel-head"><div><h2>{current.name}</h2><p className="mono">{current.endpoint}</p></div><div className="heading-actions">
          {canWrite&&<Button onClick={discover} disabled={busy}><RefreshCw size={15}/> Discover</Button>}
          {owner&&<Button variant="ghost" aria-label="Remove server" disabled={busy} onClick={()=>{if(window.confirm(`Remove ${current.name} from this project?`))void request(async()=>{await api(`${path}/${selected}`,"DELETE");setSelected("");setCatalog(undefined);changed();});}}><Trash2 size={16}/></Button>}
          </div></header>
          {busy&&!catalog&&<Loading label="Checking MCP connection…"/>}
          {catalog&&<div className="inspector-body"><Badge tone="violet">MCP {catalog.protocol}</Badge>
            <h3>Tools</h3><div className="chip-row">{catalog.tools.map(t=><Button key={t.name} variant={picked?.name===t.name?"primary":"outline"} onClick={()=>{setPicked(t);setOutput(undefined);}}>{t.name}</Button>)}</div>
            <h3>Resources</h3><div className="chip-row">{catalog.resources.length?catalog.resources.map(r=><Badge key={r.uri}>{r.uri}</Badge>):<span className="muted">None advertised</span>}</div>
            <h3>Prompts</h3><div className="chip-row">{catalog.prompts.length?catalog.prompts.map(p=><Badge key={p.name}>{p.name}</Badge>):<span className="muted">None advertised</span>}</div>
            {picked&&<div className="tool-detail"><h3>{picked.name}</h3><p className="muted">{picked.description}</p><details className="details" open><summary>Tool schemas</summary><Code value={{input:picked.inputSchema,output:picked.outputSchema}}/></details>
            <Field label="Arguments (JSON)"><textarea rows={4} className="mono" value={args} onChange={e=>setArgs(e.target.value)}/></Field>
            {canWrite&&<Button variant="primary" disabled={busy} onClick={()=>void request(async()=>setOutput(await api(`${path}/${selected}/invoke`,"POST",{tool:picked.name,arguments:JSON.parse(args)})))}><Play size={14}/> Invoke tool</Button>}
            {output!==undefined&&<Code value={output}/>}</div>}
          </div>}
        </>}
      </section>
    </div></>;
}
