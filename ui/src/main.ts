import "./index.css";
import { api } from "./api";
import { box, button, el, heading, icon, iconButton, muted, panel, toast } from "./dom";
import { code, overview, pairingSteps, welcome } from "./components/dashboard";
import { discover } from "./components/discovery";
import { controlsPage, eqPage, settings, soundPage } from "./components/settings";
import { presetPanel } from "./components/presets";
import { customize, deviceKey, identity, picture } from "./components/identity";
import { outputs } from "./components/outputs";
import type { Update } from "./components/equalizer";
import type { DeviceModelInfo, DeviceSnapshot, PairedDeviceInfo, QuickPreset } from "./types";

const tabs = {
  devices: ["My devices", "headphones"],
  outputs: ["Audio outputs", "volume-2"],
  overview: ["Overview", "layout-dashboard"],
  sound: ["Sound modes", "waves"],
  eq: ["Equalizer", "sliders-horizontal"],
  controls: ["Controls", "fingerprint"],
  settings: ["Device settings", "settings-2"],
  profiles: ["Device profiles", "book-open"],
  help: ["Pairing help", "circle-help"],
} as const;
type Page = keyof typeof tabs;
const root = document.getElementById("root")!;
const main = el("main");
const sidebar = el("aside");
const shell = box("shell", sidebar, main);
root.append(shell);

let page: Page = "devices";
let models: DeviceModelInfo[] = [];
const windows = navigator.userAgent.includes("Windows");
let paired: PairedDeviceInfo[] = [];
let snapshot: DeviceSnapshot | null = null;
let presets: QuickPreset[] = [];
let epoch = 0;
let target = "";
let pending = false;
let pointerDown = false;
let dirty = false;
let frame = 0;

function busy(value: boolean) {
  pending = shell.inert = value;
  shell.classList.toggle("pending", value);
  shell.setAttribute("aria-busy", String(value));
}

function go(next: Page) {
  page = next;
  render(true);
}

// Coalesce replies and notifications. Never replace a captured drag target.
function invalidate() {
  dirty = true;
  if (!frame) frame = requestAnimationFrame(() => {
    frame = 0;
    if (dirty && !pointerDown && !pending) render();
  });
}
window.addEventListener("pointerdown", () => { pointerDown = true; }, true);
function finishPointer() {
  pointerDown = false;
  if (dirty) invalidate();
}
for (const event of ["pointerup", "pointercancel", "blur"]) window.addEventListener(event, finishPointer);

function reset() {
  ++epoch;
  target = "";
  snapshot = null;
  presets = [];
  document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach(d => d.close());
  busy(false);
  go("devices");
}

async function disconnect() {
  busy(true);
  try { await api.disconnectDevice(); reset(); }
  catch (e) { busy(false); toast(e); }
}

async function refreshPaired() {
  try { paired = await api.listPairedDevices(); }
  catch (e) { toast(e); }
}

async function connect(mac: string) {
  if (pending || snapshot) return;
  const session = ++epoch;
  target = mac;
  busy(true);
  const status = box("connecting", icon("loader-circle"), mac === "demo" ? "Starting demo…" : "Connecting…");
  status.setAttribute("role", "status");
  (document.querySelector("dialog[open]") ?? document.body).append(status);
  try {
    if (mac !== "demo") await refreshPaired();
    const initial = await (mac === "demo" ? api.startDemo() : api.connectDevice(mac));
    if (session !== epoch) return;
    snapshot ??= initial;
    const saved = await api.listQuickPresets().catch(e => { toast(e); return []; });
    if (session !== epoch) return;
    presets = saved;
    go("overview");
  } catch (e) {
    if (session === epoch) {
      target = "";
      snapshot = null;
      go("devices");
      throw e;
    }
  } finally {
    status.remove();
    if (session === epoch) busy(false);
  }
}

let writeCount = 0;
async function change(command: () => Promise<DeviceSnapshot>) {
  const session = epoch;
  const seq = ++writeCount;
  try {
    const result = await command();
    if (session === epoch && seq === writeCount && result.connected) snapshot = result;
  } catch (e) {
    if (session === epoch) toast(e);
    throw e;
  } finally {
    if (session === epoch) invalidate();
  }
}
const update: Update = (settingId, value) => change(() => api.setSettingValues([{ settingId, value }]));

