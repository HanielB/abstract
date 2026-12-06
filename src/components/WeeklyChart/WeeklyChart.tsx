import React, { useContext, useMemo, useRef, useState } from "react";
import {
  Chart as ChartJS,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
} from "chart.js";
import { Line } from "react-chartjs-2";
import { MoviesContext } from "../../services/context";
import "./WeeklyChart.css";

ChartJS.register(LineElement, PointElement, CategoryScale, LinearScale, Tooltip);

const FIRST_YEAR = 2017;
const MAX = 4;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const FONT = "Inter, system-ui, sans-serif";

// The site's palette: the header gold, then Letterboxd's blue and orange, and a
// magenta in place of Letterboxd's green, which protanopes can't tell from the
// gold. The panel is the #14181c of the lists popup. Canvas colors must be hex:
// it can't read the card's CSS variables.
const T = {
  pal: ["#f5cc5b", "#40bcf4", "#ff8000", "#e24d8b"],
  lo: "#445566",
  grid: "#232b33",
  tick: "#8899aa",
  axis: "#445566",
  ink: "#ccddee",
  pin: "#667788",
  frame: "rgba(64, 188, 244, 0.1)",
  surf: "#14181c",
};

type Mode = "all" | "first";
type Gran = "day" | "week" | "month";
type Series = Record<string, number[]>;

const MODES: Mode[] = ["all", "first"];
const GRANS: Gran[] = ["day", "week", "month"];
const GRAN_LABEL: Record<Gran, string> = { day: "Days", week: "Weeks", month: "Months" };
const UNIT: Record<Gran, string> = { day: "day", week: "wk", month: "mo" };

// Weeks are 7-day blocks from Jan 1; days 365-366 fold into week 52 (not ISO weeks).
const WEEKS = 52;
// Days follow a leap year's calendar, so a date lines up across years; slot 59
// is Feb 29, which adds nothing outside leap years.
const DAYS = 366;
const FEB29 = 59;
const SIZE: Record<Gran, number> = { day: DAYS, week: WEEKS, month: 12 };

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const slotOf = (m: number, d: number) => (Date.UTC(2000, m - 1, d) - Date.UTC(2000, 0, 1)) / 86400000;
function slotDate(s: number) {
  const d = new Date(Date.UTC(2000, 0, 1 + s));
  return { m: d.getUTCMonth(), d: d.getUTCDate() };
}
const fmtSlot = (s: number) => `${MONTHS[slotDate(s).m]} ${slotDate(s).d}`;

function weekOf(date: string): number {
  const y = +date.slice(0, 4);
  const doy = (Date.UTC(y, +date.slice(5, 7) - 1, +date.slice(8, 10)) - Date.UTC(y, 0, 1)) / 86400000 + 1;
  return Math.min(WEEKS, Math.floor((doy - 1) / 7) + 1);
}

function bucketOf(g: Gran, date: string): number {
  if (g === "day") return slotOf(+date.slice(5, 7), +date.slice(8, 10));
  if (g === "month") return +date.slice(5, 7) - 1;
  return weekOf(date) - 1;
}

// First and last day slot a bucket covers (weeks by a non-leap year's days),
// and the bucket a day slot falls in: used to carry a zoom across units.
function slotRange(g: Gran, i: number): [number, number] {
  if (g === "day") return [i, i];
  if (g === "month") return [slotOf(i + 1, 1), i === 11 ? DAYS - 1 : slotOf(i + 2, 1) - 1];
  const slot = (doy: number) => (doy <= 59 ? doy - 1 : doy);
  return [slot(7 * i + 1), i === WEEKS - 1 ? DAYS - 1 : slot(7 * i + 7)];
}
function bucketOfSlot(g: Gran, s: number): number {
  if (g === "day") return s;
  if (g === "month") return slotDate(s).m;
  const doy = s < FEB29 ? s + 1 : s === FEB29 ? 59 : s;
  return Math.min(WEEKS - 1, Math.floor((doy - 1) / 7));
}

// From the first day of week w1 to the last day of week w2: "Mar 19–25", or
// "Feb 26–Mar 4" across a month boundary; week 52 runs to Dec 31.
function weekSpan(w1: number, w2: number, year: number): string {
  const start = new Date(Date.UTC(year, 0, 1 + (w1 - 1) * 7));
  const end = w2 === WEEKS ? new Date(Date.UTC(year, 11, 31)) : new Date(Date.UTC(year, 0, w2 * 7));
  const fmt = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  return `${fmt(start)}–${start.getUTCMonth() === end.getUTCMonth() ? end.getUTCDate() : fmt(end)}`;
}

