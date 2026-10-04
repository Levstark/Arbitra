"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const axis = { fill: "var(--chart-axis)", fontSize: 11 };

function TooltipBox({ title, lines }: { title: string; lines: Array<[string, string]> }) {
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{title}</div>
      {lines.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 text-muted-foreground">
          <span>{k}</span>
          <span className="font-medium text-foreground tabular">{v}</span>
        </div>
      ))}
    </div>
  );
}

/** Average sales per day for each look-back window — a falling bar towards 1–7 days means slowing demand. */
export function SalesPaceChart({ data }: { data: Array<{ window: number; sold: number | null }> }) {
  const rows = data.filter((d) => d.sold !== null).map((d) => ({ label: `${d.window}d`, window: d.window, sold: d.sold!, pace: Math.round((d.sold! / d.window) * 100) / 100 }));
  if (!rows.length) return null;
  return (
    <div className="h-52 w-full" role="img" aria-label="Average sales per day by look-back window">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeWidth={1} />
          <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} />
          <YAxis tick={axis} axisLine={false} tickLine={false} allowDecimals width={44} />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.5 }}
            content={({ active, payload }) =>
              active && payload?.length ? (
                <TooltipBox
                  title={`Last ${payload[0].payload.window} day${payload[0].payload.window === 1 ? "" : "s"}`}
                  lines={[
                    ["Sold", String(payload[0].payload.sold)],
                    ["Avg per day", String(payload[0].payload.pace)],
                  ]}
                />
              ) : null
            }
          />
          <Bar dataKey="pace" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PriceHistoryChart({ points, currency }: { points: Array<{ capturedAt: string; price: number }>; currency: string }) {
  const sym = currency === "GBP" ? "£" : currency === "EUR" ? "€" : "$";
  const rows = points.map((p) => ({ t: new Date(p.capturedAt).getTime(), price: p.price }));
  if (rows.length < 2) return null;
  return (
    <div className="h-52 w-full" role="img" aria-label="Source price observations over time">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -6 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeWidth={1} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tick={axis}
            axisLine={false}
            tickLine={false}
            tickFormatter={(t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
          />
          <YAxis tick={axis} axisLine={false} tickLine={false} width={52} domain={["auto", "auto"]} tickFormatter={(v) => `${sym}${Number(v).toFixed(0)}`} />
          <Tooltip
            cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
            content={({ active, payload }) =>
              active && payload?.length ? (
                <TooltipBox
                  title={new Date(payload[0].payload.t).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
                  lines={[["Price", `${sym}${Number(payload[0].payload.price).toFixed(2)}`]]}
                />
              ) : null
            }
          />
          <Line type="monotone" dataKey="price" stroke="var(--series-1)" strokeWidth={2} dot={{ r: 4, fill: "var(--series-1)", stroke: "var(--card)", strokeWidth: 2 }} activeDot={{ r: 6, stroke: "var(--card)", strokeWidth: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const rows = values.map((v, i) => ({ i, v }));
  return (
    <div className="h-8 w-24" aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <Line type="monotone" dataKey="v" stroke="var(--series-1)" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
