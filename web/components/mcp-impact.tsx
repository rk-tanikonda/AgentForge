"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Cable, GitCompareArrows } from "lucide-react";
import { api, baseConfig, date, label, providerLabels, terminal, time } from "./client";
import type { Check, ExperimentArm, ExperimentResult, ExperimentSummary, ProjectView } from "./types";
import { Badge, Button, Empty, ErrorBox, Field, Heading, Loading, ProviderSelect, Status } from "./ui";

function finished(comparison: ExperimentSummary) {
  return terminal(comparison.baselineStatus) && terminal(comparison.connectedStatus);
}

function isAnswerCheck(check: Check) {
  return ["exact", "contains", "json_schema", "rubric"].includes(check.kind);
}

function score(checks: Check[]) {
  return checks.length ? `${checks.filter(check => check.passed).length}/${checks.length} passed` : "—";
}

function ResultCard({ name, arm, open }: { name: string; arm: ExperimentArm; open: (id: string) => void }) {
  const checks = arm.checks ?? [];
  return <section className="panel impact-result" aria-label={name}>
    <header className="panel-head">
      <div><h2>{name}</h2>{arm.modelVersion && <p>{arm.modelVersion}</p>}</div>
      <Status status={arm.status}/>
    </header>
    <ul className="plain-list">
      <li>Answer checks <strong>{score(checks.filter(isAnswerCheck))}</strong></li>
      <li>Execution and tool checks <strong>{score(checks.filter(check => !isAnswerCheck(check)))}</strong></li>
      <li>MCP responses <strong>{arm.toolResponses} of {arm.toolRequests} requests</strong></li>
      <li>Latency <strong>{arm.durationMs ? time(arm.durationMs) : "—"}</strong></li>
      <li>Provider tokens <strong>{arm.tokens || "—"}</strong></li>
      {arm.costUsd != null && <li>Estimated cost <strong>${arm.costUsd.toFixed(5)}</strong></li>}
    </ul>
    <div className="impact-output">
      <h3>Model output</h3>
      {arm.output ? <div className="report-text">{arm.output}</div> :
        arm.error ? <ErrorBox error={arm.error}/> : <p>Output appears when the run finishes.</p>}
      {checks.length > 0 && <details className="details">
        <summary>View individual checks</summary>
        <ul className="impact-checks">
          {checks.map((check, index) => <li key={index}>
            <span>{label(check.kind)}{check.value && <small>{check.value}</small>}</span>
            <Badge tone={check.passed ? "green" : "red"}>{check.passed ? "Passed" : "Failed"}</Badge>
          </li>)}
        </ul>
      </details>}
      <Button onClick={() => open(arm.id)}>Inspect trace <ArrowRight size={15}/></Button>
    </div>
  </section>;
}

