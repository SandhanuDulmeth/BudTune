import { api } from "../api";
import { box, button, el, heading, iconButton, muted, panel, toast } from "../dom";
import { customize, identity, outputKey, picture } from "./identity";

export interface Output { id: string; name: string; volume: number; muted: boolean }

function outputCard(output: Output) {
  const key = outputKey(output.id);
  const levelKey = "budtune:level:" + key;
  const card = panel();
  function draw() {
    const name = identity(key).alias;
    const mute = button(output.muted ? "Unmute" : "Mute", "volume-2",
      () => void edit({ muted: !output.muted }));
    mute.setAttribute("aria-pressed", String(output.muted));
    const slider = el("input");
    Object.assign(slider, { type: "range", min: 0, max: 100, value: output.volume });
    slider.setAttribute("aria-label", "Volume for " + (name || output.name));
    const level = el("output", "", output.volume + "%");
    slider.oninput = () => { level.value = slider.value + "%"; };
    slider.onchange = () => void edit({ volume: slider.valueAsNumber });
    const saved = localStorage.getItem(levelKey);
    const save = button("Remember volume", "bookmark", () => {
      localStorage.setItem(levelKey, String(output.volume));
      draw();
    }, "link");
    const restore = button("Apply " + saved + "%", "rotate-ccw", () => void edit({ volume: Number(saved) }));
    card.replaceChildren(box("row output-name", picture(output.name, key),
      box("grow", el("h3", "", name || output.name), muted(name ? output.name : "Windows playback device")),
      iconButton("Customize " + output.name, "pencil", () => customize(key, output.name, output.name, draw))),
      box("row level", slider, level, mute), box("row between", save, saved !== null && restore));
  }
  async function edit(change: { muted?: boolean; volume?: number }) {
    card.inert = true;
    try { output = await api.setAudioOutput(output.id, change); }
    catch (e) { toast(e); }
    finally { card.inert = false; draw(); }
  }
  draw();
  return card;
}

export function outputs() {
  const list = box("stack");
  const refresh = button("Refresh", "refresh-cw", load);
  async function load() {
    refresh.disabled = true;
    try {
      const available = await api.audioOutputs();
      if (available?.length) list.replaceChildren(...available.map(outputCard));
      else list.replaceChildren(muted("No active outputs. Connect your device in Windows, then refresh."));
    } catch (e) { list.replaceChildren(el("p", "error", String(e))); }
    finally { refresh.disabled = false; }
  }
  void load();
  return box("stack", panel(heading("Playback devices", "volume-2", refresh),
    muted("Control each Windows output independently, including Bluetooth headphones, speakers and USB audio. Refresh after switching devices.")), list);
}
