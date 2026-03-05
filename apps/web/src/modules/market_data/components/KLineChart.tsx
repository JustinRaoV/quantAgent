"use client";

import {
  CandlestickSeries,
  HistogramSeries,
  LineStyle,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import type { KLineData } from "../types";
import type { TradeRecord } from "@/modules/quant_task/types";

type Props = {
  data: KLineData[];
  ma5?: Array<number | null>;
  ma10?: Array<number | null>;
  ma20?: Array<number | null>;
  ma60?: Array<number | null>;
  trades?: TradeRecord[];
  height?: number;
  indicatorGuideLinesVisible?: boolean;
  crosshairGuideLinesVisible?: boolean;
  gridLinesVisible?: boolean;
};

type HoverInfo = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  avgPrice: number;
  changePct: number;
  ma5: number | null;
  ma10: number | null;
  ma20: number | null;
  ma60: number | null;
};

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false
});

function formatNumber(value: number | null): string {
  if (value === null || Number.isNaN(value)) return "-";
  return value.toFixed(2);
}

function formatVolume(value: number): string {
  if (!Number.isFinite(value)) return "-";
  if (value >= 100000000) return `${(value / 100000000).toFixed(2)}亿`;
  if (value >= 10000) return `${(value / 10000).toFixed(2)}万`;
  return value.toFixed(0);
}

function shanghaiDayBucket(ts: number): number {
  return Math.floor((ts + 8 * 3600) / 86400) * 86400;
}

function resolveCrosshairTime(raw: unknown): number | null {
  if (typeof raw === "number") {
    return raw;
  }
  if (typeof raw === "object" && raw !== null && "year" in raw && "month" in raw && "day" in raw) {
    const value = raw as { year: number; month: number; day: number };
    const ts = Date.UTC(value.year, value.month - 1, value.day) / 1000;
    return Math.floor(ts);
  }
  return null;
}

function formatTimestamp(ts: number): string {
  const shanghaiSeconds = (ts + 8 * 3600) % 86400;
  const date = new Date(ts * 1000);
  if (shanghaiSeconds === 0) {
    return dateFormatter.format(date);
  }
  return dateTimeFormatter.format(date);
}