function scan() { discover(models, connect); }
function demo() { void connect("demo").catch(toast); }
function bluetooth() { void api.openBluetoothSettings().catch(toast); }

function devices() {
  const rows = paired.map(d => {
    const key = deviceKey(d.macAddress);
    const active = snapshot?.macAddress === d.macAddress;
    const remove = iconButton("Remove " + d.modelName, "trash-2", async () => {
      if (!confirm(`Remove ${d.modelName} from BudTune? Your system Bluetooth pairing will stay intact.`)) return;
      busy(true);
      try { await api.unpairDevice(d.macAddress); await refreshPaired(); render(); }
      catch (e) { toast(e); }
      finally { busy(false); }
    });
    const open = button(active ? "Open" : "Connect", active ? "chevron-right" : "bluetooth",
      () => active ? go("overview") : void connect(d.macAddress).catch(toast), "btn primary");
    open.disabled = !!snapshot && !active;
    const legacy = iconButton("Import legacy presets and EQ", "book-open", async () => {
      if (!confirm("Copy missing presets and EQ from the older shared model library to this device? Existing names will be kept.")) return;
      busy(true);
      try { toast("Imported " + await api.importLegacy(d.macAddress) + " profiles", false); }
      catch (e) { toast(e); }
      finally { busy(false); }
    });
    return box("setting row", picture(d.model, key),
      box("grow", el("h4", "", identity(key).alias || d.modelName), muted(code(d.model) + " · " + d.macAddress.slice(-5))),
      iconButton("Customize " + d.modelName, "pencil", () => customize(key, d.model, d.modelName, () => render())),
      !active && legacy,
      !active && remove, open);
  });
  return box("stack",
    !snapshot && welcome(scan, demo),
    snapshot && panel(heading(snapshot.demo ? "Demo device" : "Connected device", "bluetooth-connected"),
      box("row between", el("h3", "", snapshot.modelName), button("Overview", "chevron-right", () => go("overview"))),
      muted("Disconnect before connecting a different device.")),
    rows.length > 0 && panel(heading("Saved devices", "headphones"), ...rows),
    !rows.length && !snapshot && pairingSteps(),
    !snapshot && button("Browse device profiles", "book-open", () => go("profiles"), "link"));
}

