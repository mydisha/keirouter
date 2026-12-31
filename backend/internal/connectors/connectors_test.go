package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/mydisha/keirouter/backend/internal/core"
	"github.com/stretchr/testify/require"
)

func textReq(model string, stream bool) *core.ChatRequest {
	return &core.ChatRequest{
		Model:  model,
		Stream: stream,
		Messages: []core.Message{
			{Role: core.RoleUser, Content: []core.ContentPart{{Type: core.PartText, Text: "hello"}}},
		},
	}
}

func TestOpenAICompatible_Chat(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "/chat/completions", r.URL.Path)
		require.Equal(t, "Bearer sk-test", r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"id":"c1","model":"gpt-4o","choices":[{"message":{"role":"assistant","content":"hi there"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}`)
	}))
	defer srv.Close()

	c := NewOpenAICompatible("openai", srv.URL)
	resp, err := c.Chat(context.Background(), textReq("gpt-4o", false), core.Credentials{APIKey: "sk-test"})
	require.NoError(t, err)
	require.Equal(t, "hi there", resp.Message.TextContent())
	require.Equal(t, core.FinishStop, resp.FinishReason)
	require.Equal(t, 5, resp.Usage.TotalTokens)
}

func TestOpenAICompatible_Stream(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		flush, _ := w.(http.Flusher)
		lines := []string{
			`data: {"choices":[{"delta":{"role":"assistant","content":"he"}}]}`,
			`data: {"choices":[{"delta":{"content":"llo"}}]}`,
			`data: {"choices":[{"delta":{},"finish_reason":"stop"}]}`,
			`data: [DONE]`,
		}
		for _, l := range lines {
			fmt.Fprintf(w, "%s\n\n", l)
			if flush != nil {
				flush.Flush()
			}
		}
	}))
	defer srv.Close()

	c := NewOpenAICompatible("openai", srv.URL)
	ch, err := c.Stream(context.Background(), textReq("gpt-4o", true), core.Credentials{APIKey: "sk-test"}, core.StreamConfig{})
	require.NoError(t, err)

	var text string
	var finished bool
	for chunk := range ch {
		switch chunk.Type {
		case core.ChunkText:
			text += chunk.Delta
		case core.ChunkFinish:
			finished = true
		case core.ChunkError:
			t.Fatalf("unexpected stream error: %v", chunk.Err)
		}
	}
	require.Equal(t, "hello", text)
	require.True(t, finished)
}

func TestOpenAICompatible_MapsRateLimitError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Retry-After", "30")
		w.WriteHeader(http.StatusTooManyRequests)
		fmt.Fprint(w, `{"error":"rate limited"}`)
	}))
	defer srv.Close()

	c := NewOpenAICompatible("openai", srv.URL)
	_, err := c.Chat(context.Background(), textReq("gpt-4o", false), core.Credentials{APIKey: "sk-test"})
	require.Error(t, err)

	pe := core.AsProviderError(err)
	require.Equal(t, core.ErrRateLimit, pe.Kind)
	require.Equal(t, 429, pe.StatusCode)
	require.Equal(t, "openai", pe.Provider)
	require.True(t, pe.Fallbackable())
}

func TestHTTPStatusErrorParsesRetryAfterHTTPDate(t *testing.T) {
	retryAt := time.Now().Add(90 * time.Second).UTC().Truncate(time.Second)
	resp := &http.Response{
		StatusCode: http.StatusTooManyRequests,
		Header:     http.Header{"Retry-After": []string{retryAt.Format(http.TimeFormat)}},
	}

	pe := core.AsProviderError(httpStatusError("kiro", "model", resp, []byte("limited")))
	require.Greater(t, pe.RetryAfter, 85*time.Second)
	require.LessOrEqual(t, pe.RetryAfter, 90*time.Second)
}

func TestHTTPStatusErrorClassifiesMissingModel(t *testing.T) {
	resp := &http.Response{StatusCode: http.StatusNotFound, Header: http.Header{}}
	pe := core.AsProviderError(httpStatusError("openai", "missing", resp, []byte(`{"error":"not found"}`)))
	require.Equal(t, core.ErrModelUnavailable, pe.Kind)
	require.Equal(t, core.FailureScopeModel, pe.EffectiveScope())
	require.True(t, pe.Fallbackable())
}

func TestTransportErrorScopesRetry(t *testing.T) {
	networkErr := transportError(context.Background(), "openai", "gpt-4o", errors.New("dial failed"))
	pe := core.AsProviderError(networkErr)
	require.Equal(t, core.ErrUpstream, pe.Kind)
	require.Equal(t, core.FailureScopeNetwork, pe.EffectiveScope())
	require.False(t, shouldRetryFreshConnection(context.Background(), networkErr))

	staleErr := transportError(context.Background(), "openai", "gpt-4o", errors.New("http: server closed idle connection"))
	require.True(t, shouldRetryFreshConnection(context.Background(), staleErr))

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	canceledErr := transportError(ctx, "openai", "gpt-4o", context.Canceled)
	pe = core.AsProviderError(canceledErr)
	require.Equal(t, core.ErrClientCanceled, pe.Kind)
	require.Equal(t, core.FailureScopeRequest, pe.EffectiveScope())
	require.False(t, shouldRetryFreshConnection(ctx, canceledErr))
}

func TestRetryTransportForcesFreshConnection(t *testing.T) {
	transport, ok := retryClient.Transport.(*http.Transport)
	require.True(t, ok)
	require.True(t, transport.DisableKeepAlives)
}

func TestOpenAICompatible_BadRequestNotFallbackable(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		fmt.Fprint(w, `{"error":"bad model"}`)
	}))
	defer srv.Close()

	c := NewOpenAICompatible("openai", srv.URL)
	_, err := c.Chat(context.Background(), textReq("bogus", false), core.Credentials{APIKey: "k"})
	pe := core.AsProviderError(err)
	require.Equal(t, core.ErrBadRequest, pe.Kind)
	require.False(t, pe.Fallbackable(), "4xx request errors must not trigger fallback")
}

func TestOpenAICompatible_ValidateAcceptsReachedNonAuthProbeError(t *testing.T) {
	var chatProbed bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/models":
			w.WriteHeader(http.StatusNotFound)
			fmt.Fprint(w, `{"error":"models endpoint not supported"}`)
		case "/chat/completions":
			chatProbed = true
			require.Equal(t, "Bearer sk-test", r.Header.Get("Authorization"))
			w.WriteHeader(http.StatusBadRequest)
			fmt.Fprint(w, `{"error":"probe model not found"}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := NewOpenAICompatible("sumopod", srv.URL)
	require.NoError(t, c.Validate(context.Background(), core.Credentials{APIKey: "sk-test"}))
	require.True(t, chatProbed, "validation should fall back to a chat probe")
}

func TestOpenAICompatible_ValidateRejectsAuthError(t *testing.T) {
	var chatProbed bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/chat/completions" {
			chatProbed = true
		}
		w.WriteHeader(http.StatusUnauthorized)
		fmt.Fprint(w, `{"error":"bad key"}`)
	}))
	defer srv.Close()

	c := NewOpenAICompatible("sumopod", srv.URL)
	err := c.Validate(context.Background(), core.Credentials{APIKey: "bad-key"})
	require.Error(t, err)
	require.False(t, chatProbed, "auth failures should not fall back")
}

