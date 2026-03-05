"use client";

import { LineSeries, createChart, type IChartApi, type LineData, type Time, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useMemo, useRef } from "react";
import type { EquityPoint } from "../types";

type Props = {
  equity: EquityPoint[] | null | undefined;
  benchmark: EquityPoint[] | null | undefined;
};

export function EquityCurve({ equity, benchmark }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const safeEquity = useMemo(() => (Array.isArray(equity) ? equity : []), [equity]);
  const safeBenchmark = useMemo(() => (Array.isArray(benchmark) ? benchmark : []), [benchmark]);

  useEffect(() => {
    if (!ref.current || safeEquity.length === 0) {
      return;
    }

    const chart: IChartApi = createChart(ref.current, {
      layout: {
        background: { color: "#1a1f2e" },
        textColor: "#94a3b8"
      },
      width: ref.current.clientWidth,
      height: 380,
      grid: {
        vertLines: { color: "rgba(148, 163, 184, 0.06)" },
        horzLines: { color: "rgba(148, 163, 184, 0.06)" }
      },
      rightPriceScale: {
        borderColor: "rgba(148, 163, 184, 0.12)"
      },
      timeScale: {
        borderColor: "rgba(148, 163, 184, 0.12)"
      },
      crosshair: {
        vertLine: { color: "rgba(59, 130, 246, 0.3)" },
        horzLine: { color: "rgba(59, 130, 246, 0.3)" }
      }
    });

    const equitySeries = chart.addSeries(LineSeries, {
      color: "#3b82f6",
      lineWidth: 3,
      title: "策略净值"
    });

    const benchmarkSeries = chart.addSeries(LineSeries, {
      color: "#64748b",
      lineWidth: 2,
      lineStyle: 2,
      title: "基准(买入持有)"
    });

    const equityData: LineData<Time>[] = safeEquity.map((point) => ({
      time: point.time as UTCTimestamp,
      value: point.value
    }));

    const benchmarkData: LineData<Time>[] = safeBenchmark.map((point) => ({
      time: point.time as UTCTimestamp,
      value: point.value
    }));

    equitySeries.setData(equityData);
    benchmarkSeries.setData(benchmarkData);
    chart.timeScale().fitContent();

    const onResize = (): void => {
      if (!ref.current) {
        return;
      }
      chart.applyOptions({ width: ref.current.clientWidth });
    };

    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
    };
  }, [safeEquity, safeBenchmark]);

  return <div ref={ref} style={{ width: "100%", minHeight: 380, borderRadius: "var(--radius-md)" }} />;
}
