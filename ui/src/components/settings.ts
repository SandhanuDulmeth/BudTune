import { box, button, el, heading, iconButton, panel, textForm } from "../dom";
import type { SettingEntry, SettingValue } from "../types";
import { equalizer, type Update } from "./equalizer";

export function choices(entry: SettingEntry, update: Update) {
  const s = entry.setting;
  if (s.type !== "select" && s.type !== "presetEqualizerProfileSelect") throw new Error("Expected a choice");
  const modes = entry.id === "ambientSoundMode";
  const spec = s.type === "select" ? s.setting : s.select;
  return box(modes ? "modes" : "chips", ...spec.options.map((value, i) => {
    const glyph = /noise|anc/i.test(value) ? "shield-check" : /transparen/i.test(value) ? "ear" : "waves";
    const item = button(spec.localizedOptions[i] ?? value, modes ? glyph : "", () => {
      if (s.value !== value) void update(entry.id, { type: s.type === "select" ? "string" : "optionalString", value }).catch(() => {});
    }, modes ? "mode" : "chip");
    item.setAttribute("aria-pressed", String(s.value === value));
    return item;
  }));
}

function control({ id, label, setting: s }: SettingEntry, update: Update): HTMLElement {
  const name = el("span", "label", label);
  const send = (value: SettingValue) => { void update(id, value).catch(() => {}); };
  const row = (...items: HTMLElement[]) => box("setting row between", name, ...items);
  switch (s.type) {
    case "information": return row(el("span", "value", s.translatedValue || s.value));
    case "toggle": {
      const toggle = button("", "", () => send({ type: "bool", value: !s.value }), "switch");
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-label", label);
      toggle.setAttribute("aria-checked", String(s.value));
      return row(toggle);
    }
    case "select":
    case "optionalSelect":
    case "modifiableSelect": {
      const select = el("select");
      select.setAttribute("aria-label", label);
      if (s.type !== "select") select.add(new Option("None", ""));
      s.setting.options.forEach((opt, i) => select.add(new Option(s.setting.localizedOptions[i] ?? opt, opt)));
      select.value = s.value ?? "";
      select.onchange = () => send(s.type === "select" ? { type: "string", value: select.value }
        : { type: "optionalString", value: select.value || null });
      if (s.type !== "modifiableSelect") return row(select);
      const remove = iconButton("Delete profile", "trash-2", () => {
        if (s.value && confirm(`Delete profile “${s.value}”?`)) send({ type: "modifiableSelectCommand", value: { type: "remove", name: s.value } });
      });
      return box("setting stack", box("row between", name, box("row", select, s.value && remove)),
        textForm("Profile name", "Save profile", name => update(id, { type: "modifiableSelectCommand", value: { type: "add", name } })));
    }
    case "multiSelect":
    case "multiSelectWithRemove": {
      const remove = s.type === "multiSelectWithRemove";
      const options = s.setting.options.map((opt, i) => {
        const active = s.values.includes(opt);
        const text = s.setting.localizedOptions[i] ?? opt;
        const item = button(text, remove ? "trash-2" : "", () => {
          if (remove) {
            if (confirm(`Remove “${text}”?`)) send({ type: "multiSelectWithRemoveCommand", value: { type: "remove", name: opt } });
          } else {
            send({ type: "stringVec", value: active ? s.values.filter(v => v !== opt) : [...s.values, opt] });
          }
        }, "chip");
        if (!remove) item.setAttribute("aria-pressed", String(active));
        return item;
      });
      return box("setting stack", name, box("chips", ...options, !options.length && "No options available"));
    }
    case "action": return row(button("Run", "", () => {
      if (confirm(label + "?")) send({ type: "bool", value: true });
    }));
    case "i32Range":
    case "hueColorPicker": {
      const hue = s.type === "hueColorPicker";
      const spec = hue ? { start: 0, end: 360, step: 1 } : s.setting;
      const input = el("input", hue ? "hue" : "");
      Object.assign(input, { type: "range", min: spec.start, max: spec.end, step: spec.step || 1, value: hue ? s.hue : s.value });
      input.setAttribute("aria-label", label);
      const output = el("output", "", input.value);
      input.oninput = () => { output.value = input.value; };
      input.onchange = () => send({ type: hue ? "f32" : "i32", value: input.valueAsNumber });
      return box("setting stack", box("row between", name, output), input);
    }
    case "timeOfDay": {
      const time = el("input");
      time.type = "time";
      time.setAttribute("aria-label", label);
      time.valueAsNumber = s.minutesAfterMidnight * 60000;
      time.onchange = () => {
        if (Number.isFinite(time.valueAsNumber)) send({ type: "i32", value: time.valueAsNumber / 60000 });
      };
      return row(time);
    }
    case "importString":
      return box("setting stack", name, textForm("Paste exported JSON", "Import", async value => {
        if (!s.confirmationMessage || confirm(s.confirmationMessage)) await update(id, { type: "string", value });
      }));
    case "equalizer": return equalizer({ id, label, setting: s }, update);
    case "presetEqualizerProfileSelect": return choices({ id, label, setting: s }, update);
  }
}

export function settings(title: string, entries: SettingEntry[], update: Update, glyph = "settings-2") {
  return panel(heading(title, glyph), ...entries.map(entry => {
    const node = control(entry, update);
    node.dataset.setting = entry.id;
    return node;
  }));
}

export function soundPage(entries: SettingEntry[], update: Update) {
  const mode = entries.find(e => e.id === "ambientSoundMode" && e.setting.type === "select");
  const other = entries.filter(e => e !== mode);
  return box("stack", mode && panel(heading(mode.label, "waves"), choices(mode, update)),
    other.length > 0 && settings("Sound settings", other, update));
}

export function eqPage(entries: SettingEntry[], update: Update) {
  const groups: HTMLElement[] = [];
  for (const e of entries) {
    if (e.setting.type === "equalizer") groups.push(equalizer(e, update));
    if (e.setting.type === "presetEqualizerProfileSelect") groups.push(panel(heading("EQ presets", "music-2"), choices(e, update)));
  }
  const others = entries.filter(e => !["equalizer", "presetEqualizerProfileSelect"].includes(e.setting.type));
  if (others.length) groups.push(settings("Custom profiles", others, update));
  return box("stack", ...groups);
}

export function controlsPage(entries: SettingEntry[], update: Update) {
  const sides = ["Left", "Right"].map(side => {
    const items = entries.filter(e => e.id.toLowerCase().startsWith(side.toLowerCase()));
    return items.length ? settings(side + " earbud", items, update, "fingerprint") : null;
  });
  const shared = entries.filter(e => !/^(left|right)/i.test(e.id));
  return box("stack", box("split controls", ...sides), shared.length > 0 && settings("Shared controls", shared, update));
}
