export type Timeframe = {
  start: string;
  end: string;
  interval: "1mo" | "1w" | "1d" | "1h" | "30m" | "15m" | "5m" | "1m";
};

export type BacktestParams = {
  initial_cash: number;
  commission_rate: number;
  slippage_bp: number;
  /** Take-profit threshold as a percentage (0 = disabled). e.g. 10 means +10% triggers sell. */
  take_profit_pct?: number;
  /** Stop-loss threshold as a percentage (0 = disabled). e.g. 8 means -8% triggers sell. */
  stop_loss_pct?: number;
  /** Maximum capital in one position as a % of total equity (0 = 100%). */
  max_position_pct?: number;
};

export type CreateTaskRequest = {
  user_id?: string; // server injects from JWT
  strategy_text: string;
  preset_id?: string;
  symbols: string[];
  timeframe: Timeframe;
  backtest_params: BacktestParams;
  screener_mode?: boolean;
  batch_mode?: boolean;
  natural_language_rule?: string;
  params?: Record<string, any>;
};

export type CreateTaskResponse = {
  data: {
    task_id: string;
    status: string;
  };
};

export type TaskStatus = {
  task_id: string;
  status: "queued" | "running" | "done" | "failed";
  progress: number;
  stage: string;
  message: string;
  updated_at: number;
};

export type TaskStatusResponse = {
  data: TaskStatus;
};

export type EquityPoint = {
  time: number;
  value: number;
};

export type TradeRecord = {
  time: number;
  action: string;
  price: number;
  shares: number;
  amount: number;
  pnl: number;
  pnl_pct: number;
  reason: string;
};

export type ScreenerMatch = {
  symbol: string;
  name: string;
  match_day: string;
  detail: string;
};

export type BatchResult = {
  symbol: string;
  name: string;
  total_return_pct: number;
  max_drawdown_pct: number;
  sharpe_ratio: number;
  win_rate_pct: number;
  trade_count: number;
};

export type TaskResult = {
  task_id: string;
  status: string;
  summary: string;
  strategy_name: string;
  symbol: string;
  interval: "1mo" | "1w" | "1d" | "1h" | "30m" | "15m" | "5m" | "1m";
  metrics: {
    total_return_pct: number;
    annualized_return_pct: number;
    max_drawdown_pct: number;
    sharpe_ratio: number;
    win_rate_pct: number;
    trade_count: number;
  };
  equity_curve: EquityPoint[] | null;
  benchmark_curve: EquityPoint[] | null;
  trades: TradeRecord[] | null;
  screener_matches?: ScreenerMatch[];
  batch_results?: BatchResult[];
};

export type TaskResultResponse = {
  data: TaskResult;
};

export type PresetStrategy = {
  id: string;
  name: string;
  description: string;
  category: string;
  parameters?: Record<string, any>;
};

export type PresetStrategiesResponse = {
  data: {
    items: PresetStrategy[];
  };
};

export type TaskSummary = {
  task_id: string;
  user_id: string;
  status: "queued" | "running" | "done" | "failed";
  progress: number;
  strategy_name: string;
  preset_id: string;
  symbol: string;
  interval: string;
  mode: "single" | "batch" | "screener";
  total_return: number;
  created_at: number;
  updated_at: number;
};

export type ListTasksResponse = {
  data: {
    items: TaskSummary[];
    total: number;
  };
};

