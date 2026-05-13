// Package strategy provides the back-testing engine and individual strategy
// implementations for the QuantAgent quant_task module.
//
// Strategies are registered via init() and dispatched by preset ID. Each
// strategy implements the Strategy interface (MinBars + OnCandle); the Engine
// owns the candle loop, position state, and equity recording. Strategies are
// pure signal generators that only call Engine.Buy / Engine.Sell.
//
// To add a new strategy:
//   1. Create <name>.go in this package.
//   2. Define a Params struct with mapstructure tags.
//   3. Define a struct that implements MinBars() and OnCandle().
//   4. Define a Factory function that decodes params and returns the strategy.
//   5. Call Register() from init() with the Meta and Factory.
//
// See ma_cross.go for the canonical example.
package strategy
