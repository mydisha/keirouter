package gateway

import (
	"encoding/json"
	"testing"

	"github.com/mydisha/keirouter/backend/internal/core"
	"github.com/stretchr/testify/require"
)

func TestValidateSystemOne(t *testing.T) {
	req := func(state, questions string) *core.SystemOneRequest {
		return &core.SystemOneRequest{Model: "typesafe/jev-latest", State: json.RawMessage(state), Questions: json.RawMessage(questions)}
	}
	const ok = `{"q":{"type":"noul"}}`
	require.NoError(t, validateSystemOne(req(`"hi"`, ok), nil))
	require.Error(t, validateSystemOne(req(``, ok), nil))
	require.Error(t, validateSystemOne(req(`null`, ok), nil))
	require.Error(t, validateSystemOne(req(`"hi"`, `{}`), nil))
	require.Error(t, validateSystemOne(req(`"hi"`, `{"q":{"type":"box"}}`), nil))
	require.Error(t, validateSystemOne(req(`"hi"`, ok), json.RawMessage(`{"a":{}}`)))
}