export function MCPImpact({ project, experimentID, select, open, canWrite, changed }: {
  project: ProjectView;
  experimentID?: string;
  select: (id: string) => void;
  open: (id: string) => void;
  canWrite: boolean;
  changed: () => void;
}) {
  const [scenarioID, setScenarioID] = useState(project.scenarios[0]?.id ?? "");
  const [provider, setProvider] = useState("simulator");
  const [model, setModel] = useState(baseConfig.model);
  const [serverIDs, setServerIDs] = useState(project.servers.filter(server => server.transport === "sandbox").map(server => server.id));
  const [task, setTask] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const request = useRef<{ input: string; key: string } | null>(null);
  const client = useQueryClient();
  const path = `/projects/${project.project.id}/experiments`;
  const historyKey = ["experiments", project.project.id];
  const history = useQuery({
    queryKey: historyKey,
    queryFn: () => api<ExperimentSummary[]>(path),
    refetchInterval: query => query.state.data?.some(value => !finished(value)) ? 2500 : false,
  });
  const details = useQuery({
    queryKey: ["experiment", project.project.id, experimentID],
    queryFn: () => api<ExperimentResult>(`${path}/${experimentID}`),
    enabled: !!experimentID,
    refetchInterval: query => query.state.data && !finished(query.state.data) ? 850 : false,
  });
  const complete = !!details.data && finished(details.data);

  useEffect(() => {
    if (!complete) return;
    void client.invalidateQueries({ queryKey: ["experiments", project.project.id] });
    void client.invalidateQueries({ queryKey: ["runs", project.project.id] });
    void client.invalidateQueries({ queryKey: ["usage", project.project.id] });
  }, [client, complete, experimentID, project.project.id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const payload = { ...baseConfig, scenarioId: scenarioID, provider, model, serverIds: serverIDs, task };
    const input = JSON.stringify(payload);
    try {
      if (request.current?.input !== input) request.current = { input, key: crypto.randomUUID() };
      const result = await api<ExperimentSummary>(path, "POST", payload, request.current.key);
      request.current = null;
      void history.refetch();
      changed();
      select(result.id);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  const selectedScenario = project.scenarios.find(scenario => scenario.id === scenarioID);
  return <>
    <Heading title="MCP impact" detail="Run the same model and task twice. Measure what connected tools add to the answer."/>
    <ErrorBox error={error ?? details.error ?? history.error}/>
    {canWrite && <form className="panel form-panel" onSubmit={submit}>
      <div className="form-title">
        <span className="stat-icon lavender"><GitCompareArrows size={18}/></span>
        <div><h2>Compare with a model-only baseline</h2><p>Both runs share the task, model settings, assertions, and fault rules. Only one receives MCP tools.</p></div>
      </div>
      <div className="form-grid">
        <Field label="Scenario"><select value={scenarioID} onChange={event => { setScenarioID(event.target.value); setTask(""); }} required>
          {project.scenarios.map(scenario => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
        </select></Field>
        <ProviderSelect providers={project.providers} value={provider} onChange={value => {
          setProvider(value);
          setModel(value === "simulator" ? baseConfig.model : "");
        }}/>
        <Field label="Model name"><input value={model} onChange={event => setModel(event.target.value)} required/></Field>
        {provider !== "simulator" && <Field label="Task override"><input value={task} onChange={event => setTask(event.target.value)} placeholder={selectedScenario?.task}/></Field>}
      </div>
      <fieldset>
        <legend>MCP connections</legend>
        <div className="check-grid">{project.servers.map(server => <label key={server.id}>
          <input type="checkbox" checked={serverIDs.includes(server.id)} onChange={event => {
            setServerIDs(ids => event.target.checked ? [...ids, server.id] : ids.filter(id => id !== server.id));
          }}/>{server.name}
        </label>)}</div>
      </fieldset>
      {provider === "simulator" && <p className="muted">The fixture simulator follows the checkout playbook. Select a live provider to evaluate actual model behavior.</p>}
      <div className="form-actions">
        <Button type="submit" variant="primary" disabled={busy || !serverIDs.length}><Cable size={16}/>{busy ? "Starting…" : "Run MCP comparison"}</Button>
      </div>
    </form>}

    {details.isLoading && <Loading label="Loading comparison…"/>}
    {details.data && <div className="impact-results">
      <header className="panel-head impact-heading">
        <div><h2>{details.data.scenario}</h2><p>{providerLabels[details.data.provider]} · {details.data.model}</p></div>
        <Badge tone={complete ? "neutral" : "violet"}>{complete ? "Completed" : "In progress"}</Badge>
      </header>
      <div className="form-grid">
        <ResultCard name="With MCP" arm={details.data.connected} open={open}/>
        <ResultCard name="Model only" arm={details.data.baseline} open={open}/>
      </div>
    </div>}

    <section className="panel gap-top">
      <header className="panel-head"><div><h2>Comparison history</h2><p>Saved runs for this project</p></div></header>
      {history.data?.length ? <ul className="plain-list">
        {history.data.map(comparison => <li key={comparison.id}>
          <div><strong>{comparison.scenario}</strong><small>{comparison.model} · {date(comparison.created)}</small></div>
          <Button onClick={() => select(comparison.id)} aria-current={comparison.id === experimentID ? "true" : undefined}>
            View results <ArrowRight size={15}/>
          </Button>
        </li>)}
      </ul> : history.isLoading ? <Loading label="Loading comparisons…"/> :
        <Empty title="No comparisons yet" detail="Run a comparison to save the baseline and MCP results together."/>}
    </section>
  </>;
}
