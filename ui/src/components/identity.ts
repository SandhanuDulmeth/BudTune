import { box, button, dialog, el, muted, toast } from "../dom";

const styles = {
  silver: "Silver headphones", studio: "Black headphones", speaker: "Speaker",
  stem: "Stem earbuds", white: "White earbuds", compact: "In-ear", pebble: "Rounded earbuds",
  clip: "Ear clips", sport: "Ear hooks", pearl: "Pearl earbuds",
};

type Style = keyof typeof styles;
type Identity = { alias?: string; image?: string };
export const deviceKey = (mac: string) => "device:" + mac.toLowerCase();
export const outputKey = (id: string) => "output:" + id;
const keyFor = (id: string) => "budtune:appearance:" + id;

export function identity(id: string): Identity {
  try { return JSON.parse(localStorage.getItem(keyFor(id)) ?? "{}") ?? {}; }
  catch { return {}; }
}

function standard(name: string): Style {
  const code = name.replace(/^Soundcore/i, "");
  if (/^A3116$|speaker|soundbar|boombox|flip [0-9]|charge [0-9]|motion\+/i.test(code)) return "speaker";
  if (/^A30(04|05|27|28|29|30|31|33)$|wh-|quietcomfort(?!.*earbuds)|airpods max|beats solo|studio pro|headset|tune \d+bt/i.test(code)) return "studio";
  if (/^A30\d\d$|^D1402$|space one|space q45/i.test(code)) return "silver";
  if (/^A(3330|3388)$|^D1101$|aeroclip|openclip/i.test(code)) return "clip";
  if (/^A(3968|3876)$|powerbeats|sport x20|aerofit/i.test(code)) return "sport";
  if (/airpods|buds3|buds 3/i.test(code)) return "white";
  if (/^A(3949|3959|3944|3955)$|^D1202C?$|p20i|p30i|r50i|p31i|r60i/i.test(code)) return "stem";
  if (/^A(3948|3936|3926)$|^D1301$|galaxy buds|pixel buds|a40|a20i/i.test(code)) return "pebble";
  if (/^A(3909|3930|3931|3935|3952)$|wf-|earbuds|jabra|liberty 3 pro/i.test(code)) return "compact";
  if (/headphones/i.test(code)) return "studio";
  return "pearl";
}

function source(style: Style) {
  return style === "pearl" ? "/earbuds.webp" : "/devices/" + style + ".webp";
}

export function picture(model: string, id = "") {
  const image = el("img", "product");
  image.alt = "";
  const saved = id && identity(id).image;
  image.src = saved && /^data:image\/(webp|png);base64,/.test(saved)
    ? saved : source(saved && Object.hasOwn(styles, saved) ? saved as Style : standard(model));
  return image;
}

async function thumbnail(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
    throw Error("Use a PNG, JPEG or WebP image under 8 MB.");
  }
  const bitmap = await createImageBitmap(file);
  const canvas = el("canvas");
  const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.88);
}

export function customize(id: string, model: string, name: string, refresh: () => void) {
  const { content, node } = dialog("Customize device", name);
  const saved = identity(id);
  let choice = saved.image;
  const alias = el("input");
  alias.placeholder = "Nickname (optional)";
  alias.maxLength = 40;
  alias.value = saved.alias ?? "";
  alias.setAttribute("aria-label", "Nickname");
  const preview = picture(model, id);
  const grid = box("style-grid");
  function choose(value?: string) {
    choice = value;
    preview.src = value?.startsWith("data:") ? value : source((value as Style) || standard(model));
    for (const b of grid.children) b.setAttribute("aria-pressed", String((b as HTMLElement).dataset.style === value));
  }
  for (const [key, label] of Object.entries(styles)) {
    const item = button("", "", () => choose(key), "art-choice");
    const img = el("img");
    img.alt = label;
    img.src = source(key as Style);
    item.append(img);
    item.title = label;
    item.dataset.style = key;
    item.setAttribute("aria-pressed", String(choice === key));
    grid.append(item);
  }
  const file = el("input");
  file.type = "file";
  file.accept = "image/png,image/webp,image/jpeg";
  const save = button("Save changes", "check", () => {
    try {
      localStorage.setItem(keyFor(id), JSON.stringify({ alias: alias.value.trim(), image: choice }));
      node.close();
      refresh();
    } catch { toast("Could not save this picture. Try a smaller image."); }
  }, "btn primary");
  file.onchange = async () => {
    const selected = file.files?.[0];
    if (!selected) return;
    save.disabled = true;
    try { choose(await thumbnail(selected)); }
    catch (e) { toast(e); }
    finally { save.disabled = false; file.value = ""; }
  };
  content.append(box("row custom-preview", preview, alias), grid,
    box("row", button("Choose photo", "plus", () => file.click()),
      button("Reset", "rotate-ccw", () => { choose(); alias.value = ""; })),
    muted("Your nickname and image stay on this computer."), save);
}
