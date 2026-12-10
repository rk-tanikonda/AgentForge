package models

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
)

type Call struct {
	ID      string
	Name    string
	Input   map[string]any
	Invalid bool
}

type Message struct {
	Role   string
	Text   string
	Calls  []Call
	CallID string
	Failed bool
}

type Tool struct {
	Name        string
	Description string
	Schema      any
}

type Result struct {
	Text      string
	Calls     []Call
	Input     int
	Output    int
	Version   string
	RequestID string
}

func Available(provider string) bool {
	switch provider {
	case "simulator", "ollama":
		return true
	case "openai":
		return os.Getenv("OPENAI_API_KEY") != ""
	case "anthropic":
		return os.Getenv("ANTHROPIC_API_KEY") != ""
	}
	return false
}

func Complete(ctx context.Context, provider, model string, messages []Message, tools []Tool, maxTokens int) (Result, error) {
	switch provider {
	case "openai":
		return chat(ctx, model, messages, tools, maxTokens)
	case "ollama":
		return ollama(ctx, model, messages, tools, maxTokens)
	case "anthropic":
		return anthropic(ctx, model, messages, tools, maxTokens)
	default:
		return Result{}, errors.New("unknown model provider")
	}
}

func request(ctx context.Context, endpoint, provider string, payload any, result any) (string, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	switch provider {
	case "openai":
		req.Header.Set("Authorization", "Bearer "+os.Getenv("OPENAI_API_KEY"))
	case "anthropic":
		req.Header.Set("x-api-key", os.Getenv("ANTHROPIC_API_KEY"))
		req.Header.Set("anthropic-version", "2023-06-01")
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("%s request failed: %w", provider, err)
	}
	defer response.Body.Close()
	requestID := response.Header.Get("x-request-id")
	if requestID == "" {
		requestID = response.Header.Get("request-id")
	}
	if response.StatusCode != http.StatusOK {
		return requestID, fmt.Errorf("%s returned HTTP %d", provider, response.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 2<<20)).Decode(result); err != nil {
		return requestID, errors.New("provider returned an invalid or oversized response")
	}
	return requestID, nil
}

type functionCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

func chat(ctx context.Context, model string, messages []Message, tools []Tool, maxTokens int) (Result, error) {
	base := "https://api.openai.com/v1"
	if os.Getenv("OPENAI_BASE_URL") != "" {
		base = os.Getenv("OPENAI_BASE_URL")
	}
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Scheme != "https" {
		return Result{}, errors.New("the configured model base URL is invalid")
	}
	history := make([]map[string]any, 0, len(messages))
	for _, message := range messages {
		m := map[string]any{"role": message.Role, "content": message.Text}
		if message.CallID != "" {
			m["tool_call_id"] = message.CallID
		}
		if len(message.Calls) > 0 {
			calls := make([]functionCall, 0, len(message.Calls))
			for _, call := range message.Calls {
				f := functionCall{ID: call.ID, Type: "function"}
				f.Function.Name = call.Name
				args, _ := json.Marshal(call.Input)
				f.Function.Arguments = string(args)
				calls = append(calls, f)
			}
			m["tool_calls"] = calls
		}
		history = append(history, m)
	}
	payload := map[string]any{"model": model, "messages": history}
	payload["max_completion_tokens"] = maxTokens
	if len(tools) > 0 {
		list := make([]map[string]any, 0, len(tools))
		for _, tool := range tools {
			list = append(list, map[string]any{"type": "function", "function": map[string]any{"name": tool.Name, "description": tool.Description, "parameters": tool.Schema}})
		}
		payload["tools"] = list
	}
	var res struct {
		Model   string
		Choices []struct {
			Message struct {
				Content   string
				ToolCalls []functionCall `json:"tool_calls"`
			}
		}
		Usage struct {
			Input  int `json:"prompt_tokens"`
			Output int `json:"completion_tokens"`
		}
	}
	requestID, err := request(ctx, strings.TrimRight(base, "/")+"/chat/completions", "openai", payload, &res)
	if err != nil {
		return Result{RequestID: requestID}, err
	}
	if len(res.Choices) == 0 {
		return Result{}, errors.New("provider returned no completion")
	}
	m := res.Choices[0].Message
	r := Result{Text: m.Content, Input: res.Usage.Input, Output: res.Usage.Output, Version: res.Model, RequestID: requestID}
	for i, c := range m.ToolCalls {
		if c.ID == "" {
			c.ID = fmt.Sprintf("call_%d_%d", len(messages), i)
		}
		var args map[string]any
		err := json.Unmarshal([]byte(c.Function.Arguments), &args)
		r.Calls = append(r.Calls, Call{ID: c.ID, Name: c.Function.Name, Input: args, Invalid: err != nil || args == nil})
	}
	return r, nil
}

type block struct {
	Type  string         `json:"type"`
	Text  string         `json:"text,omitempty"`
	ID    string         `json:"id,omitempty"`
	Name  string         `json:"name,omitempty"`
	Input map[string]any `json:"input,omitempty"`
}

func anthropic(ctx context.Context, model string, messages []Message, tools []Tool, maxTokens int) (Result, error) {
	var system string
	type turn struct {
		Role    string `json:"role"`
		Content []any  `json:"content"`
	}
	var history []turn
	appendBlocks := func(role string, blocks []any) {
		last := len(history) - 1
		if last >= 0 && history[last].Role == role {
			history[last].Content = append(history[last].Content, blocks...)
			return
		}
		history = append(history, turn{role, blocks})
	}
	for _, m := range messages {
		if m.Role == "system" {
			system = m.Text
			continue
		}
		if m.Role == "tool" {
			appendBlocks("user", []any{map[string]any{"type": "tool_result", "tool_use_id": m.CallID, "content": m.Text, "is_error": m.Failed}})
			continue
		}
		var blocks []any
		if m.Text != "" {
			blocks = append(blocks, block{Type: "text", Text: m.Text})
		}
		for _, call := range m.Calls {
			input := call.Input
			if input == nil {
				input = map[string]any{}
			}
			blocks = append(blocks, map[string]any{"type": "tool_use", "id": call.ID, "name": call.Name, "input": input})
		}
		appendBlocks(m.Role, blocks)
	}
	payload := map[string]any{"model": model, "system": system, "messages": history, "max_tokens": maxTokens}
	if len(tools) > 0 {
		var list []any
		for _, t := range tools {
			list = append(list, map[string]any{"name": t.Name, "description": t.Description, "input_schema": t.Schema})
		}
		payload["tools"] = list
	}
	var res struct {
		Model   string
		Content []block
		Usage   struct {
			Input  int `json:"input_tokens"`
			Output int `json:"output_tokens"`
		}
	}
	id, err := request(ctx, "https://api.anthropic.com/v1/messages", "anthropic", payload, &res)
	if err != nil {
		return Result{RequestID: id}, err
	}
	r := Result{Version: res.Model, Input: res.Usage.Input, Output: res.Usage.Output, RequestID: id}
	for _, b := range res.Content {
		switch b.Type {
		case "text":
			r.Text += b.Text
		case "tool_use":
			r.Calls = append(r.Calls, Call{ID: b.ID, Name: b.Name, Input: b.Input})
		}
	}
	return r, nil
}
