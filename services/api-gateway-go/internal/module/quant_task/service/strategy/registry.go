package strategy

import (
	"fmt"
	"sort"
	"sync"
)

var (
	regMu     sync.RWMutex
	factories = map[string]Factory{}
	metas     = map[string]Meta{}
)

// Register adds a strategy to the registry. Called from each strategy file's init().
// Panics on duplicate ID — caught at startup, never at runtime.
func Register(meta Meta, f Factory) {
	regMu.Lock()
	defer regMu.Unlock()
	if _, dup := factories[meta.ID]; dup {
		panic(fmt.Sprintf("strategy: duplicate registration for %q", meta.ID))
	}
	factories[meta.ID] = f
	metas[meta.ID] = meta
}

// Get returns the Factory for a preset ID, or ErrUnknownStrategy.
func Get(id string) (Factory, error) {
	regMu.RLock()
	defer regMu.RUnlock()
	f, ok := factories[id]
	if !ok {
		return nil, fmt.Errorf("%w: %q (registered: %v)", ErrUnknownStrategy, id, idsLocked())
	}
	return f, nil
}

// MetaOf returns the registered Meta for an ID. Called by RunBacktest to fetch
// DisplayName for Engine.Finalize. Returns zero Meta if not registered.
func MetaOf(id string) Meta {
	regMu.RLock()
	defer regMu.RUnlock()
	return metas[id]
}

// List returns all registered Metas, sorted by ID. Used by service.ListPresetStrategies
// and ai_strategy.go to build their lists from the registry.
func List() []Meta {
	regMu.RLock()
	defer regMu.RUnlock()
	out := make([]Meta, 0, len(metas))
	for _, m := range metas {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// idsLocked returns sorted registered IDs for error messages. Caller holds regMu.
func idsLocked() []string {
	ids := make([]string, 0, len(factories))
	for id := range factories {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}
