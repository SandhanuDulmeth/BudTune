import { box, button, el, heading, muted, panel, svg } from "../dom";
import type { EqualizerSpec, SettingEntry, SettingValue } from "../types";

export type Update = (id: string, value: SettingValue) => Promise<void>;

export function curve(spec: EqualizerSpec, levels: number[], compact = false) {
  const height = compact ? 86 : 172;
  const width = compact ? 360 : 720;
  const pad = compact ? 6 : 13;
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, class: "curve", "aria-hidden": "true" });
  const id = compact ? "mini-fill" : "eq-fill";
  const gradient = svg("linearGradient", { id, x2: 0, y2: 1 });
  gradient.append(svg("stop", { "stop-color": "currentColor", "stop-opacity": 0.45 }),
    svg("stop", { offset: 1, "stop-color": "currentColor", "stop-opacity": 0.01 }));
  chart.append(gradient);
  const y = (value: number) => pad + (height - 2 * pad) * (spec.max - value) / Math.max(1, spec.max - spec.min);
  const xs = levels.map((_, i) => levels.length === 1 ? width / 2 :
    pad + (width - 2 * pad) * i / (levels.length - 1));
  for (const x of xs) chart.append(svg("line", { x1: x, x2: x, y1: 0, y2: height }));
  for (const v of [spec.min, 0, spec.max]) chart.append(svg("line", { x1: 0, x2: width, y1: y(v), y2: y(v) }));
  const fill = svg("path", { fill: `url(#${id})` });
  const line = svg("path", { fill: "none", stroke: "currentColor", "stroke-width": compact ? 2 : 3 });
  const points = xs.map(x => svg("circle", { cx: x, r: compact ? 3.5 : 7 }));
  chart.append(fill, line, ...points);

  function paint(values: number[]) {
    if (!values.length) return;
    let path = "M0 " + y(values[0]);
    values.forEach((value, i) => {
      points[i].setAttribute("cy", String(y(value)));
      if (!i) path += ` L${xs[i]} ${y(value)}`;
      else {
        const mid = (xs[i - 1] + xs[i]) / 2;
        path += ` C${mid} ${y(values[i - 1])} ${mid} ${y(value)} ${xs[i]} ${y(value)}`;
      }
    });
    path += ` L${width} ${y(values[values.length - 1])}`;
    line.setAttribute("d", path);
    fill.setAttribute("d", path + ` V${height} H0 Z`);
  }
  paint(levels);
  return { chart, paint, points, height, pad };
}

export function equalizer(entry: SettingEntry, update: Update) {
  const s = entry.setting;
  if (s.type !== "equalizer") throw new Error("Expected an equalizer");
  const spec = s.setting;
  const original = s.value;
  const values = original.slice();
  const { chart, points, paint, pad, height } = curve(spec, values);
  const labels = box("bands");
  const db = (value: number) => (value / 10 ** spec.fractionDigits).toFixed(spec.fractionDigits);
  function adjust(index: number, level: number) {
    values[index] = level;
    paint(values);
    const band = labels.children[index];
    band.querySelector("output")!.value = db(level);
    band.querySelector("input")!.value = String(level);
  }
  // Preview locally throughout a drag. Send a single complete curve on release.
  function commit() {
    if (values.some((v, i) => v !== original[i])) {
      void update(entry.id, { type: "i16Vec", value: [...values] }).catch(() => {});
    }
  }
  points.forEach((point, index) => {
    const hz = spec.bandHz[index];
    const label = hz >= 1000 ? hz / 1000 + "k" : String(hz);
    const slider = el("input");
    Object.assign(slider, { type: "range", min: spec.min, max: spec.max, step: 1, disabled: s.readOnly });
    slider.setAttribute("aria-label", hz + " Hz gain");
    slider.oninput = () => adjust(index, slider.valueAsNumber);
    slider.onchange = commit;
    labels.append(el("label", "", el("span", "", label + " Hz"), slider, el("output", "", db(values[index]))));
    slider.value = String(values[index]);
    if (s.readOnly) return;
    point.style.cursor = "ns-resize";
    point.onpointerdown = e => {
      e.preventDefault();
      point.setPointerCapture(e.pointerId);
      point.onpointermove = move => {
        const rect = chart.getBoundingClientRect();
        const y = (move.clientY - rect.top) * height / rect.height;
        const ratio = Math.min(1, Math.max(0, (y - pad) / (height - 2 * pad)));
        adjust(index, Math.round(spec.max - ratio * (spec.max - spec.min)));
      };
      point.onlostpointercapture = () => { point.onpointermove = null; commit(); };
      point.onpointercancel = () => adjust(index, s.value[index]);
    };
  });
  const reset = button("Reset to flat", "rotate-ccw", () => {
    values.forEach((_, i) => adjust(i, Math.min(spec.max, Math.max(spec.min, 0))));
    commit();
  });
  return panel(heading(entry.label, "sliders-horizontal", s.readOnly ? undefined : reset),
    muted(s.readOnly ? "Select a custom profile to edit this curve." : "Drag a point or use the sliders to adjust gain in dB."),
    chart, labels);
}
