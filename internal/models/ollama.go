package models

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type ollamaCall struct {
	Function struct {
		Name      string         `json:"name"`
		Arguments map[string]any `json:"arguments"`
	} `json:"function"`
}

func ollama(ctx context.Context, model string, messages []Message, tools []Tool, maxTokens int) (Result, error) {
	base := os.Getenv("OLLAMA_BASE_URL")
	if base == "" {
		base = "http://127.0.0.1:11434"
	}
	base = strings.TrimSuffix(strings.TrimRight(base, "/"), "/v1")
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return Result{}, errors.New("the configured Ollama base URL is invalid")
	}
	history := make([]map[string]any, 0, len(messages))
	names := make(map[string]string)
	for _, message := range messages {
		entry := map[string]any{"role": message.Role, "content": message.Text}
		if message.CallID != "" {
			entry["tool_name"] = names[message.CallID]
		}
		if len(message.Calls) > 0 {
			calls := make([]ollamaCall, 0, len(message.Calls))
			for _, call := range message.Calls {
				var f ollamaCall
				f.Function.Name, f.Function.Arguments = call.Name, call.Input
				if f.Function.Arguments == nil {
					f.Function.Arguments = map[string]any{}
				}
				calls = append(calls, f)
				names[call.ID] = call.Name
			}
			entry["tool_calls"] = calls
		}
		history = append(history, entry)
	}
	contextLength := 4096
	if n, err := strconv.Atoi(os.Getenv("AGENTFORGE_OLLAMA_CONTEXT")); err == nil && n >= 2048 && n <= 131072 {
		contextLength = n
	}
	payload := map[string]any{"model": model, "messages": history, "stream": false, "think": false,
		"options": map[string]int{"num_ctx": contextLength, "num_predict": min(maxTokens, 768)}}
	if len(tools) > 0 {
		list := make([]map[string]any, 0, len(tools))
		for _, tool := range tools {
			list = append(list, map[string]any{"type": "function", "function": map[string]any{"name": tool.Name, "description": tool.Description, "parameters": tool.Schema}})
		}
		payload["tools"] = list
	}
	var data struct {
		Model   string
		Message struct {
			Content string
			Calls   []ollamaCall `json:"tool_calls"`
		}
		Input  int `json:"prompt_eval_count"`
		Cached int `json:"prompt_eval_cached_count"`
		Output int `json:"eval_count"`
	}
	id, err := request(ctx, base+"/api/chat", "ollama", payload, &data)
	if err != nil {
		return Result{RequestID: id}, err
	}
	res := Result{Text: data.Message.Content, Input: data.Input + data.Cached, Output: data.Output, Version: data.Model, RequestID: id}
	for index, call := range data.Message.Calls {
		res.Calls = append(res.Calls, Call{ID: fmt.Sprintf("ollama_%d_%d", len(messages), index), Name: call.Function.Name, Input: call.Function.Arguments})
	}
	return res, nil
}
