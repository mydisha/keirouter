package connectors

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/mydisha/keirouter/backend/internal/core"
)

// TypeSafe connects to TypeSafe's own API, which serves System One models only.
type TypeSafe struct {
	id          string
	defaultBase string
}

// NewTypeSafe builds the TypeSafe connector.
func NewTypeSafe(id, defaultBaseURL string) *TypeSafe {
	return &TypeSafe{id: id, defaultBase: defaultBaseURL}
}

func (c *TypeSafe) ID() string            { return c.id }
func (c *TypeSafe) Dialect() core.Dialect { return core.DialectOpenAI }

// Chat is unsupported: System One models do not generate text.
func (c *TypeSafe) Chat(context.Context, *core.ChatRequest, core.Credentials) (*core.ChatResponse, error) {
	return nil, &core.ProviderError{Kind: core.ErrBadRequest, Provider: c.id, Message: "provider does not support chat"}
}

// Stream is unsupported.
func (c *TypeSafe) Stream(context.Context, *core.ChatRequest, core.Credentials, core.StreamConfig) (<-chan core.StreamChunk, error) {
	return nil, &core.ProviderError{Kind: core.ErrBadRequest, Provider: c.id, Message: "provider does not support streaming"}
}

func (c *TypeSafe) baseURL(creds core.Credentials) string {
	if creds.BaseURL != "" {
		return creds.BaseURL
	}
	return c.defaultBase
}

// Validate checks the key against GET /models.
func (c *TypeSafe) Validate(ctx context.Context, creds core.Credentials) error {
	_, err := doJSONMethod(ctx, http.MethodGet, c.id, "validate", joinURL(c.baseURL(creds), "models"), nil,
		map[string]string{"Authorization": bearer(creds.APIKey)})
	if err != nil {
		return fmt.Errorf("validation failed for %s: %w", c.id, err)
	}
	return nil
}

// SystemOne implements core.SystemOneConnector.
func (c *TypeSafe) SystemOne(ctx context.Context, req *core.SystemOneRequest, creds core.Credentials) (*core.SystemOneResponse, error) {
	return postSystemOne(ctx, c.id, joinURL(c.baseURL(creds), "systemone"), req,
		map[string]string{"Authorization": bearer(creds.APIKey)})
}

// SystemOne implements core.SystemOneConnector for OpenRouter, the only
// OpenAI-compatible provider known to serve the System One endpoint.
func (c *OpenAICompatible) SystemOne(ctx context.Context, req *core.SystemOneRequest, creds core.Credentials) (*core.SystemOneResponse, error) {
	if c.id != "openrouter" {
		return nil, &core.ProviderError{Kind: core.ErrBadRequest, Provider: c.id, Message: "provider does not support System One"}
	}
	headers, err := c.authHeaders(ctx, creds)
	if err != nil {
		return nil, err
	}
	return postSystemOne(ctx, c.id, c.endpointURL(creds, "systemone"), req, headers)
}

func postSystemOne(ctx context.Context, provider, url string, req *core.SystemOneRequest, headers map[string]string) (*core.SystemOneResponse, error) {
	body, err := json.Marshal(req)
	if err != nil {
		return nil, parseErr(provider, err)
	}
	raw, err := doJSON(ctx, provider, req.Model, url, body, headers)
	if err != nil {
		return nil, err
	}
	var parsed struct {
		Usage struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, parseErr(provider, err)
	}
	return &core.SystemOneResponse{Body: raw, InputTokens: parsed.Usage.InputTokens, OutputTokens: parsed.Usage.OutputTokens}, nil
}
