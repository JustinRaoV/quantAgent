package ws

import (
	"log"

	"github.com/gorilla/websocket"
)

// Client represents one frontend websocket connection.
type Client struct {
	ID   string
	Conn *websocket.Conn
	Send chan []byte
}

func NewClient(id string, conn *websocket.Conn, sendBuffer int) *Client {
	if sendBuffer <= 0 {
		sendBuffer = 1
	}
	return &Client{
		ID:   id,
		Conn: conn,
		Send: make(chan []byte, sendBuffer),
	}
}

func (c *Client) WritePump(logger *log.Logger) {
	if c.Conn == nil {
		return
	}
	for payload := range c.Send {
		if err := c.Conn.WriteMessage(websocket.TextMessage, payload); err != nil {
			logger.Printf("ws write failed client=%s err=%v", c.ID, err)
			return
		}
	}
}
