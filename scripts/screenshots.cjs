// Run after the UI build and the export_demo_fixture Rust test.
// Render the production bundle with fixture IPC only. Never scan real devices.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const build = path.join(root, "ui/dist");
const dist = path.join(root, "dist");
const shots = path.join(root, "docs/screenshots");
const fixture = JSON.parse(fs.readFileSync(path.join(dist, "demo.json"), "utf8"));
const browser = process.env.BUDTUNE_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
fs.mkdirSync(shots, { recursive: true });
const asset = ext => fs.readFileSync(path.join(build, "assets",
  fs.readdirSync(path.join(build, "assets")).find(name => name.endsWith(ext))), "utf8");
const icons = fs.readFileSync(path.join(build, "icons.svg"), "utf8").replace("<svg ", '<svg style="display:none" ');
const js = asset(".js").replaceAll("/icons.svg#", "#").replaceAll('"/devices/', '"../ui/dist/devices/')
  .replaceAll('"/earbuds.webp"', '"../ui/dist/earbuds.webp"');
const css = asset(".css");

function setup({ models, snapshot }) {
  for (const id of ["sample-1", "sample-2"]) {
    localStorage.removeItem("budtune:appearance:output:" + id);
    localStorage.removeItem("budtune:level:output:" + id);
  }
  const endpoints = [
    { id: "sample-1", name: "Headphones (Sony WH-1000XM5)", volume: 32, muted: false },
    { id: "sample-2", name: "Samsung Galaxy Buds2", volume: 45, muted: false },
  ];
  let presets = [];
  window.writes = 0;
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    async invoke(cmd, args) {
      if (cmd.startsWith("plugin:")) return 1;
      switch (cmd) {
        case "list_device_models": return models;
        case "get_device_snapshot": return null;
        case "list_paired_devices": return [];
        case "start_demo": return snapshot;
        case "list_quick_presets": return presets;
        case "save_quick_preset":
          return presets = [{ name: args.name, fields: [{ settingId: "ambientSoundMode", isEnabled: true }] }];
        case "set_setting_values":
          window.writes++;
          for (const update of args.updates) {
            const entry = snapshot.categories.flatMap(c => c.settings).find(e => e.id === update.settingId);
            entry.setting.value = update.value.value;
          }
          return snapshot;
        case "audio_outputs": return endpoints;
        case "set_audio_output": {
          const output = endpoints.find(item => item.id === args.id);
          output.volume = args.volume ?? output.volume;
          output.muted = args.muted ?? output.muted;
          return output;
        }
        case "disconnect_device": return;
        default: throw new Error("Unexpected command " + cmd);
      }
    },
  };
  window.requestAnimationFrame = callback => setTimeout(callback, 2);
}

async function navigate(screen) {
  const pause = () => new Promise(resolve => setTimeout(resolve, 70));
  const click = name => [...document.querySelectorAll("button")].find(b => b.textContent.trim() === name || b.title === name).click();
  const check = (condition, message) => { if (!condition) throw Error(message); };
  await pause();
  if (["Overview", "Equalizer", "Controls", "Test"].includes(screen)) {
    click("Try demo");
    await pause();
  }
  if (screen === "Test") {
    const field = document.querySelector("form input");
    field.value = "Focus";
    field.dispatchEvent(new Event("input"));
    click("Normal");
    await pause();
    check(document.querySelector("form input").value === "Focus", "Lost draft");
    click("Save preset");
    await pause();
    click("Edit Focus");
    click("Close");
    await pause();
    click("Equalizer");
    const slider = document.querySelector(".bands input");
    for (let i = 0; i < 15; i++) {
      slider.value = i;
      slider.dispatchEvent(new Event("input"));
    }
    check(window.writes === 1, "Too many writes during drag");
    slider.dispatchEvent(new Event("change"));
    await pause();
    check(window.writes === 2, "Missing EQ write");
    click("Exit demo");
    await pause();
    click("Audio outputs");
    await pause();
    click("Mute");
    await pause();
    check(document.querySelectorAll(".level button[aria-pressed=true]").length === 1, "Mute target");
    click("Customize Samsung Galaxy Buds2");
    document.querySelector("dialog input").value = "Train";
    click("Save changes");
    await pause();
    check(document.querySelectorAll(".output-name h3")[1].textContent === "Train", "Wrong identity");
    check(document.querySelectorAll(".output-name h3")[0].textContent.includes("Sony"), "Shared identity");
    document.body.textContent = "BUDTUNE_TEST_PASS";
    return;
  }
  if (screen !== "Overview" && screen !== "My devices") click(screen);
  await pause();
  check(document.querySelector("h1").textContent === screen, "Wrong screen");
  for (let i = 0; i < 18 && [...document.images].some(img => !img.complete); i++) await pause();
  check([...document.images].every(img => img.naturalWidth > 0), "Missing device picture");
  check(document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth, "Horizontal overflow");
  document.body.dataset.ready = "yes";
}

function capture(screen, filename, width = 1140, height = 780) {
  const page = path.join(dist, "capture-" + filename + ".html");
  const output = path.join(shots, filename + ".png");
  const html = `<!doctype html><meta charset="utf-8"><style>${css}
    *{animation:none!important;transition:none!important}</style><body>
    <div id="root"></div>${icons}
    <script>(${setup})(${JSON.stringify(fixture).replaceAll("<", "\\u003c")})</script>
    <script type="module">${js}
    ;(${navigate})(${JSON.stringify(screen)}).catch(error=>document.body.textContent="FAIL "+error.stack)</script>`;
  fs.writeFileSync(page, html);
  const run = mode => {
    const result = spawnSync(browser, ["--headless", "--no-first-run", "--disable-background-networking",
      "--disable-gpu", "--disable-breakpad", "--disable-crash-reporter", "--noerrdialogs",
      "--user-data-dir=" + path.join(dist, "edge-shots"), "--window-size=" + width + "," + height,
      "--virtual-time-budget=4000", mode, pathToFileURL(page).href],
    { encoding: "utf8", windowsHide: true, timeout: 40000, maxBuffer: 6e6 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const dom = run("--dump-dom");
  const expected = screen === "Test" ? "<body>BUDTUNE_TEST_PASS" : 'data-ready="yes"';
  assert.ok(dom.includes(expected), screen + " " + dom.slice(dom.indexOf("<body"), dom.indexOf("<body") + 320));
  if (screen !== "Test") run("--screenshot=" + output);
  console.log(screen, width, height, "passed");
}
capture("Overview", "overview");
capture("Equalizer", "equalizer", 1140, 880);
capture("Device profiles", "profiles");
capture("Audio outputs", "outputs");
capture("Controls", "controls");
capture("My devices", "setup");
capture("Test", "smoke", 880, 620);
