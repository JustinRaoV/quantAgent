package strategy

import (
	"errors"
	"fmt"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"
)

// resetRegistry is a test helper to swap in a fresh registry. Tests that mutate
// the global registry MUST defer this to avoid polluting other tests.
func resetRegistry(t *testing.T) func() {
	t.Helper()
	regMu.Lock()
	oldFactories, oldMetas := factories, metas
	factories = map[string]Factory{}
	metas = map[string]Meta{}
	regMu.Unlock()
	return func() {
		regMu.Lock()
		factories, metas = oldFactories, oldMetas
		regMu.Unlock()
	}
}

func dummyStrategy(_ map[string]any) (Strategy, error) { return nil, nil }

func TestRegisterAndGet(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "test_strategy", DisplayName: "Test"}, dummyStrategy)

	f, err := Get("test_strategy")
	if err != nil {
		t.Fatalf("Get: unexpected error: %v", err)
	}
	if f == nil {
		t.Fatal("Get: returned nil factory")
	}

	m := MetaOf("test_strategy")
	if m.ID != "test_strategy" || m.DisplayName != "Test" {
		t.Errorf("MetaOf: got %+v", m)
	}
}

func TestGetUnknownReturnsErrUnknownStrategy(t *testing.T) {
	defer resetRegistry(t)()

	_, err := Get("does_not_exist")
	if !errors.Is(err, ErrUnknownStrategy) {
		t.Errorf("got %v, want ErrUnknownStrategy", err)
	}
	if !strings.Contains(err.Error(), "does_not_exist") {
		t.Errorf("error message should include the bad ID, got: %v", err)
	}
}

func TestRegisterDuplicatePanics(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "dup"}, dummyStrategy)

	defer func() {
		r := recover()
		if r == nil {
			t.Fatal("expected panic on duplicate Register")
		}
		if !strings.Contains(r.(string), "duplicate") {
			t.Errorf("panic message should mention 'duplicate', got: %v", r)
		}
	}()

	Register(Meta{ID: "dup"}, dummyStrategy) // should panic
}

func TestListReturnsSortedCopy(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "zebra"}, dummyStrategy)
	Register(Meta{ID: "apple"}, dummyStrategy)
	Register(Meta{ID: "mango"}, dummyStrategy)

	got := List()
	if len(got) != 3 {
		t.Fatalf("got %d items, want 3", len(got))
	}
	gotIDs := []string{got[0].ID, got[1].ID, got[2].ID}
	wantIDs := []string{"apple", "mango", "zebra"}
	if !reflect.DeepEqual(gotIDs, wantIDs) {
		t.Errorf("got %v, want %v (sorted)", gotIDs, wantIDs)
	}

	// Verify it's a copy: mutating the result must not affect future calls.
	got[0].ID = "MUTATED"
	again := List()
	if again[0].ID != "apple" {
		t.Errorf("List should return a defensive copy, got mutated %q", again[0].ID)
	}
}

func TestRegistryConcurrentReadsSafe(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "concurrent_seed"}, dummyStrategy)

	var wg sync.WaitGroup

	// Writer goroutine: keeps registering new IDs while readers are running.
	// This forces the read locks in Get/MetaOf/List to actually contend with
	// the write lock in Register. Without RWMutex, Go would panic with
	// "concurrent map read and map write".
	wg.Add(1)
	go func() {
		defer wg.Done()
		for j := 0; j < 100; j++ {
			Register(Meta{ID: fmt.Sprintf("writer-%d", j)}, dummyStrategy)
		}
	}()

	// Reader goroutines.
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 100; j++ {
				_, _ = Get("concurrent_seed")
				_ = MetaOf("concurrent_seed")
				_ = List()
			}
		}()
	}
	wg.Wait()
}

// Quick sanity: idsLocked is also sorted (tested indirectly via the unknown error test above).
func TestIdsLockedSorted(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "zeta"}, dummyStrategy)
	Register(Meta{ID: "alpha"}, dummyStrategy)

	regMu.RLock()
	got := idsLocked()
	regMu.RUnlock()

	want := []string{"alpha", "zeta"}
	if !sort.StringsAreSorted(got) {
		t.Errorf("idsLocked not sorted: %v", got)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}
