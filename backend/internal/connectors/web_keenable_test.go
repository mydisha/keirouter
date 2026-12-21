package connectors

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mydisha/keirouter/backend/internal/core"
)

func TestKeenableRegisteredAndDrivable(t *testing.T) {
	reg := DefaultRegistry()
	conn, err := reg.Get("keenable")
	if err != nil {
		t.Fatalf("expected keenable connector to be registered in DefaultRegistry: %v", err)
	}
	if _, ok := conn.(*WebConnector); !ok {
		t.Fatalf("expected *WebConnector, got %T", conn)
	}
	models := ModelsForProvider("keenable")
	if len(models) != 1 || models[0].ID != "keenable-search" || models[0].Kind != core.ServiceSearch {
		t.Fatalf("unexpected keenable models: %+v", models)
	}
}

func TestWebConnector_SearchKeenable(t *testing.T) {
	var gotPath, gotAPIKey string
	var gotBody struct {
		Query      string `json:"query"`
		NumResults int    `json:"num_results"`
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAPIKey = r.Header.Get("X-API-Key")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Errorf("decode request: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"results":[{"title":"KeiRouter","url":"https://example.com/keirouter","snippet":"Unified AI gateway"}]}`))
	}))
	defer srv.Close()

	conn := NewWebConnector("keenable", srv.URL)
	resp, err := conn.Search(context.Background(), &core.SearchRequest{Query: "keirouter gateway", MaxResults: 4}, core.Credentials{APIKey: "kn_test_123"})
	if err != nil {
		t.Fatalf("Search error: %v", err)
	}
	if gotPath != "/search" {
		t.Fatalf("got path %q, want /search", gotPath)
	}
	if gotAPIKey != "kn_test_123" {
		t.Fatalf("got X-API-Key %q, want kn_test_123", gotAPIKey)
	}
	if gotBody.Query != "keirouter gateway" || gotBody.NumResults != 4 {
		t.Fatalf("unexpected request body: %+v", gotBody)
	}
	if len(resp.Results) != 1 || resp.Results[0].Title != "KeiRouter" || resp.Results[0].URL != "https://example.com/keirouter" || resp.Results[0].Snippet != "Unified AI gateway" {
		t.Fatalf("unexpected response results: %+v", resp.Results)
	}
}

func TestWebConnector_ValidateKeenable(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "kn_valid" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"results":[]}`))
	}))
	defer srv.Close()

	conn := NewWebConnector("keenable", srv.URL)
	if err := conn.Validate(context.Background(), core.Credentials{APIKey: "kn_valid"}); err != nil {
		t.Fatalf("expected valid key to succeed, got %v", err)
	}
	if err := conn.Validate(context.Background(), core.Credentials{APIKey: "kn_bad"}); err == nil {
		t.Fatal("expected invalid key to fail")
	}
}
