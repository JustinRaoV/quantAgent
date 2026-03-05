package ws

import (
	"testing"
	"time"
)

func TestHubSubscribeAndBroadcast(t *testing.T) {
	hub := NewHub(128)
	go hub.Run()

	client := NewClient("client-1", nil, 8)
	hub.Register(client)
	hub.Subscribe(client, "market_data.tick.600519.SH")

	msg := Message{
		Type:      MessageTypeMarketDataPush,
		Topic:     "market_data.tick.600519.SH",
		RequestID: "req-1",
		TaskID:    "",
		Symbol:    "600519.SH",
		TS:        time.Now().Unix(),
		Data: map[string]any{
			"price": 123.45,
		},
	}
	hub.Broadcast(msg)

	select {
	case <-client.Send:
		return
	case <-time.After(2 * time.Second):
		t.Fatal("expected message to be delivered to subscribed client")
	}
}
