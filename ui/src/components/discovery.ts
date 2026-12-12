import { api } from "../api";
import { box, button, dialog, el, icon, muted, toast } from "../dom";
import type { BluetoothDiscovery, DeviceModelInfo, DiscoveredDevice } from "../types";

let nextScan = 0;

export function discover(models: DeviceModelInfo[], connect: (mac: string) => Promise<void>) {
  const { content, node, close } = dialog("Add a device", "Choose your Soundcore earbuds or headphones.", stop);
  let scanId = 0;
  let report: BluetoothDiscovery | undefined;
  let error = "";
  let busy = false;

  function stop() {
    const id = scanId;
    scanId = 0;
    if (id) void api.stopBluetoothScan(id).catch(() => {});
  }

  function lock(value: boolean) {
    busy = close.disabled = value;
    content.inert = value;
    content.classList.toggle("pending", value);
  }

  async function pair(device: DiscoveredDevice, model = device.model) {
    if (busy) return;
    stop();
    if (!model) {
      const select = el("select");
      select.setAttribute("aria-label", "Device profile");
      select.add(new Option("Select model", ""));
      for (const item of models) select.add(new Option(item.name + " · " + item.id.replace(/^Soundcore/, ""), item.id));
      const confirm = button("Pair and connect", "bluetooth", () => void pair(device, select.value), "btn primary");
      confirm.disabled = true;
      select.onchange = () => { confirm.disabled = !select.value; };
      content.replaceChildren(button("Back", "chevron-left", draw), el("h3", "", device.name),
        muted("Match the exact model code on your earbuds or case."), select, confirm);
      return;
    }
    lock(true);
    try {
      await api.pairDevice(device.macAddress, model, device.paired ? null : device.nativeId);
      await connect(device.macAddress);
      node.close();
    } catch (e) { toast(e); }
    finally { lock(false); }
  }

  function draw() {
    const off = report?.radio === "off";
    const devices = off ? [] : report?.devices ?? [];
    const status = off ? "Bluetooth is off" : scanId ? "Searching nearby…" : "Available devices";
    const list = box("stack");
    for (const d of devices) {
      const row = button("", "bluetooth", () => void pair(d), "result row");
      const state = d.connected ? "Connected to computer" : d.paired ? "Paired" : "Ready to pair";
      row.append(box("grow", el("strong", "", d.name), muted(state + " · " + d.macAddress.slice(-5))), icon("chevron-right"));
      list.append(row);
    }
    if (!devices.length && !scanId && !off && !error) list.append(muted("No devices found. Check pairing mode and scan again."));
    if (off && report?.canEnable) {
      list.append(button("Turn on Bluetooth", "power", async () => {
        lock(true);
        try { await api.enableBluetooth(); void scan(); }
        catch (e) { toast(e); }
        finally { lock(false); }
      }));
    }
    if (error) list.append(el("p", "error", error));
    const action = scanId ? button("Stop scan", "square", () => { stop(); draw(); })
      : button("Scan again", "refresh-cw", scan, "btn primary");
    const banner = box("scan row", box("radar" + (scanId ? " running" : ""), icon("bluetooth")),
      box("grow", el("h3", "", status), muted(report?.canEnable === false
        ? "Connect in system Bluetooth settings, then scan again."
        : "Open the charging case and put your earbuds in pairing mode.")));
    banner.setAttribute("role", "status");
    content.replaceChildren(banner, list, box("row between",
      button("Bluetooth settings", "settings-2", () => void api.openBluetoothSettings().catch(toast)), action));
  }

  async function scan() {
    stop();
    const id = scanId = ++nextScan;
    report = undefined;
    error = "";
    draw();
    let nearby: BluetoothDiscovery | undefined;
    let saved: BluetoothDiscovery | undefined;
    let finished = false;
    function publish() {
      if (scanId !== id) return;
      const source = nearby ?? saved;
      if (source) {
        const devices = new Map<string, DiscoveredDevice>();
        for (const d of [...(nearby?.devices ?? []), ...(saved?.devices ?? [])]) devices.set(d.macAddress.toLowerCase(), d);
        report = { ...source, devices: [...devices.values()] };
      }
      draw();
    }
    const available = api.listAvailableBluetooth().then(data => { saved = data; publish(); });
    const discovery = api.discoverBluetooth(id, devices => {
      if (finished) return;
      nearby = { devices, radio: "on", canEnable: true };
      publish();
    }).then(data => { nearby = data; publish(); }).finally(() => { finished = true; });
    const [paired, found] = await Promise.allSettled([available, discovery]);
    if (scanId !== id) return;
    if (found.status === "rejected") error = String(found.reason);
    else if (paired.status === "rejected" && !nearby?.canEnable) error = String(paired.reason);
    scanId = 0;
    draw();
  }
  void scan();
}
