import { api } from "../api";
import { box, button, dialog, el, heading, iconButton, muted, panel, textForm, toast } from "../dom";
import type { DeviceSnapshot, QuickPreset } from "../types";

export function presetPanel(snapshot: DeviceSnapshot, presets: QuickPreset[],
  refresh: (next: QuickPreset[]) => void, apply: (name: string) => void) {
  const settings = new Map(snapshot.categories.flatMap(c => c.settings).map(s => [s.id, s]));
  function edit(preset: QuickPreset) {
    const { content, close } = dialog(preset.name, "Choose which saved settings to apply.");
    for (const field of preset.fields) {
      const entry = settings.get(field.settingId);
      if (!entry || ["action", "importString", "information", "multiSelectWithRemove"].includes(entry.setting.type)) continue;
      if (entry.setting.type === "equalizer" && entry.setting.readOnly) continue;
      const checkbox = el("input");
      checkbox.type = "checkbox";
      checkbox.checked = field.isEnabled;
      checkbox.onchange = async () => {
        close.disabled = content.inert = true;
        try { refresh(await api.toggleQuickPresetField(preset.name, field.settingId, checkbox.checked)); }
        catch (e) { checkbox.checked = !checkbox.checked; toast(e); }
        finally { close.disabled = content.inert = false; }
      };
      content.append(el("label", "row field", checkbox, entry.label));
    }
    if (!content.childElementCount) content.append(muted("No restorable settings are available for this profile."));
  }
  const rows = presets.map(p => {
    const count = p.fields.filter(f => f.isEnabled).length;
    const remove = iconButton("Delete " + p.name, "trash-2", async () => {
      if (!confirm(`Delete preset “${p.name}”?`)) return;
      try { refresh(await api.deleteQuickPreset(p.name)); }
      catch (e) { toast(e); }
    });
    return box("row setting", box("grow", el("strong", "", p.name), muted(count + (count === 1 ? " setting" : " settings"))),
      button(count ? "Apply" : "Choose settings", "", () => count ? apply(p.name) : edit(p)),
      iconButton("Edit " + p.name, "pencil", () => edit(p)), remove);
  });
  const form = textForm("Preset name", "Save preset", async name => {
    if (presets.some(p => p.name === name) && !confirm(`Replace the saved values in “${name}”?`)) return;
    const next = await api.saveQuickPreset(name);
    refresh(next);
    const saved = next.find(p => p.name === name);
    if (saved && !saved.fields.some(f => f.isEnabled)) edit(saved);
    else toast(`Saved “${name}”`, false);
  });
  form.querySelector("input")!.maxLength = 48;
  return panel(heading("Quick presets", "bookmark"), ...rows,
    !rows.length && muted("Save your current sound settings to switch back to them in one click."),
    form, snapshot.demo && muted("Demo presets disappear when you exit the demo."));
}
