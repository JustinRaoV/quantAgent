import { ClientOnly } from "@/components/ClientOnly";
import type { MarketInterval } from "@/modules/market_data/types";
import { MarketDashboard } from "@/modules/market_data/components/MarketDashboard";

type Props = {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<{ interval?: string }>;
};

const ALLOWED_INTERVALS: MarketInterval[] = ["1d", "1h", "30m", "15m", "5m", "1m"];

export default async function MarketSymbolPage({ params, searchParams }: Props) {
  const resolved = await params;
  const query = await searchParams;
  const symbol = decodeURIComponent(resolved.symbol);

  const nextInterval = query.interval as MarketInterval | undefined;
  const interval: MarketInterval = nextInterval && ALLOWED_INTERVALS.includes(nextInterval) ? nextInterval : "1d";

  return (
    <ClientOnly
      fallback={
        <div style={{ padding: 24, color: "var(--text-muted)", fontSize: 14 }}>
          正在加载行情面板...
        </div>
      }
    >
      <MarketDashboard symbol={symbol} initialInterval={interval} />
    </ClientOnly>
  );
}
