package ws

import "encoding/json"

type subscription struct {
	client *Client
	topic  string
}

// Hub is a single-threaded event loop to avoid lock contention under high fan-out broadcast.
type Hub struct {
	register      chan *Client
	unregister    chan *Client
	subscribe     chan subscription
	unsubscribe   chan subscription
	broadcast     chan Message
	clients       map[string]*Client
	subscriptions map[string]map[string]*Client
}

func NewHub(broadcastBuffer int) *Hub {
	if broadcastBuffer <= 0 {
		broadcastBuffer = 1
	}
	return &Hub{
		register:      make(chan *Client),
		unregister:    make(chan *Client),
		subscribe:     make(chan subscription),
		unsubscribe:   make(chan subscription),
		broadcast:     make(chan Message, broadcastBuffer),
		clients:       make(map[string]*Client),
		subscriptions: make(map[string]map[string]*Client),
	}
}

func (h *Hub) Register(client *Client) {
	h.register <- client
}

func (h *Hub) Unregister(client *Client) {
	h.unregister <- client
}

func (h *Hub) Subscribe(client *Client, topic string) {
	h.subscribe <- subscription{client: client, topic: topic}
}

func (h *Hub) Unsubscribe(client *Client, topic string) {
	h.unsubscribe <- subscription{client: client, topic: topic}
}

func (h *Hub) Broadcast(message Message) {
	h.broadcast <- message
}

func (h *Hub) Run() {
	for {
		select {
		case client := <-h.register:
			h.clients[client.ID] = client
		case client := <-h.unregister:
			h.removeClient(client)
		case sub := <-h.subscribe:
			h.addSubscription(sub.client, sub.topic)
		case sub := <-h.unsubscribe:
			h.removeSubscription(sub.client, sub.topic)
		case message := <-h.broadcast:
			h.dispatch(message)
		}
	}
}

func (h *Hub) addSubscription(client *Client, topic string) {
	if topic == "" || client == nil {
		return
	}
	if _, ok := h.clients[client.ID]; !ok {
		h.clients[client.ID] = client
	}
	if _, ok := h.subscriptions[topic]; !ok {
		h.subscriptions[topic] = make(map[string]*Client)
	}
	h.subscriptions[topic][client.ID] = client
}

func (h *Hub) removeSubscription(client *Client, topic string) {
	if topic == "" || client == nil {
		return
	}
	subscribers, ok := h.subscriptions[topic]
	if !ok {
		return
	}
	delete(subscribers, client.ID)
	if len(subscribers) == 0 {
		delete(h.subscriptions, topic)
	}
}

func (h *Hub) removeClient(client *Client) {
	if client == nil {
		return
	}
	delete(h.clients, client.ID)
	for topic, subscribers := range h.subscriptions {
		delete(subscribers, client.ID)
		if len(subscribers) == 0 {
			delete(h.subscriptions, topic)
		}
	}
	close(client.Send)
}

func (h *Hub) dispatch(message Message) {
	payload, err := json.Marshal(message)
	if err != nil {
		return
	}

	if message.Topic == "" {
		for _, client := range h.clients {
			h.enqueue(client, payload)
		}
		return
	}

	subscribers, ok := h.subscriptions[message.Topic]
	if !ok {
		return
	}
	for _, client := range subscribers {
		h.enqueue(client, payload)
	}
}

func (h *Hub) enqueue(client *Client, payload []byte) {
	// Non-blocking send avoids a single slow consumer stalling the broadcast loop.
	select {
	case client.Send <- payload:
	default:
	}
}