func TestOpenAICompatible_ValidateXAIStatusHandling(t *testing.T) {
	t.Run("forbidden is accepted", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			require.Equal(t, "/models", r.URL.Path)
			w.WriteHeader(http.StatusForbidden)
			fmt.Fprint(w, `{"error":"no credits"}`)
		}))
		defer srv.Close()

		c := NewOpenAICompatible("xai", srv.URL)
		require.NoError(t, c.Validate(context.Background(), core.Credentials{APIKey: "xai-key"}))
	})

	t.Run("bad request is rejected", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			require.Equal(t, "/models", r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
			fmt.Fprint(w, `{"error":"bad key"}`)
		}))
		defer srv.Close()

		c := NewOpenAICompatible("xai", srv.URL)
		require.Error(t, c.Validate(context.Background(), core.Credentials{APIKey: "bad-key"}))
	})
}

func TestAzureOpenAI_ChatUsesDeploymentURLAndAPIKey(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "/openai/deployments/prod-gpt/chat/completions", r.URL.Path)
		require.Equal(t, "2024-10-01-preview", r.URL.Query().Get("api-version"))
		require.Equal(t, "az-key", r.Header.Get("api-key"))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"id":"az1","model":"gpt-4o","choices":[{"message":{"role":"assistant","content":"azure ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}`)
	}))
	defer srv.Close()

	c := NewOpenAICompatible("azure", "")
	resp, err := c.Chat(context.Background(), textReq("ignored-model", false), core.Credentials{
		APIKey: "az-key",
		Extra: map[string]string{
			"azure_endpoint": srv.URL,
			"deployment":     "prod-gpt",
			"api_version":    "2024-10-01-preview",
		},
	})
	require.NoError(t, err)
	require.Equal(t, "azure ok", resp.Message.TextContent())
}