const shortLabel = (g: Gran, i: number) => (g === "day" ? fmtSlot(i) : g === "week" ? `W${i + 1}` : MONTHS[i]);

// The readout heading for buckets a..i.
function spanLabel(g: Gran, a: number, i: number, year: number): string {
  if (g === "week") {
    return a === i
      ? `Week ${i + 1} · ${weekSpan(i + 1, i + 1, year)}`
      : `Weeks ${a + 1}–${i + 1} · ${weekSpan(a + 1, i + 1, year)}`;
  }
  if (g === "month") return a === i ? MONTH_NAMES[i] : `${MONTH_NAMES[a]}–${MONTH_NAMES[i]}`;
  if (a === i) return fmtSlot(i);
  return `${fmtSlot(a)}–${slotDate(a).m === slotDate(i).m ? slotDate(i).d : fmtSlot(i)}`;
}

// Small colored square and last visible value at the end of each highlighted
// line (the frame's last bucket when zoomed), pushed apart to at least 14px vertically.
const endLabels = {
  id: "endLabels",
  afterDatasetsDraw(chart: any, _args: any, opts: any) {
    const items: { color: string; v: number; x: number; py: number }[] = [];
    chart.data.datasets.forEach((ds: any, i: number) => {
      if (!ds.highlighted) return;
      const pts = chart.getDatasetMeta(i).data;
      const k = Math.min(pts.length - 1, opts.to);
      const p = pts[k];
      if (p && k >= opts.from) items.push({ color: ds.borderColor, v: ds.data[k], x: p.x, py: p.y });
    });
    items.sort((a, b) => a.py - b.py);
    for (let i = 1; i < items.length; i++) {
      if (items[i].py - items[i - 1].py < 14) items[i].py = items[i - 1].py + 14;
    }
    const ctx = chart.ctx;
    ctx.save();
    ctx.font = `500 11px ${FONT}`;
    ctx.textBaseline = "middle";
    items.forEach((it) => {
      const lx = Math.min(it.x + 6, chart.chartArea.right + 6);
      ctx.fillStyle = it.color;
      ctx.fillRect(lx, it.py - 4, 8, 8);
      ctx.fillStyle = opts.ink;
      ctx.fillText(it.v, lx + 11, it.py);
    });
    ctx.restore();
  },
};

