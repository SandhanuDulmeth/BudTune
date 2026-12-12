type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = "", ...children: Child[]) {
  const node = document.createElement(tag);
  if (css) node.className = css;
  for (const child of children) {
    if (child || child === "") node.append(child);
  }
  return node;
}

export const box = (css: string, ...children: Child[]) => el("div", css, ...children);
export const muted = (text: string) => el("p", "muted", text);

export function svg<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

export function icon(name: string) {
  const node = svg("svg", { class: "icon", "aria-hidden": "true" });
  node.append(svg("use", { href: "/icons.svg#" + name }));
  return node;
}

export function button(text: string, glyph: string, run: () => void, style = "btn") {
  const node = el("button", style, glyph && icon(glyph), text);
  node.type = "button";
  node.onclick = run;
  return node;
}

export function iconButton(label: string, glyph: string, run: () => void) {
  const node = button("", glyph, run, "icon-button");
  node.title = label;
  node.setAttribute("aria-label", label);
  return node;
}

export function heading(text: string, glyph: string, action?: Node) {
  return box("heading", icon(glyph), el("h3", "", text), action);
}

export function panel(...children: Child[]) {
  return el("section", "panel", ...children);
}

export function dialog(title: string, subtitle: string, closed?: () => void) {
  const content = box("dialog-body");
  const close = iconButton("Close", "x", () => node.close());
  const node = el("dialog", "", box("dialog-title", box("grow", el("h2", "", title), muted(subtitle)), close), content);
  node.setAttribute("aria-label", title);
  node.onclose = () => { node.remove(); closed?.(); };
  node.oncancel = event => { if (close.disabled) event.preventDefault(); };
  document.body.append(node);
  node.showModal();
  return { content, close, node };
}

let timer: number;
export function toast(message: unknown, error = true) {
  clearTimeout(timer);
  document.querySelector(".toast")?.remove();
  const node = box("toast" + (error ? " error" : ""), String(message));
  node.setAttribute("role", error ? "alert" : "status");
  (document.querySelector("dialog[open]") ?? document.body).append(node);
  timer = window.setTimeout(() => node.remove(), 4600);
}

export function textForm(placeholder: string, action: string, save: (value: string) => Promise<void>) {
  const input = el("input");
  input.placeholder = placeholder;
  input.required = true;
  input.setAttribute("aria-label", placeholder);
  const submit = el("button", "btn primary", icon("plus"), action);
  submit.disabled = true;
  input.oninput = () => { submit.disabled = !input.value.trim(); };
  const form = el("form", "row", input, submit);
  form.onsubmit = async event => {
    event.preventDefault();
    if (!input.value.trim() || submit.disabled) return;
    submit.disabled = true;
    try {
      await save(input.value.trim());
      input.value = "";
    } catch (error) { toast(error); }
    finally { submit.disabled = !input.value.trim(); }
  };
  return form;
}
