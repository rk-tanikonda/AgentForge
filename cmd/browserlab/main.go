//go:build js && wasm

package main

import (
	"context"
	"encoding/json"
	"syscall/js"

	"agentforge/internal/core"
	"agentforge/internal/engine"
)

func main() {
	run := js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) != 3 {
			return nil
		}
		id, baseline, emit := args[0].String(), args[1].Bool(), args[2]
		go func() {
			send := func(kind string, value any) {
				encoded, err := json.Marshal(value)
				if err == nil {
					emit.Invoke(kind, string(encoded))
				}
			}
			result, err := engine.RunLab(context.Background(), id, engine.LabOptions{Baseline: baseline}, func(event core.Event) {
				if event.Kind != "catalog" && event.Kind != "snapshot" {
					send("event", event)
				}
			})
			if err != nil {
				send("error", err.Error())
				return
			}
			send("result", result)
		}()
		return nil
	})
	defer run.Release()
	js.Global().Set("agentForgeRun", run)
	select {}
}