func TestAnthropic_Chat(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "/messages", r.URL.Path)
		require.Equal(t, "sk-ant", r.Header.Get("x-api-key"))
		require.Equal(t, anthropicVersion, r.Header.Get("anthropic-version"))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"id":"m1","model":"claude-x","content":[{"type":"text","text":"hello back"}],"stop_reason":"end_turn","usage":{"input_tokens":4,"output_tokens":3}}`)
	}))
	defer srv.Close()

	c := NewAnthropic("anthropic", srv.URL)
	resp, err := c.Chat(context.Background(), textReq("claude-x", false), core.Credentials{APIKey: "sk-ant"})
	require.NoError(t, err)
	require.Equal(t, "hello back", resp.Message.TextContent())
	require.Equal(t, core.FinishStop, resp.FinishReason)
	require.Equal(t, 7, resp.Usage.TotalTokens)
}

// TestAnthropic_Chat_HTMLResponse covers a custom anthropic-compatible base URL
// that points at the provider's web frontend (e.g. missing the "/v1" path
// segment). The frontend answers POST /messages with HTTP 200 and an HTML body;
// the connector must surface an actionable error instead of a raw JSON
// "Syntax error at index 0".
func TestAnthropic_Chat_HTMLResponse(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		fmt.Fprint(w, "<!doctype html>\n<html lang=\"zh-CN\"><head><title>Gateway</title></head></html>")
	}))
	defer srv.Close()

	c := NewAnthropic("custom-anthropic-test", srv.URL)
	_, err := c.Chat(context.Background(), textReq("claude-opus-4-8", false), core.Credentials{APIKey: "sk-x"})
	require.Error(t, err)
	pe := core.AsProviderError(err)
	require.Equal(t, core.ErrUpstream, pe.Kind)
	require.Equal(t, 0, pe.StatusCode)
	require.Contains(t, err.Error(), "non-JSON response")
	require.Contains(t, err.Error(), "/v1")
	// The raw HTML must not leak into the JSON parser path.
	require.NotContains(t, err.Error(), "Syntax error")
}

// TestAnthropic_Validate_HTMLResponse ensures validation of a custom provider
// pointed at a web frontend fails rather than false-positively passing (the
// frontend returns HTTP 200 HTML for both GET /models and POST /messages).
func TestAnthropic_Validate_HTMLResponse(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		fmt.Fprint(w, "<!doctype html><html><body>frontend</body></html>")
	}))
	defer srv.Close()

	c := NewAnthropic("custom-anthropic-test", srv.URL)
	err := c.Validate(context.Background(), core.Credentials{APIKey: "sk-x", BaseURL: srv.URL})
	require.Error(t, err)
}

func TestOllama_ValidateProbesTags(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "/api/tags", r.URL.Path)
		require.Equal(t, "Bearer ollama-key", r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"models":[]}`)
	}))
	defer srv.Close()

	c := NewOllama("ollama", srv.URL)
	require.NoError(t, c.Validate(context.Background(), core.Credentials{APIKey: "ollama-key"}))
}

func TestRegistry_DefaultProviders(t *testing.T) {
	reg := DefaultRegistry()
	require.True(t, reg.Has("openai"))
	require.True(t, reg.Has("anthropic"))

	c, err := reg.Get("anthropic")
	require.NoError(t, err)
	require.Equal(t, core.DialectAnthropic, c.Dialect())

	_, err = reg.Get("nonexistent")
	require.Error(t, err)
}