function profiles() {
  const search = el("input");
  search.type = "search";
  search.placeholder = "Search by model name or code";
  search.setAttribute("aria-label", search.placeholder);
  const list = box("profiles");
  function filter() {
    const query = search.value.trim().toLowerCase();
    const results = models.filter(m => (m.id + " " + m.name).toLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    list.replaceChildren(...results.map(m => box("profile row", picture(m.id),
      box("grow", el("strong", "", m.name.replace(/^Soundcore /i, "")), muted(code(m.id))))));
    if (!results.length) list.append(muted("No matching profiles."));
  }
  search.oninput = filter;
  filter();
  return panel(heading("Available profiles", "book-open"),
    muted("Match the model code on your device or case. Features vary by firmware."), search, list);
}

function navigation(available: Page[]) {
  const nav = el("nav");
  for (const key of available) {
    const [title, glyph] = tabs[key];
    const node = button(title, glyph, () => go(key), "nav");
    if (page === key) node.setAttribute("aria-current", "page");
    nav.append(node);
  }
  return nav;
}

function render(navigated = false) {
  dirty = false;
  const device = snapshot;
  const groups = device?.categories.filter(c => c.settings.length) ?? [];
  const entries = (id: string) => groups.find(c => c.id === id)?.settings ?? [];
  const sound = entries("soundModes");
  const eq = [...entries("equalizer"), ...entries("equalizerImportExport")];
  const controls = entries("buttonConfiguration");
  const more = groups.filter(c => !["soundModes", "equalizer", "equalizerImportExport", "buttonConfiguration"].includes(c.id));
  const available: Page[] = [];
  if (device) {
    available.push("overview");
    if (sound.length) available.push("sound");
    if (eq.length) available.push("eq");
    if (controls.length) available.push("controls");
    if (more.length) available.push("settings");
  }
  const tools: Page[] = ["devices"];
  if (windows) tools.push("outputs");
  tools.push("profiles", "help");
  if (!available.includes(page) && !tools.includes(page)) page = device ? "overview" : "devices";
  const session = epoch;
  function content() {
    switch (page) {
      case "devices": return devices();
      case "outputs": return outputs();
      case "profiles": return profiles();
      case "help": return box("stack", pairingSteps(), panel(heading("Having trouble?", "circle-help"),
        muted("Wake the earbuds and check that they are connected for audio. If you see similar device names, compare the model code on your case."),
        box("row", button("Bluetooth settings", "settings-2", bluetooth), !device && button("Scan again", "refresh-cw", scan, "btn primary"))));
      case "overview": return box("stack", overview(device!, sound, eq, update, go),
        presetPanel(device!, presets, next => {
          if (session === epoch) { presets = next; invalidate(); }
        }, name => {
          void change(() => api.activateQuickPreset(name)).then(() => {
            if (session === epoch) toast(`Applied “${name}”`, false);
          }).catch(() => {});
        }));
      case "sound": return soundPage(sound, update);
      case "eq": return eqPage(eq, update);
      case "controls": return controlsPage(controls, update);
      case "settings": return box("stack", ...more.map(c => settings(c.label, c.settings, update)));
    }
  }

  const scroll = navigated ? 0 : main.scrollTop;
  const navScroll = sidebar.scrollTop;
  const focused = document.activeElement;
  const selection = focused instanceof HTMLInputElement && focused.selectionStart !== null
    ? [focused.selectionStart, focused.selectionEnd] as const : null;
  const focusables = "button,input,select";
  const focusIndex = [...shell.querySelectorAll(focusables)].indexOf(document.activeElement!);
  const drafts = new Map<string, string>();
  if (!navigated) main.querySelectorAll("input[placeholder]").forEach(input => {
    if (input instanceof HTMLInputElement) drafts.set(input.placeholder, input.value);
  });
  sidebar.replaceChildren(box("brand", box("mark", icon("audio-lines")), "BudTune"));
  if (device) sidebar.append(el("small", "caption", "Workspace"), navigation(available));
  sidebar.append(el("small", "caption", "Devices"), navigation(tools), box("grow"),
    button("Bluetooth settings", "bluetooth", bluetooth, "nav system"));
  const end = device
    ? box("row", box("status " + (device.demo ? "demo" : "online"), el("i"), device.demo ? "Demo mode" : "Connected"),
        button(device.demo ? "Exit demo" : "Disconnect", "power", disconnect))
    : page === "outputs" ? box("status", icon("monitor"), "Windows audio")
      : box("status", el("i"), "No device connected");
  const view = box("view" + (navigated ? " enter" : ""),
    el("header", "row between", el("h1", "", tabs[page][0]), end), content());
  main.replaceChildren(view);
  if (!navigated) {
    main.querySelectorAll<HTMLInputElement>("input[placeholder]").forEach(input => {
      const draft = drafts.get(input.placeholder);
      if (draft) { input.value = draft; input.dispatchEvent(new Event("input")); }
    });
    if (focusIndex >= 0) {
      const next = shell.querySelectorAll<HTMLElement>(focusables)[focusIndex];
      next?.focus({ preventScroll: true });
      if (selection && next instanceof HTMLInputElement && next.selectionStart !== null) {
        next.setSelectionRange(...selection);
      }
    }
  }
  sidebar.scrollTop = navScroll;
  main.scrollTop = scroll;
}

async function start() {
  busy(true);
  await Promise.all([
    api.onDeviceUpdated(next => {
      if (next.macAddress !== target || !next.connected) return;
      snapshot = next;
      if (!["profiles", "help", "devices", "outputs"].includes(page)) invalidate();
    }).catch(toast),
    api.onDeviceDisconnected(mac => {
      if (target === mac) { reset(); toast("Device disconnected"); }
    }).catch(toast),
    api.listDeviceModels().then(next => { models = next; }).catch(toast),
    refreshPaired(),
  ]);
  try {
    const active = await api.getDeviceSnapshot();
    if (active?.connected) {
      snapshot = active;
      target = active.macAddress;
      page = "overview";
      presets = await api.listQuickPresets();
    }
  } catch (e) { toast(e); }
  busy(false);
  render(true);
}
void start();
