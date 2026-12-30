package connectors

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mydisha/keirouter/backend/internal/core"
	"github.com/stretchr/testify/require"
)

func TestSystemOne(t *testing.T) {
	const reply = `{"model":"jev-1.16.0","answers":{"billing":{"type":"noul","noul":0.98}},"usage":{"input_tokens":120,"output_tokens":12}}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		require.Equal(t, "/v1/systemone", r.URL.Path)
		require.Equal(t, "Bearer key", r.Header.Get("Authorization"))
		require.JSONEq(t, `{"model":"jev-latest","state":"hi","questions":{"billing":{"type":"noul"}}}`, string(body))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(reply))
	}))
	defer srv.Close()

	req := &core.SystemOneRequest{Model: "jev-latest", State: json.RawMessage(`"hi"`), Questions: json.RawMessage(`{"billing":{"type":"noul"}}`)}
	creds := core.Credentials{APIKey: "key"}
	for _, c := range []core.SystemOneConnector{
		NewTypeSafe("typesafe", srv.URL+"/v1"),
		NewOpenAICompatible("openrouter", srv.URL+"/v1"),
	} {
		resp, err := c.SystemOne(context.Background(), req, creds)
		require.NoError(t, err)
		require.JSONEq(t, reply, string(resp.Body))
		require.Equal(t, 120, resp.InputTokens)
		require.Equal(t, 12, resp.OutputTokens)
	}

	_, err := NewOpenAICompatible("openai", srv.URL+"/v1").SystemOne(context.Background(), req, creds)
	require.Error(t, err)
}
