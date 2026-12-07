package main

import (
	"net/http"
	"sync"
	"time"
)

type publicCacheEntry struct {
	body    []byte
	expires time.Time
}

// publicCache is an in-process TTL cache for public GET snapshots. The API is a
// single process, and clients poll every two seconds, so a one-second cache
// removes most duplicate database work without making stream state visibly
// stale beyond the existing polling tolerance.
type publicCache struct {
	mu      sync.Mutex
	entries map[string]publicCacheEntry
	ttl     time.Duration
	now     func() time.Time
}

func newPublicCache(ttl time.Duration) *publicCache {
	return &publicCache{entries: make(map[string]publicCacheEntry), ttl: ttl, now: time.Now}
}

func (c *publicCache) get(key string) ([]byte, bool) {
	if c == nil || c.ttl <= 0 {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[key]
	if !ok {
		return nil, false
	}
	if !c.now().Before(entry.expires) {
		delete(c.entries, key)
		return nil, false
	}
	return entry.body, true
}

func (c *publicCache) set(key string, body []byte) {
	if c == nil || c.ttl <= 0 {
		return
	}
	c.mu.Lock()
	now := c.now()
	if len(c.entries) > 256 {
		for candidate, entry := range c.entries {
			if !now.Before(entry.expires) {
				delete(c.entries, candidate)
			}
		}
	}
	c.entries[key] = publicCacheEntry{body: body, expires: now.Add(c.ttl)}
	c.mu.Unlock()
}

func writeCachedJSON(w http.ResponseWriter, body []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}
