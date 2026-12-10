import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge, Button, Empty, ErrorBox, Status } from "../components/ui";
import { RunTable } from "../components/overview";
import type { Run } from "../components/types";

test("failed execution uses a visible semantic status", () => {
  const html = renderToStaticMarkup(<Status status="failed" />);
  assert.match(html, /tone-red/);
  assert.match(html, />failed<\/span>/);
});
test("button defaults to a non-submit type and exposes disabled state", () => {
  const html = renderToStaticMarkup(<Button disabled variant="primary">Start</Button>);
  assert.match(html, /type="button"/);
  assert.match(html, /disabled=""/);
});
test("empty execution view gives a recoverable next action", () => {
  const html = renderToStaticMarkup(<RunTable runs={[]} open={() => {}} />);
  assert.match(html, /No executions yet/);
  assert.match(html, /Run a scenario/);
});
test("table renders recorded data without turning it into HTML", () => {
  const r:Run={id:"abcdefgh1234",status:"succeeded",config:{provider:"simulator",model:"<img src=x>"},
    created:"2026-12-10T00:00:00Z",durationMs:1100, inputTokens:0,outputTokens:0,events:[],checks:[]};
  const html=renderToStaticMarkup(<RunTable runs={[r]} open={()=>{}}/>);
  assert.match(html,/&lt;img src=x&gt;/);
  assert.match(html,/Open execution abcdefgh/);
});
test("error and empty states include visible labels", () => {
  assert.match(renderToStaticMarkup(<ErrorBox error={new Error("MCP connection failed")} />), /role="alert"/);
  assert.match(renderToStaticMarkup(<Empty title="Empty" detail="Try a run" />), /Try a run/);
  assert.match(renderToStaticMarkup(<Badge tone="amber">Fault</Badge>), /Fault/);
});