// publicModelsServer simulates a non-strict OpenAI-compatible gateway whose
// GET /models endpoint lists models WITHOUT checking auth, while the chat
// endpoint properly rejects a bad key with 401. This is the case that made
// invalid keys pass validation before the authenticated chat probe was added.
func publicModelsServer(t *testing.T, goodKey string) (*httptest.Server, *bool) {
	t.Helper()
	chatProbed := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/models":
			// No auth check — returns 200 for anyone.
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"m1"}]}`))
		case "/chat/completions":
			chatProbed = true
			if r.Header.Get("Authorization") != "Bearer "+goodKey {
				w.WriteHeader(http.StatusUnauthorized)
				fmt.Fprint(w, `{"error":"invalid api key"}`)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &chatProbed
}

func TestOpenAICompatible_ValidateConfirmsKeyWhenModelsIsPublic(t *testing.T) {
	t.Run("bad key is rejected via chat probe", func(t *testing.T) {
		srv, chatProbed := publicModelsServer(t, "good-key")
		c := NewOpenAICompatible("sumopod", srv.URL)
		err := c.Validate(context.Background(), core.Credentials{APIKey: "bad-key"})
		require.Error(t, err, "a bad key must fail even when /models returns 200 without auth")
		require.True(t, *chatProbed, "validation should confirm the key with a chat probe")
	})

	t.Run("good key passes", func(t *testing.T) {
		srv, chatProbed := publicModelsServer(t, "good-key")
		c := NewOpenAICompatible("sumopod", srv.URL)
		require.NoError(t, c.Validate(context.Background(), core.Credentials{APIKey: "good-key"}))
		require.True(t, *chatProbed)
	})
}

func TestOpenAICompatible_ValidateStrictTrustsModels200(t *testing.T) {
	// Strict providers (e.g. openai) auth-protect /models, so a 200 is conclusive
	// and the chat probe must NOT be issued (avoids consuming quota).
	srv, chatProbed := publicModelsServer(t, "good-key")
	c := NewOpenAICompatible("openai", srv.URL)
	require.NoError(t, c.Validate(context.Background(), core.Credentials{APIKey: "any-key"}))
	require.False(t, *chatProbed, "strict providers should trust a /models 200 without a chat probe")
}

func TestOpenAICompatible_ValidateNoAuthTrustsModels200(t *testing.T) {
	// No-auth accounts (no key/token) only get a reachability check.
	srv, chatProbed := publicModelsServer(t, "good-key")
	c := NewOpenAICompatible("local-gw", srv.URL)
	require.NoError(t, c.Validate(context.Background(), core.Credentials{}))
	require.False(t, *chatProbed, "no-auth accounts should not issue a chat probe")
}

func TestRuncrateCatalogAndChat(t *testing.T) {
	spec, ok := SpecByID("runcrate")
	require.True(t, ok, "catalog missing provider runcrate")
	require.Equal(t, core.DialectOpenAI, spec.Dialect)
	require.Equal(t, "https://api.runcrate.ai/v1", spec.BaseURL)
	require.Equal(t, "api_key", spec.AuthKind)
	if s, ok := SpecByAlias("runcrate"); !ok || s.ID != "runcrate" {
		t.Fatalf("alias runcrate should resolve to runcrate, got %q ok=%v", s.ID, ok)
	}

	require.NotEmpty(t, ModelsForProvider("runcrate"))
	require.Equal(t, "deepseek-ai/DeepSeek-V3.2", firstCatalogModel("runcrate"))
	require.True(t, DefaultRegistry().Has("runcrate"), "registry should have a connector for runcrate")

	// The catalog base URL already ends in /v1, so chat goes to /chat/completions
	// under it with the key as a Bearer token.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "/chat/completions", r.URL.Path)
		require.Equal(t, "Bearer rc-test", r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"id":"c1","model":"deepseek-ai/DeepSeek-V3.2","choices":[{"message":{"role":"assistant","content":"hi from runcrate"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":3,"total_tokens":6}}`)
	}))
	defer srv.Close()

	c := NewOpenAICompatible("runcrate", srv.URL)
	resp, err := c.Chat(context.Background(), textReq("deepseek-ai/DeepSeek-V3.2", false), core.Credentials{APIKey: "rc-test"})
	require.NoError(t, err)
	require.Equal(t, "hi from runcrate", resp.Message.TextContent())
	require.Equal(t, 6, resp.Usage.TotalTokens)
}

