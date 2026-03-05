package ws

type MessageType string

const (
	MessageTypeMarketDataPush MessageType = "market_data.push"
	MessageTypeQuantProgress  MessageType = "quant_task.progress"
	MessageTypeQuantResult    MessageType = "quant_task.result"
	MessageTypeSystemError    MessageType = "system.error"
)

// Message is the unified WebSocket payload envelope.
type Message struct {
	Type      MessageType `json:"type"`
	Topic     string      `json:"topic"`
	RequestID string      `json:"request_id"`
	TaskID    string      `json:"task_id"`
	Symbol    string      `json:"symbol"`
	TS        int64       `json:"ts"`
	Data      any         `json:"data"`
}
