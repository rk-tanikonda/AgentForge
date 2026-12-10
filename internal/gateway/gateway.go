package gateway

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"agentforge/internal/core"
	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type Gateway struct {
	Fixture  *core.LabFixture
	Hosts    []string
	Commands map[string][]string
	Key      string
}

type Catalog struct {
	Protocol  string          `json:"protocol"`
	Tools     []*mcp.Tool     `json:"tools"`
	Resources []*mcp.Resource `json:"resources"`
	Prompts   []*mcp.Prompt   `json:"prompts"`
}

func Validate(schema any, input any) error {
	raw, err := json.Marshal(schema)
	if err != nil {
		return err
	}
	var s jsonschema.Schema
	if err := json.Unmarshal(raw, &s); err != nil {
		return err
	}
	resolved, err := s.Resolve(nil)
	if err != nil {
		return err
	}
	return resolved.Validate(input)
}

func (g Gateway) ValidateServer(server core.Server) error {
	switch server.Transport {
	case "http":
		u, err := url.Parse(server.Endpoint)
		if err != nil || u.Scheme != "https" || u.User != nil || u.RawQuery != "" || u.Fragment != "" ||
			u.Hostname() == "" || (u.Port() != "" && u.Port() != "443") ||
			!slices.Contains(g.Hosts, strings.ToLower(u.Hostname())) {
			return errors.New("use an approved HTTPS MCP hostname on port 443, without URL credentials or query")
		}
	case "stdio":
		command := g.Commands[server.Endpoint]
		if len(command) == 0 || !filepath.IsAbs(command[0]) {
			return errors.New("select an operator-configured stdio profile")
		}
	case "sandbox":
		if !slices.Contains(Fixtures, server.Endpoint) {
			return errors.New("unknown sandbox server")
		}
	default:
		return errors.New("unknown transport")
	}
	return nil
}

var blocked = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("64:ff9b::/96"), netip.MustParsePrefix("2002::/16"),
}

func publicIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, prefix := range blocked {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

func (g Gateway) httpClient(token string) *http.Client {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	transport := &http.Transport{
		TLSHandshakeTimeout: 5 * time.Second, ResponseHeaderTimeout: 12 * time.Second,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil || !slices.Contains(g.Hosts, strings.ToLower(host)) || port != "443" {
				return nil, errors.New("MCP destination denied")
			}
			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
			if err != nil {
				return nil, err
			}
			for _, ip := range ips {
				if !publicIP(ip) {
					return nil, errors.New("MCP hostname resolves to a non-public address")
				}
			}
			for _, ip := range ips {
				conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if err == nil {
					return conn, nil
				}
			}
			return nil, errors.New("MCP connection failed")
		},
	}
	return &http.Client{
		Transport:     bearerTransport{transport, token},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

type bearerTransport struct {
	base  http.RoundTripper
	token string
}

func (t bearerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	if t.token != "" {
		r.Header.Set("Authorization", "Bearer "+t.token)
	}
	response, err := t.base.RoundTrip(r)
	if err != nil {
		return nil, err
	}
	response.Body = &cappedBody{ReadCloser: response.Body, remaining: 4 << 20}
	return response, nil
}

// Limit protocol bodies even when the remote side omits Content-Length.
type cappedBody struct {
	io.ReadCloser
	remaining int
}

func (b *cappedBody) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if b.remaining == 0 {
		var extra [1]byte
		n, err := b.ReadCloser.Read(extra[:])
		if n > 0 {
			return 0, errors.New("MCP response exceeds 4 MiB")
		}
		return 0, err
	}
	n, err := b.ReadCloser.Read(p[:min(len(p), b.remaining)])
	b.remaining -= n
	return n, err
}

func (g Gateway) Connect(ctx context.Context, server core.Server) (*mcp.ClientSession, error) {
	if err := g.ValidateServer(server); err != nil {
		return nil, err
	}
	var transport mcp.Transport
	switch server.Transport {
	case "sandbox":
		clientSide, serverSide := mcp.NewInMemoryTransports()
		go func() { _ = sandbox(server.Endpoint, g.Fixture).Run(ctx, serverSide) }()
		transport = clientSide
	case "stdio":
		args := g.Commands[server.Endpoint]
		cmd := exec.CommandContext(ctx, args[0], args[1:]...)
		cmd.Env = []string{"LANG=C.UTF-8"}
		transport = &mcp.CommandTransport{Command: cmd}
	case "http":
		token, err := g.open(server.Secret)
		if err != nil {
			return nil, err
		}
		transport = &mcp.StreamableClientTransport{
			Endpoint: server.Endpoint, HTTPClient: g.httpClient(token), MaxRetries: -1, DisableStandaloneSSE: true,
		}
	}
	return mcp.NewClient(&mcp.Implementation{Name: "agentforge", Version: "0.1.0"}, nil).Connect(ctx, transport, nil)
}

func Discover(ctx context.Context, session *mcp.ClientSession) (Catalog, error) {
	init := session.InitializeResult()
	result := Catalog{Protocol: init.ProtocolVersion, Tools: []*mcp.Tool{}, Resources: []*mcp.Resource{}, Prompts: []*mcp.Prompt{}}
	if init.Capabilities == nil {
		return result, nil
	}
	if init.Capabilities.Tools != nil {
		for tool, err := range session.Tools(ctx, nil) {
			if err != nil {
				return result, err
			}
			result.Tools = append(result.Tools, tool)
			if len(result.Tools) >= 128 {
				break
			}
		}
	}
	if init.Capabilities.Resources != nil {
		for value, err := range session.Resources(ctx, nil) {
			if err != nil {
				return result, err
			}
			result.Resources = append(result.Resources, value)
			if len(result.Resources) >= 128 {
				break
			}
		}
	}
	if init.Capabilities.Prompts != nil {
		for value, err := range session.Prompts(ctx, nil) {
			if err != nil {
				return result, err
			}
			result.Prompts = append(result.Prompts, value)
			if len(result.Prompts) >= 128 {
				break
			}
		}
	}
	return result, session.Ping(ctx, nil)
}

func ReadAllowed(server core.Server, name string) bool {
	if server.Transport == "sandbox" {
		return name != "close_incident" && slices.Contains(readTools[server.Endpoint], name)
	}
	return slices.Contains(server.TrustedReadTools, name)
}

func Invoke(ctx context.Context, session *mcp.ClientSession, tool *mcp.Tool, args map[string]any) (any, error) {
	if err := Validate(tool.InputSchema, args); err != nil {
		return nil, errors.New("input does not match the MCP tool schema")
	}
	res, err := session.CallTool(ctx, &mcp.CallToolParams{Name: tool.Name, Arguments: args})
	if err != nil {
		return nil, err
	}
	if res.IsError {
		return nil, errors.New("MCP server reported a tool error")
	}
	if res.StructuredContent != nil {
		if tool.OutputSchema != nil {
			if err := Validate(tool.OutputSchema, res.StructuredContent); err != nil {
				return nil, errors.New("MCP response does not match the tool schema")
			}
		}
		return res.StructuredContent, nil
	}
	if tool.OutputSchema != nil {
		return nil, errors.New("MCP response is missing required structured content")
	}
	return res.Content, nil
}

func (g Gateway) cipher() (cipher.AEAD, error) {
	if len(g.Key) < 32 {
		return nil, errors.New("set AGENTFORGE_SECRET_KEY to at least 32 random characters before storing credentials")
	}
	sum := sha256.Sum256([]byte(g.Key))
	block, err := aes.NewCipher(sum[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (g Gateway) Seal(value string) (string, error) {
	if value == "" {
		return "", nil
	}
	a, err := g.cipher()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, a.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return base64.RawStdEncoding.EncodeToString(a.Seal(nonce, nonce, []byte(value), nil)), nil
}

func (g Gateway) open(value string) (string, error) {
	if value == "" {
		return "", nil
	}
	a, err := g.cipher()
	if err != nil {
		return "", err
	}
	data, err := base64.RawStdEncoding.DecodeString(value)
	if err != nil || len(data) < a.NonceSize() {
		return "", fmt.Errorf("invalid encrypted MCP credential")
	}
	plain, err := a.Open(nil, data[:a.NonceSize()], data[a.NonceSize():], nil)
	return string(plain), err
}
