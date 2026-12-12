import { box, button, el, heading, icon, iconButton, muted, panel, svg } from "../dom";
import type { BatteryReading, DeviceSnapshot, SettingEntry } from "../types";
import { curve, type Update } from "./equalizer";
import { choices } from "./settings";
import { customize, deviceKey, identity, picture } from "./identity";

export const code = (model: string) => model.replace(/^Soundcore/, "");

export function hero(copy: HTMLElement, model = "", id = "") {
  const art = box("art");
  art.setAttribute("aria-hidden", "true");
  const wave = svg("svg", { viewBox: "0 0 600 300", preserveAspectRatio: "none", class: "wave" });
  for (let i = 0; i < 26; i++) {
    wave.append(svg("path", { d: `M0 ${228 + i * 3} C180 ${275 - i * 5}, 212 ${-58 + i * 6}, 350 ${140 + i * 3} S510 ${285 - i * 8}, 638 ${40 + i * 3}` }));
  }
  art.append(wave);
  art.append(picture(model, id));
  return el("section", "hero", copy, art);
}

export function welcome(scan: () => void, demo: () => void) {
  return hero(box("hero-copy", box("eyebrow", icon("bluetooth"), "Device setup"),
    el("h2", "", "Connect your earbuds"),
    muted("Scan for Soundcore controls or open Audio outputs on Windows to manage other brands."),
    box("row", button("Scan devices", "plus", scan, "btn primary"), button("Try demo", "circle-play", demo, "btn glass"))));
}

export function pairingSteps() {
  return panel(heading("How to connect", "bluetooth-connected"),
    box("steps", ...[
      ["power", "Turn on Bluetooth", "Enable Bluetooth on your computer."],
      ["headphones", "Enter pairing mode", "Open the case and put your earbuds in pairing mode."],
      ["mouse-pointer-click", "Select your device", "Scan and choose the matching Soundcore model."],
    ].map(([glyph, title, copy]) => box("step", box("tile", icon(glyph)), el("h4", "", title), muted(copy)))),
    muted("On Linux and macOS, pair in system Bluetooth settings before scanning." ));
}

function battery(label: string, reading: BatteryReading | null) {
  const track = el("meter");
  track.max = 100;
  track.value = reading?.percent ?? 0;
  track.setAttribute("aria-label", label + " battery");
  return box("cell" + (reading && reading.percent <= 20 ? " low" : ""),
    box("row", el("span", "", label), reading?.charging && icon("zap")),
    el("strong", "", reading ? reading.percent + "%" : "—"), reading && track);
}

export function overview(snapshot: DeviceSnapshot, sound: SettingEntry[], eq: SettingEntry[], update: Update,
  navigate: (page: "sound" | "eq") => void) {
  const { battery: b, model, modelName } = snapshot;
  const cells = b.left || b.right ? [battery("Left", b.left), battery("Right", b.right)] : [battery("Device", b.device)];
  if (b.case) cells.push(battery("Case", b.case));
  const key = snapshot.demo ? "" : deviceKey(snapshot.macAddress);
  const title = el("h2", "", (key && identity(key).alias) || modelName.replace(/^soundcore /i, ""));
  const banner = hero(box("hero-copy", box("eyebrow", icon("bluetooth-connected"), "Soundcore · " + code(model)),
    title, box("cells", ...cells)), model, key);
  if (key) banner.append(iconButton("Customize device", "pencil", () =>
    customize(key, model, modelName, () => {
      title.textContent = identity(key).alias || modelName.replace(/^soundcore /i, "");
      banner.querySelector("img")?.replaceWith(picture(model, key));
    })));
  const row = box("split");
  const mode = sound.find(e => e.id === "ambientSoundMode" && e.setting.type === "select");
  if (sound.length) {
    row.append(panel(heading("Sound modes", "waves", iconButton("Open sound modes", "chevron-right", () => navigate("sound"))),
      mode ? choices(mode, update) : button("Sound settings", "settings-2", () => navigate("sound"))));
  }
  if (eq.length) {
    const bands = eq.find(e => e.setting.type === "equalizer")?.setting;
    const preset = eq.find(e => e.setting.type === "presetEqualizerProfileSelect")?.setting;
    const custom = eq.find(e => e.id === "customEqualizerProfile")?.setting;
    const label = preset?.type === "presetEqualizerProfileSelect" && preset.value
      ? preset.select.localizedOptions[preset.select.options.indexOf(preset.value)] ?? preset.value
      : (custom?.type === "modifiableSelect" && custom.value) || "Custom";
    const open = () => navigate("eq");
    const preview = button("", "", open, "eq-preview");
    if (bands?.type === "equalizer") preview.append(curve(bands.setting, bands.value, true).chart);
    preview.append(box("row", icon("music-2"), label));
    row.append(panel(heading("Equalizer", "sliders-horizontal", iconButton("Open equalizer", "chevron-right", open)), preview));
  }
  return box("stack", banner, row);
}