func TestAIAPINetworkCatalogAndRequests(t *testing.T) {
	spec, ok := SpecByID("aiapi-network")
	require.True(t, ok, "catalog missing provider aiapi-network")
	require.Equal(t, core.DialectOpenAI, spec.Dialect)
	require.Equal(t, "https://api.aiapi.network/v1", spec.BaseURL)
	require.Equal(t, "api_key", spec.AuthKind)
	if s, ok := SpecByAlias("aiapi-network"); !ok || s.ID != "aiapi-network" {
		t.Fatalf("alias aiapi-network should resolve to aiapi-network, got %q ok=%v", s.ID, ok)
	}
	require.Equal(t, "deepseek-v4.1-flash", firstCatalogModel("aiapi-network"))
	require.True(t, DefaultRegistry().Has("aiapi-network"), "registry should have a connector for aiapi-network")

	// /models needs a valid key, so validating a key must not send a chat request.
	var paths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		if r.Header.Get("Authorization") != "Bearer aiapi_test" {
			w.WriteHeader(http.StatusUnauthorized)
			fmt.Fprint(w, `{"error":{"type":"authentication_error","code":"invalid_api_key","message":"Check the key."}}`)
			return
		}
		if r.URL.Path == "/models" {
			fmt.Fprint(w, `{"object":"list","data":[{"id":"deepseek-v4.1-flash"},{"id":"gpt-6.1-terra"}]}`)
			return
		}
		fmt.Fprint(w, `{"id":"c1","model":"deepseek-v4.1-flash","choices":[{"message":{"role":"assistant","content":"hi"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":3,"total_tokens":6}}`)
	}))
	defer srv.Close()

	c := NewOpenAICompatible("aiapi-network", srv.URL)
	creds := core.Credentials{APIKey: "aiapi_test"}
	require.NoError(t, c.Validate(context.Background(), creds))
	require.Error(t, c.Validate(context.Background(), core.Credentials{APIKey: "aiapi_wrong"}))
	require.Equal(t, []string{"/models", "/models"}, paths)

	models, err := (&OpenAICompatibleModelSource{provider: "aiapi-network", defaultBase: srv.URL}).ListModels(context.Background(), creds)
	require.NoError(t, err)
	require.Len(t, models, 2)

	resp, err := c.Chat(context.Background(), textReq("deepseek-v4.1-flash", false), creds)
	require.NoError(t, err)
	require.Equal(t, "hi", resp.Message.TextContent())
	require.Equal(t, 6, resp.Usage.TotalTokens)
	require.Equal(t, "/chat/completions", paths[len(paths)-1])
}

func TestOpenAICompatibleModelSource_ListModelsPublicNoCreds(t *testing.T) {
	// A provider whose /models endpoint is public (e.g. sumopod) must be
	// discoverable without credentials, so the model catalog populates before
	// an account is connected.
	srv, _ := publicModelsServer(t, "good-key")
	src := &OpenAICompatibleModelSource{provider: "sumopod", defaultBase: srv.URL}

	models, err := src.ListModels(context.Background(), core.Credentials{})
	require.NoError(t, err)
	require.Len(t, models, 1)
	require.Equal(t, "m1", models[0].ID)
	require.Equal(t, core.ServiceLLM, models[0].Kind)
}

func TestGetLiveModelSource_DynamicOpenAIProvider(t *testing.T) {
	id := "custom-openai-testdisco"
	RegisterDynamicProvider(DynamicProvider{
		ID:      id,
		Dialect: core.DialectOpenAI,
		BaseURL: "https://example.test/v1",
	})
	t.Cleanup(func() { UnregisterDynamicProvider(id) })

	src := GetLiveModelSource(id)
	require.NotNil(t, src, "dynamic OpenAI-compatible providers should get a live model source")

	// A dynamic Anthropic provider now gets an Anthropic-compatible model source
	// (GET /v1/models discovery), mirroring the OpenAI-compatible path.
	aid := "custom-anthropic-testdisco"
	RegisterDynamicProvider(DynamicProvider{ID: aid, Dialect: core.DialectAnthropic, BaseURL: "https://example.test"})
	t.Cleanup(func() { UnregisterDynamicProvider(aid) })
	asrc := GetLiveModelSource(aid)
	require.NotNil(t, asrc, "dynamic Anthropic-compatible providers should get a live model source")
	_, ok := asrc.(*AnthropicCompatibleModelSource)
	require.True(t, ok, "dynamic Anthropic provider should yield an AnthropicCompatibleModelSource")
}

func TestAnthropic_ContextManagementOnlyReachesAnthropic(t *testing.T) {
	var got map[string]json.RawMessage
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = nil
		require.NoError(t, json.NewDecoder(r.Body).Decode(&got))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"id":"m1","model":"claude-x","content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn","usage":{"input_tokens":1,"output_tokens":1}}`)
	}))
	defer srv.Close()

	cm := json.RawMessage(`{"edits":[{"type":"clear_tool_uses_20250919"}]}`)
	for id, want := range map[string]bool{"anthropic": true, "claude": true, "custom-anthropic": false, "kimi": false} {
		req := textReq("claude-sonnet-4-5", false)
		req.Extra = map[string]json.RawMessage{"context_management": cm}
		_, err := NewAnthropic(id, srv.URL).Chat(context.Background(), req, core.Credentials{APIKey: "k"})
		require.NoError(t, err, id)
		if want {
			require.JSONEq(t, string(cm), string(got["context_management"]), id)
		} else {
			require.NotContains(t, got, "context_management", id)
		}
	}
}
