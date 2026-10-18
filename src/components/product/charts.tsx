"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ReactNode } from "react";
const Sales = dynamic(() => import("./charts-renderer").then(m => m.SalesPaceChart), { ssr: false });
const Prices = dynamic(() => import("./charts-renderer").then(m => m.PriceHistoryChart), { ssr: false });
const Spark = dynamic(() => import("./charts-renderer").then(m => m.Sparkline), { ssr: false });

/** Hidden details and off-screen charts must not download Recharts on the first viewport. */
function VisibleChart({ children, small = false }: { children: ReactNode; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "100px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} className={small ? "h-8 w-24" : "min-h-52 w-full"}>{visible ? children : <span className="sr-only">Chart loads when visible</span>}</div>;
}
export function SalesPaceChart(props: { data: Array<{ window: number; sold: number | null }> }) { return <VisibleChart><Sales {...props} /></VisibleChart>; }
export function PriceHistoryChart(props: { points: Array<{ capturedAt: string; price: number }>; currency: string }) { return <VisibleChart><Prices {...props} /></VisibleChart>; }
export function Sparkline(props: { values: number[] }) { return <VisibleChart small><Spark {...props} /></VisibleChart>; }