// Shaded frame between the pinned bucket and the hovered one (a second click
// zooms into it), and a dashed vertical line at the pinned bucket.
const marks = {
  id: "marks",
  beforeDatasetsDraw(chart: any, _args: any, opts: any) {
    const { pinned, hover } = opts ?? {};
    if (pinned == null || hover == null || hover === pinned) return;
    const { ctx, chartArea, scales } = chart;
    const x1 = scales.x.getPixelForValue(Math.min(pinned, hover));
    const x2 = scales.x.getPixelForValue(Math.max(pinned, hover));
    ctx.save();
    ctx.fillStyle = opts.frame;
    ctx.fillRect(x1, chartArea.top, x2 - x1, chartArea.bottom - chartArea.top);
    ctx.restore();
  },
  afterDatasetsDraw(chart: any, _args: any, opts: any) {
    if (opts?.pinned == null) return;
    const { ctx, chartArea, scales } = chart;
    const px = scales.x.getPixelForValue(opts.pinned);
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = opts.color;
    ctx.lineWidth = 1;
    ctx.moveTo(px, chartArea.top);
    ctx.lineTo(px, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

export default function WeeklyChart() {
  const { master } = useContext(MoviesContext);

  const [mode, setMode] = useState<Mode>("all");
  const [gran, setGran] = useState<Gran>("week");
  // year -> palette slot; undefined until touched, meaning "latest year in slot 0".
  const [slots, setSlots] = useState<Record<string, number> | undefined>(undefined);
  const [hint, setHint] = useState("");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pinIdx, setPinIdx] = useState<number | null>(null);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const chartRef = useRef<any>(null);

  const currentYear = new Date().getFullYear();

  const { D, Y, lastDate } = useMemo(() => {
    const counts = {} as Record<Gran, Record<Mode, Map<number, number[]>>>;
    for (const g of GRANS) counts[g] = { all: new Map(), first: new Map() };
    let latest = "";
    for (const movie of (master as any)?.movies ?? []) {
      for (const entry of movie.diary ?? []) {
        const date: string = entry.date?.substring(0, 10) ?? "";
        const year = +date.slice(0, 4);
        if (!date || year < FIRST_YEAR || year > currentYear) continue;
        for (const g of GRANS) {
          const b = bucketOf(g, date);
          for (const m of MODES) {
            if (m === "first" && entry.rewatch) continue;
            if (!counts[g][m].has(year)) counts[g][m].set(year, new Array(SIZE[g]).fill(0));
            counts[g][m].get(year)![b]++;
          }
        }
        if (year === currentYear && date > latest) latest = date;
      }
    }
    const years: string[] = [];
    for (let y = FIRST_YEAR; y <= currentYear; y++) {
      if (y === currentYear && !latest) continue;
      years.push(`${y}`);
    }
    const D = {} as Record<Gran, Record<Mode, Series>>;
    for (const g of GRANS) {
      // The current year's line ends at the bucket of its last logged film.
      const lastIdx = latest ? bucketOf(g, latest) : -1;
      D[g] = { all: {}, first: {} };
      for (const m of MODES) {
        for (const y of years) {
          const per = counts[g][m].get(+y) ?? new Array(SIZE[g]).fill(0);
          let s = 0;
          const cum = per.map((n) => (s += n));
          D[g][m][y] = +y === currentYear ? cum.slice(0, lastIdx + 1) : cum;
        }
      }
    }
    return { D, Y: years, lastDate: latest };
  }, [master, currentYear]);

  if (Y.length === 0) return null;

  const N = SIZE[gran];
  const slot: Record<string, number> = slots ?? { [Y[Y.length - 1]]: 0 };
  const col = (y: string) => (slot[y] != null ? T.pal[slot[y]] : T.lo);
  const sel = Y.filter((y) => slot[y] != null);
  const raw = D[gran][mode];

  function toggle(y: string) {
    setHint("");
    const next = { ...slot };
    if (next[y] != null) {
      delete next[y];
    } else {
      const used = Object.values(next);
      const free = [0, 1, 2, 3].find((s) => !used.includes(s));
      if (free == null) {
        setHint(`Up to ${MAX} years at once. Tap one to remove it first.`);
        return;
      }
      next[y] = free;
    }
    setSlots(next);
  }

  // Switching units keeps a zoom on the same stretch of the year.
  function switchGran(g: Gran) {
    if (g === gran) return;
    if (zoom) {
      const a = bucketOfSlot(g, slotRange(gran, zoom[0])[0]);
      const b = bucketOfSlot(g, slotRange(gran, zoom[1])[1]);
      setZoom(a < b ? [a, b] : null);
    }
    setPinIdx(null);
    setHoverIdx(null);
    setGran(g);
  }

  const [zA, zB] = zoom ?? [0, N - 1];
  // Zoomed, everything restarts at the frame's first bucket: the value at bucket
  // k counts the films from the start of bucket zA to the end of bucket k. A line
  // that ended before the frame starts has nothing to show.
  const data: Record<string, (number | null)[]> = {};
  for (const y of Y) {
    const d = raw[y];
    const base = zA > 0 ? d[zA - 1] : 0;
    data[y] = !zoom ? d : base == null ? [] : d.map((v, k) => (k < zA ? null : v - base));
  }
  const valueAt = (y: string, i: number): number | null => data[y][i] ?? null;
  const rank = (y: string, i: number) => {
    const v = valueAt(y, i)!;
    return 1 + Y.filter((o) => (valueAt(o, i) ?? -1) > v).length;
  };
  // Average per unit of a value at bucket i, over the units it counts (in days,
  // Feb 29 isn't one outside leap years).
  const perUnit = (films: number, y: string, i: number) => {
    const skip = gran === "day" && !isLeap(+y) && zA <= FEB29 && i >= FEB29 ? 1 : 0;
    return `${(films / Math.max(1, i - zA + 1 - skip)).toFixed(2)}/${UNIT[gran]}`;
  };

  // With the mouse off the chart, a zoomed view reads out the whole frame.
  const idx = hoverIdx ?? pinIdx ?? (zoom ? zB : null);
  const framing = pinIdx != null && hoverIdx != null && hoverIdx !== pinIdx;

  // Zoomed: fit the y-axis to the values inside the frame; Chart.js rounds the
  // suggested maximum out to a whole tick.
  let yZoom: { beginAtZero: true; suggestedMax: number } | null = null;
  if (zoom) {
    const vals = Y.flatMap((y) => data[y].slice(zA, zB + 1)).filter((v): v is number => v != null);
    yZoom = { beginAtZero: true, suggestedMax: Math.max(0, ...vals) + 1 };
  }

  const span = zB - zA + 1;
  const weekStep = !zoom ? 4 : span <= 12 ? 1 : span <= 26 ? 2 : 4;
  const dayStep = span <= 16 ? 1 : span <= 40 ? 3 : 7;
  // the tick value is the bucket's index
  function tick(v: number): string {
    if (gran === "month") return MONTHS[v];
    if (gran === "week") {
      return v === zA || (zoom ? (v - zA) % weekStep === 0 : (v + 1) % 4 === 0) ? `W${v + 1}` : "";
    }
    const { m, d } = slotDate(v);
    if (!zoom || span > 120) return d === 1 ? MONTHS[m] : "";
    if ((v - zA) % dayStep !== 0) return "";
    return v === zA || slotDate(v - dayStep).m !== m ? `${MONTHS[m]} ${d}` : `${d}`;
  }

  const chartData = {
    labels: Array.from({ length: N }, (_, i) => `${i + 1}`),
    datasets: Y.map((y) => {
      const on = slot[y] != null;
      return {
        label: y,
        data: data[y],
        highlighted: on,
        borderColor: col(y),
        borderWidth: on ? 2.25 : 1.1,
        pointRadius: 0,
        pointHoverRadius: on ? 4 : 0,
        pointHitRadius: 0,
        pointBackgroundColor: col(y),
        pointBorderColor: T.surf,
        pointBorderWidth: 2,
        tension: 0,
        borderCapStyle: "round" as const,
        borderJoinStyle: "round" as const,
        order: on ? 0 : 1,
      };
    }),
  };

  const options: any = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: "index", intersect: false },
    layout: { padding: { top: 10, right: 40 } },
    plugins: {
      legend: { display: false },
      tooltip: { enabled: false },
      endLabels: { ink: T.ink, from: zA, to: zB },
      marks: { pinned: pinIdx, hover: hoverIdx, color: T.pin, frame: T.frame },
    },
    scales: {
      x: {
        // Half a bucket of room on each side, so the first and last buckets get
        // whole columns to hover and click instead of half of one.
        offset: true,
        min: zoom ? `${zA + 1}` : undefined,
        max: zoom ? `${zB + 1}` : undefined,
        grid: { display: false },
        border: { color: T.axis },
        ticks: {
          color: T.tick,
          font: { family: FONT, size: 11 },
          autoSkip: false,
          maxRotation: 0,
          callback: tick,
        },
      },
      y: {
        ...(yZoom ?? { beginAtZero: true, suggestedMax: 210 }),
        grid: { color: T.grid },
        border: { display: false },
        ticks: { color: T.tick, font: { family: FONT, size: 11 }, stepSize: yZoom ? undefined : 50 },
      },
    },
  };

  // Chart.js only reports events inside the plot area, which cuts the first and
  // last buckets' columns in half; map the pointer to a bucket ourselves, over
  // the plot and the labels under it.
  function bucketAt(e: React.MouseEvent): number | null {
    const chart = chartRef.current;
    if (!chart) return null;
    const rect = chart.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const sx = chart.scales.x;
    if (y < chart.chartArea.top || y > rect.height) return null;
    const half = sx.max > sx.min ? (sx.getPixelForValue(sx.min + 1) - sx.getPixelForValue(sx.min)) / 2 : 20;
    if (x < sx.getPixelForValue(sx.min) - half || x > sx.getPixelForValue(sx.max) + half) return null;
    return Math.max(sx.min, Math.min(sx.max, Math.round(sx.getValueForPixel(x))));
  }

  function clickBucket(i: number) {
    if (pinIdx == null) {
      setPinIdx(i);
    } else if (pinIdx === i) {
      setPinIdx(null);
    } else {
      setZoom([Math.min(pinIdx, i), Math.max(pinIdx, i)]);
      setPinIdx(null);
    }
  }

  const Square = ({ y }: { y: string }) => <span className="wk-sq" style={{ background: col(y) }} />;

  let head: string;
  let items: React.ReactNode[];
  if (idx == null) {
    head = sel.length ? "Latest" : "Tap years to highlight";
    items = sel.map((y) => {
      const d = raw[y];
      const v = d[d.length - 1];
      return (
        <span className="wk-ri" key={y}>
          <Square y={y} />
          {y} <b>{v}</b> · {perUnit(v, y, d.length - 1)}
        </span>
      );
    });
  } else {
    head = spanLabel(gran, zoom && idx > zA ? zA : idx, idx, currentYear);
    if (framing) {
      const [a, b] = [Math.min(pinIdx!, hoverIdx!), Math.max(pinIdx!, hoverIdx!)];
      head += ` · click to zoom into ${shortLabel(gran, a)}–${shortLabel(gran, b)}`;
    }
    items = sel.map((y) => {
      const v = valueAt(y, idx);
      // A line that ends before this bucket (the current year) shows what it has
      // up to its last bucket, unranked.
      const last = data[y].length - 1;
      const early = v == null && last >= zA ? valueAt(y, last) : null;
      return (
        <span className="wk-ri" key={y}>
          <Square y={y} />
          {y}{" "}
          {v != null ? (
            <>
              <b>{v}</b> (#{rank(y, idx)}) · {perUnit(v, y, idx)}
            </>
          ) : early != null ? (
            <>
              <b>{early}</b> · {perUnit(early, y, last)} (to {shortLabel(gran, last)})
            </>
          ) : (
            "–"
          )}
        </span>
      );
    });
    if (!sel.length) {
      const top = Y.filter((y) => valueAt(y, idx) != null).sort((a, b) => valueAt(b, idx)! - valueAt(a, idx)!)[0];
      if (top) {
        const v = valueAt(top, idx)!;
        items = [
          <span className="wk-ri" key="top">
            top: {top} <b>{v}</b> · {perUnit(v, top, idx)}
          </span>,
        ];
      }
    }
  }

  const unitName = gran;
  const zoomStart = gran === "day" ? fmtSlot(zA) : `the start of ${gran === "week" ? `W${zA + 1}` : MONTH_NAMES[zA]}`;
  const ariaTotals = sel.map((y) => `${y}: ${raw[y][raw[y].length - 1]}`).join(", ");
  const lastDay = lastDate
    ? `${MONTHS[+lastDate.slice(5, 7) - 1]} ${+lastDate.slice(8, 10)}`
    : "";

  return (
    <div className="wk">
      <div className="wk-bar">
        {MODES.map((m) => (
          <button key={m} className={"wk-seg" + (mode === m ? " on" : "")} onClick={() => setMode(m)}>
            {m === "all" ? "All viewings" : "First watches"}
          </button>
        ))}
        <span className="wk-div" />
        {GRANS.map((g) => (
          <button key={g} className={"wk-seg" + (gran === g ? " on" : "")} onClick={() => switchGran(g)}>
            {GRAN_LABEL[g]}
          </button>
        ))}
        <span className="wk-spacer" />
        {zoom && (
          <button className="wk-seg" onClick={() => setZoom(null)}>
            Reset zoom
          </button>
        )}
        {pinIdx != null && (
          <button className="wk-seg" onClick={() => setPinIdx(null)}>
            Unpin {shortLabel(gran, pinIdx)}
          </button>
        )}
        <button
          className="wk-seg"
          onClick={() => {
            setSlots({});
            setHint("");
          }}
        >
          Clear
        </button>
      </div>
      <div className="wk-chips">
        {Y.map((y) => {
          const on = slot[y] != null;
          return (
            <button key={y} className={"wk-ch" + (on ? " on" : "")} aria-pressed={on} onClick={() => toggle(y)}>
              <Square y={y} />
              {y}
            </button>
          );
        })}
      </div>
      <div className="wk-hint">{hint}</div>
      <div className="wk-read">
        <div className="wk-read-head">{head}</div>
        {items}
      </div>
      <div
        className="wk-canvas"
        onMouseMove={(e) => setHoverIdx(bucketAt(e))}
        onMouseLeave={() => setHoverIdx(null)}
        onClick={(e) => {
          const i = bucketAt(e);
          if (i != null) clickBucket(i);
        }}
      >
        <Line
          ref={chartRef}
          data={chartData}
          options={options}
          plugins={[endLabels, marks]}
          role="img"
          aria-label={
            `Line chart of cumulative films logged by ${unitName} of the year, one line per year` +
            (ariaTotals ? `. Latest totals: ${ariaTotals}.` : ".")
          }
          fallbackContent={`Cumulative films by ${unitName}, one line per year.`}
        />
      </div>
      <div className="wk-foot">
        {gran === "week" && "Weeks are 7-day blocks from Jan 1; days 365–366 fold into week 52. "}
        {gran === "day" && "Days line up by calendar date; outside leap years Feb 29 adds nothing. "}
        {lastDay && `${currentYear} runs to its last logged film, ${lastDay}. `}
        Click a {unitName} to pin it, then a second {unitName} to zoom into the {unitName}s between.
        {zoom && ` Zoomed in, the lines and stats count only the films from ${zoomStart}.`}
      </div>
    </div>
  );
}
