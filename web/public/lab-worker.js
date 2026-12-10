let initialized;

function initialize() {
  if (initialized) return initialized;
  initialized = (async () => {
    importScripts("/lab-runtime/wasm_exec.js");
    const go = new Go();
    const decompress = typeof DecompressionStream === "function";
    const response = await fetch(`/lab-runtime/agentforge.wasm${decompress ? ".gz" : ""}`);
    if (!response.ok) throw new Error("The AgentForge browser engine could not be loaded.");
    const bytes = decompress && response.body
      ? await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
      : await response.arrayBuffer();
    const module = await WebAssembly.instantiate(bytes, go.importObject);
    void go.run(module.instance).catch(error => postMessage({ kind: "error", text: String(error) }));
    if (typeof self.agentForgeRun !== "function") throw new Error("The browser engine did not start.");
  })();
  return initialized;
}

self.onmessage = async ({ data }) => {
  try {
    await initialize();
    for (const id of data.ids) {
      postMessage({ kind: "start", id });
      await new Promise((resolve, reject) => {
        self.agentForgeRun(id, data.baseline, (kind, encoded) => {
          const value = JSON.parse(encoded);
          if (kind === "error") reject(new Error(value));
          else postMessage({ kind, id, value });
          if (kind === "result") resolve();
        });
      });
    }
    postMessage({ kind: "done" });
  } catch (error) {
    postMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
  }
};