export function KLineChart({
  data,
  ma5,
  ma10,
  ma20,
  ma60,
  trades,
  height = 500,
  indicatorGuideLinesVisible = false,
  crosshairGuideLinesVisible = false,
  gridLinesVisible = false
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);

  useEffect(() => {
    if (!chartRef.current || data.length === 0) {
      return;
    }

    const nextWidth = chartRef.current.clientWidth;
    const nextHeight = Math.max(chartRef.current.clientHeight, height, 320);

    const gridColor = gridLinesVisible ? "rgba(148, 163, 184, 0.08)" : "transparent";

    const chart: IChartApi = createChart(chartRef.current, {
      layout: {
        background: { color: "#1a1f2e" },
        textColor: "#94a3b8"
      },
      width: nextWidth,
      height: nextHeight,
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor }
      },
      rightPriceScale: {
        borderColor: "rgba(148, 163, 184, 0.12)"
      },
      timeScale: {
        borderColor: "rgba(148, 163, 184, 0.12)",
        timeVisible: true,
        secondsVisible: false
      },
      crosshair: {
        vertLine: {
          color: "rgba(59, 130, 246, 0.35)",
          style: LineStyle.Solid,
          width: 1,
          visible: crosshairGuideLinesVisible,
          labelVisible: crosshairGuideLinesVisible
        },
        horzLine: {
          color: "rgba(59, 130, 246, 0.35)",
          style: LineStyle.Solid,
          width: 1,
          visible: crosshairGuideLinesVisible,
          labelVisible: crosshairGuideLinesVisible
        }
      }
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#ef4444",
      borderUpColor: "#ef4444",
      wickUpColor: "#ef4444",
      downColor: "#22c55e",
      borderDownColor: "#22c55e",
      wickDownColor: "#22c55e",
      priceLineVisible: indicatorGuideLinesVisible,
      lastValueVisible: indicatorGuideLinesVisible
    });

    const candleData: CandlestickData<Time>[] = data.map((item) => ({
      time: item.time as UTCTimestamp,
      open: item.open,
      high: item.high,
      low: item.low,
      close: item.close
    }));
    candleSeries.setData(candleData);

    const addMASeries = (maData: Array<number | null> | undefined, color: string, title: string) => {
      if (!maData || maData.length === 0) return;
      const series = chart.addSeries(LineSeries, {
        color,
        lineWidth: 2,
        lineStyle: 0,
        title,
        lastValueVisible: indicatorGuideLinesVisible,
        priceLineVisible: indicatorGuideLinesVisible,
      });
      series.setData(data.flatMap((item, index) => {
        const value = maData[index];
        if (value === null || Number.isNaN(value)) return [];
        return [{ time: item.time as UTCTimestamp, value }];
      }));
    };

    addMASeries(ma5, "#3b82f6", "MA5");
    addMASeries(ma10, "#8b5cf6", "MA10");
    addMASeries(ma20, "#f59e0b", "MA20");
    addMASeries(ma60, "#ec4899", "MA60");

    const volumeSeries = chart.addSeries(HistogramSeries, {
      color: "#64748b",
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      lastValueVisible: false,
      priceLineVisible: false,
    });

    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.75, bottom: 0 }
    });

    const volumeData: HistogramData<Time>[] = data.map((item) => ({
      time: item.time as UTCTimestamp,
      value: item.volume,
      color: item.close >= item.open ? "rgba(239, 68, 68, 0.35)" : "rgba(34, 197, 94, 0.35)"
    }));
    volumeSeries.setData(volumeData);

    const buildHoverInfo = (index: number): HoverInfo | null => {
      const item = data[index];
      if (!item) return null;
      const prevClose = index > 0 ? data[index - 1].close : item.open;
      const changePct = prevClose > 0 ? ((item.close - prevClose) / prevClose) * 100 : 0;
      return {
        time: item.time,
        open: item.open,
        high: item.high,
        low: item.low,
        close: item.close,
        volume: item.volume,
        avgPrice: (item.open + item.high + item.low + item.close) / 4,
        changePct,
        ma5: ma5?.[index] ?? null,
        ma10: ma10?.[index] ?? null,
        ma20: ma20?.[index] ?? null,
        ma60: ma60?.[index] ?? null,
      };
    };

    const timeIndex = new Map<number, number>();
    data.forEach((item, index) => {
      timeIndex.set(item.time, index);
      // BusinessDay crosshair time is UTC midnight, while our daily bars are Shanghai midnight.
      // Store both keys so hover lookup works for both daily and intraday intervals.
      timeIndex.set(shanghaiDayBucket(item.time), index);
    });

    let currentHoverIndex = data.length - 1;
    setHover(buildHoverInfo(currentHoverIndex));

    chart.subscribeCrosshairMove((param) => {
      let nextIndex: number | undefined;

      if (typeof param.logical === "number" && Number.isFinite(param.logical)) {
        const rounded = Math.round(param.logical);
        if (rounded >= 0 && rounded < data.length) {
          nextIndex = rounded;
        }
      }

      if (nextIndex === undefined && param.time) {
        const unix = resolveCrosshairTime(param.time);
        if (unix !== null) {
          nextIndex = timeIndex.get(unix);
        }
      }

      if (nextIndex === undefined) {
        if (currentHoverIndex !== data.length - 1) {
          currentHoverIndex = data.length - 1;
          setHover(buildHoverInfo(currentHoverIndex));
        }
        return;
      }
      if (nextIndex === currentHoverIndex) return;
      currentHoverIndex = nextIndex;
      setHover(buildHoverInfo(nextIndex));
    });

    chart.timeScale().fitContent();

    const onResize = (): void => {
      if (!chartRef.current) return;
      chart.applyOptions({
        width: chartRef.current.clientWidth,
        height: Math.max(chartRef.current.clientHeight, height, 320)
      });
    };

    window.addEventListener("resize", onResize);

    if (trades && trades.length > 0) {
      // lightweight-charts v5 uses a stricter SeriesMarker discriminated union;
      // the belowBar/aboveBar positions are valid at runtime.
      const markers = trades.map((t) => ({
        time: t.time as UTCTimestamp,
        position: t.action === "buy" ? "belowBar" : "aboveBar",
        color: t.action === "buy" ? "#ef4444" : "#22c55e",
        shape: t.action === "buy" ? "arrowUp" : "arrowDown",
        text: t.action === "buy" ? "B" : "S",
      })) as unknown as SeriesMarker<Time>[];
      createSeriesMarkers(candleSeries, markers);
    }

    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
    };
  }, [
    data,
    ma5,
    ma10,
    ma20,
    ma60,
    trades,
    height,
    indicatorGuideLinesVisible,
    crosshairGuideLinesVisible,
    gridLinesVisible
  ]);

  return (
    <div ref={containerRef} style={{ width: "100%", height: "100%", minHeight: height, borderRadius: "var(--radius-md)", position: "relative" }}>
      {hover && (
        <div
          style={{
            position: "absolute",
            left: 10,
            top: 10,
            zIndex: 3,
            padding: "8px 10px",
            borderRadius: 8,
            background: "rgba(12,18,30,0.88)",
            border: "1px solid rgba(148,163,184,0.22)",
            fontSize: 12,
            lineHeight: 1.45,
            color: "#e2e8f0",
            pointerEvents: "none",
            minWidth: 280,
            backdropFilter: "blur(2px)"
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{formatTimestamp(hover.time)}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
            <span>开: {hover.open.toFixed(2)}</span>
            <span>高: {hover.high.toFixed(2)}</span>
            <span>低: {hover.low.toFixed(2)}</span>
            <span>收: {hover.close.toFixed(2)}</span>
            <span>均价: {hover.avgPrice.toFixed(2)}</span>
            <span style={{ color: hover.changePct >= 0 ? "#f87171" : "#22c55e" }}>涨跌: {hover.changePct >= 0 ? "+" : ""}{hover.changePct.toFixed(2)}%</span>
            <span>量: {formatVolume(hover.volume)}</span>
            <span>MA5: {formatNumber(hover.ma5)}</span>
            <span>MA10: {formatNumber(hover.ma10)}</span>
            <span>MA20: {formatNumber(hover.ma20)}</span>
            <span>MA60: {formatNumber(hover.ma60)}</span>
          </div>
        </div>
      )}
      <div ref={chartRef} style={{ width: "100%", height: "100%", minHeight: height, borderRadius: "var(--radius-md)" }} />
    </div>
  );
}
