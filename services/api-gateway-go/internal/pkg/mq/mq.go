package mq

import (
	"context"
	"log"
	"sync"

	"github.com/segmentio/kafka-go"
)

// Producer is the message-publishing abstraction used by quant_task service.
type Producer interface {
	PublishTask(ctx context.Context, topic string, payload []byte) error
	Close() error
}

// NoopProducer silently discards all messages (used when Kafka is disabled).
type NoopProducer struct{}

func NewNoopProducer() *NoopProducer { return &NoopProducer{} }

func (p *NoopProducer) PublishTask(context.Context, string, []byte) error { return nil }
func (p *NoopProducer) Close() error                                      { return nil }

// Consumer is reserved for future inbound event handling.
type Consumer interface {
	Start(ctx context.Context) error
	Close() error
}

type NoopConsumer struct{}

func NewNoopConsumer() *NoopConsumer                { return &NoopConsumer{} }
func (c *NoopConsumer) Start(context.Context) error { return nil }
func (c *NoopConsumer) Close() error                { return nil }

// ---------- Kafka implementation ----------

// KafkaProducer publishes messages to a Kafka topic.
type KafkaProducer struct {
	writer *kafka.Writer
	logger *log.Logger
	mu     sync.Mutex
}

// NewKafkaProducer creates a new Kafka producer.
// brokers: list of Kafka broker addresses (e.g. ["127.0.0.1:9092"]).
func NewKafkaProducer(brokers []string, logger *log.Logger) *KafkaProducer {
	if logger == nil {
		logger = log.Default()
	}
	w := &kafka.Writer{
		Addr:         kafka.TCP(brokers...),
		Balancer:     &kafka.LeastBytes{},
		RequiredAcks: kafka.RequireOne,
		Async:        false,
	}
	logger.Printf("kafka producer initialized, brokers=%v", brokers)
	return &KafkaProducer{writer: w, logger: logger}
}

func (p *KafkaProducer) PublishTask(ctx context.Context, topic string, payload []byte) error {
	return p.writer.WriteMessages(ctx, kafka.Message{
		Topic: topic,
		Value: payload,
	})
}

func (p *KafkaProducer) Close() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.writer == nil {
		return nil
	}
	p.logger.Println("kafka producer shutdown")
	err := p.writer.Close()
	p.writer = nil
	return err
}
