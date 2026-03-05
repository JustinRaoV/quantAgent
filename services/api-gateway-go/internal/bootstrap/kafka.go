package bootstrap

import (
	"log"

	"quantagent/services/api-gateway-go/internal/pkg/mq"
)

// KafkaRuntime holds the Kafka producer for the application lifecycle.
type KafkaRuntime struct {
	Producer mq.Producer
}

// InitKafka initializes a Kafka producer or falls back to NoopProducer.
func InitKafka(cfg KafkaConfig, logger *log.Logger) (*KafkaRuntime, error) {
	if !cfg.Enabled {
		logger.Println("kafka disabled, using noop producer")
		return &KafkaRuntime{Producer: mq.NewNoopProducer()}, nil
	}

	producer := mq.NewKafkaProducer(cfg.Brokers, logger)
	return &KafkaRuntime{Producer: producer}, nil
}
