import type { ReactNode } from 'react'
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives'

/** Categorical slots in fixed, validated order (see index.css / dataviz palette). */
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-8)']

const axisProps = {
  stroke: 'var(--chart-axis)',
  tick: { fill: 'var(--chart-axis)', fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const

function TooltipBox({ active, payload, label, format }: { active?: boolean; payload?: { name?: string; value?: number | string | null; color?: string }[]; label?: string | number; format?: (v: number) => string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
      {label != null && <div className="mb-1 font-medium text-foreground">{label}</div>}
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2 text-muted-foreground">
          <span className="size-2 rounded-full" style={{ background: p.color }} />
          <span>{p.name}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums text-foreground">
            {p.value == null ? 'N/A' : typeof p.value === 'number' && format ? format(p.value) : typeof p.value === 'number' ? p.value.toLocaleString() : p.value}
          </span>
        </div>
      ))}
    </div>
  )
}

export function ChartCard({ title, description, children, empty, emptyText = 'No data yet', action }: { title: string; description?: ReactNode; children: ReactNode; empty?: boolean; emptyText?: string; action?: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription className="mt-1">{description}</CardDescription>}
        </div>
        {action}
      </CardHeader>
      <CardContent>
        {empty ? (
          <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">{emptyText}</div>
        ) : (
          <div className="h-56">{children}</div>
        )}
      </CardContent>
    </Card>
  )
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="h-0.5 w-3 rounded-full" style={{ background: i.color, height: 3 }} />
          {i.label}
        </li>
      ))}
    </ul>
  )
}

export interface LineSeries {
  key: string
  label: string
  color?: string
}

export function TimeLineChart({ data, xKey, series, format, height = '100%', yDomain }: { data: Record<string, unknown>[]; xKey: string; series: LineSeries[]; format?: (v: number) => string; height?: number | `${number}%`; /** Fixed y range for fractional scores (e.g. [0, 1]); counts keep integer ticks. */ yDomain?: [number, number] }) {
  const colored = series.map((s, i) => ({ ...s, color: s.color ?? SERIES[i]! }))
  return (
    <div className="flex h-full flex-col">
      {colored.length > 1 && <Legend items={colored.map((s) => ({ label: s.label, color: s.color }))} />}
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height={height}>
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey={xKey} {...axisProps} minTickGap={24} tickFormatter={(v: string) => (typeof v === 'string' && v.length === 10 ? v.slice(5) : v)} />
            {yDomain
              ? <YAxis {...axisProps} domain={yDomain} allowDecimals ticks={[0, 0.25, 0.5, 0.75, 1].map((t) => yDomain[0] + t * (yDomain[1] - yDomain[0]))} width={44} tickFormatter={format} />
              : <YAxis {...axisProps} allowDecimals={false} width={44} tickFormatter={format} />}
            <Tooltip content={<TooltipBox format={format} />} cursor={{ stroke: 'var(--chart-axis)', strokeDasharray: '3 3' }} />
            {colored.map((s) => (
              <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }} connectNulls />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** Single-series bar chart. Horizontal layout is used for categorical labels. */
export function SimpleBarChart({ data, xKey, yKey, label, horizontal, color = SERIES[0], colorByIndex, format }: { data: Record<string, unknown>[]; xKey: string; yKey: string; label: string; horizontal?: boolean; color?: string; colorByIndex?: boolean; format?: (v: number) => string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      {horizontal ? (
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }} barCategoryGap={6}>
          <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
          <XAxis type="number" {...axisProps} allowDecimals={false} tickFormatter={format} />
          <YAxis type="category" dataKey={xKey} {...axisProps} width={110} tickFormatter={(v: string) => (v?.length > 16 ? `${v.slice(0, 15)}…` : v)} />
          <Tooltip content={<TooltipBox format={format} />} cursor={{ fill: 'var(--muted)', opacity: 0.5 }} />
          <Bar dataKey={yKey} name={label} fill={color} radius={[0, 4, 4, 0]} maxBarSize={22} stroke="var(--card)" strokeWidth={2}>
            {colorByIndex && data.map((_, i) => <Cell key={i} fill={SERIES[i % SERIES.length]} />)}
          </Bar>
        </BarChart>
      ) : (
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey={xKey} {...axisProps} minTickGap={16} tickFormatter={(v: string) => (typeof v === 'string' && v.length === 10 ? v.slice(5) : v)} />
          <YAxis {...axisProps} allowDecimals={false} width={44} tickFormatter={format} />
          <Tooltip content={<TooltipBox format={format} />} cursor={{ fill: 'var(--muted)', opacity: 0.5 }} />
          <Bar dataKey={yKey} name={label} fill={color} radius={[4, 4, 0, 0]} maxBarSize={28} stroke="var(--card)" strokeWidth={2}>
            {colorByIndex && data.map((_, i) => <Cell key={i} fill={SERIES[i % SERIES.length]} />)}
          </Bar>
        </BarChart>
      )}
    </ResponsiveContainer>
  )
}
