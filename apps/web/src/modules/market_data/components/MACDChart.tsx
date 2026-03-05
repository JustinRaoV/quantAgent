"use client";

import { HistogramSeries, LineSeries, createChart, type HistogramData, type IChartApi, type LineData, type Time, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef } from "react";
import type { MACDPoint } from "../types";

type Props = {
  points: MACDPoint[];
};

export function MACDChart({ points }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ref.current || points.length === 0) return;

    const chart: IChartApi = createChart(ref.current, {
      layout: {
        background: { color: "#1a1f2e" },
        textColor: "#94a3b8"
      },
      width: ref.current.clientWidth,
      height: 200,
      grid: {
        vertLines: { color: "rgba(148, 163, 184, 0.06)" },
        horzLines: { color: "rgba(148, 163, 184, 0.06)" }
      },
      rightPriceScale: { borderColor: "rgba(148, 163, 184, 0.12)" },
      timeScale: { borderColor: "rgba(148, 163, 184, 0.12)" }
    });

    const difLine = chart.addSeries(LineSeries, {
      color: "#3b82f6",
      lineWidth: 2,
      title: "DIF"
    });

    const deaLine = chart.addSeries(LineSeries, {
      color: "#f59e0b",
      lineWidth: 2,
      title: "DEA"
    });

    const histogramSeries = chart.addSeries(HistogramSeries, {
      title: "MACD"
    });

    const difData: LineData<Time>[] = points.map((p) => ({ time: p.time as UTCTimestamp, value: p.dif }));
    const deaData: LineData<Time>[] = points.map((p) => ({ time: p.time as UTCTimestamp, value: p.dea }));
    const histData: HistogramData<Time>[] = points.map((p) => ({
      time: p.time as UTCTimestamp,
      value: p.hist,
      color: p.hist >= 0 ? "rgba(239, 68, 68, 0.5)" : "rgba(34, 197, 94, 0.5)"
    }));

    difLine.setData(difData);
    deaLine.setData(deaData);
    histogramSeries.setData(histData);
    chart.timeScale().fitContent();

    const onResize = (): void => {
      if (!ref.current) return;
      chart.applyOptions({ width: ref.current.clientWidth });
    };

    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
    };
  }, [points]);

  return <div ref={ref} style={{ width: "100%", minHeight: 200, borderRadius: "var(--radius-md)" }} />;
}
