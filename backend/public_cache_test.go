package main

import (
	"testing"
	"time"
)

func TestPublicCacheTTL(t *testing.T) {
	now := time.Unix(0, 0)
	cache := newPublicCache(time.Second)
	cache.now = func() time.Time { return now }
	cache.set("list", []byte(`[]`))
	if body, ok := cache.get("list"); !ok || string(body) != `[]` {
		t.Fatalf("cache miss: %q %v", body, ok)
	}
	now = now.Add(time.Second)
	if _, ok := cache.get("list"); ok {
		t.Fatal("expired entry returned")
	}
}

func TestPublicCacheDisabled(t *testing.T) {
	cache := newPublicCache(0)
	cache.set("list", []byte(`[]`))
	if _, ok := cache.get("list"); ok {
		t.Fatal("zero TTL cache returned an entry")
	}
}
