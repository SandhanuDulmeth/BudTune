<h1 align="center">BudTune</h1>

<p align="center"><strong>Control your Soundcore headphones and earbuds from your desktop.</strong><br>
Switch noise modes, tune the equalizer, and keep a different setup for every pair.</p>

<p align="center">
  <a href="https://github.com/SandhanuDulmeth/BudTune/releases/latest"><img src="https://img.shields.io/github/v/release/SandhanuDulmeth/BudTune?style=flat-square&color=a78bfa" alt="Latest release"></a>
  <a href="https://github.com/SandhanuDulmeth/BudTune/actions/workflows/windows.yml"><img src="https://img.shields.io/github/actions/workflow/status/SandhanuDulmeth/BudTune/windows.yml?style=flat-square&label=desktop%20build" alt="Desktop build"></a>
  <a href="COPYING"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-474452?style=flat-square" alt="GPL-3.0-or-later"></a>
</p>

<p align="center">
  <a href="#download">Download</a> · <a href="https://sourceforge.net/projects/budtune/files/">SourceForge</a> · <a href="#quick-start">Quick start</a> · <a href="#device-support">Device support</a> · <a href="#help-us-test">Help us test</a>
</p>

![BudTune overview showing battery levels, sound modes and the Rock EQ on a simulated Liberty 4 NC](docs/screenshots/overview.png)

## Download

| Platform | Latest build | Notes |
| --- | --- | --- |
| Windows x64 | [BudTune.exe](https://github.com/SandhanuDulmeth/BudTune/releases/latest/download/BudTune.exe) | Portable preview. Windows may block unsigned builds. [Signing status](CODE_SIGNING.md) |
| Linux x64 | [BudTune-Linux-x64.tar.gz](https://github.com/SandhanuDulmeth/BudTune/releases/latest/download/BudTune-Linux-x64.tar.gz) | Ubuntu 24.04 preview |
| macOS Apple Silicon | [BudTune-macOS-arm64.zip](https://github.com/SandhanuDulmeth/BudTune/releases/latest/download/BudTune-macOS-arm64.zip) | Ad-hoc signed preview, pending notarization |

[Download from SourceForge](https://sourceforge.net/projects/budtune/files/) · [GitHub releases, source and SHA-256 checksums](https://github.com/SandhanuDulmeth/BudTune/releases). Screenshots show the current source build. Release downloads may be one build behind.

## Quick start

1. Turn on Bluetooth and wake your Soundcore device. On Linux and macOS, pair it in system Bluetooth settings first.
2. Open **My devices → Scan devices**. Select the exact model code from the earbuds, case or headphones if prompted.
3. Choose a sound mode or adjust the EQ. Save a **Quick preset** for the settings you want to recall. The pencil beside a preset lets you choose which settings it changes.

**Just exploring?** Choose **Try demo** to use the Liberty 4 NC simulator without Bluetooth. Its sample battery levels and temporary presets disappear when you exit the demo.

**On Windows**, closing the window keeps BudTune in the system tray. Click its icon to restore the window, or right-click and choose **Open BudTune** or **Quit BudTune**. Check the hidden icons menu if you don't see it. If the tray fails to initialize, closing the window exits the app.

## A closer look

| Equalizer | Earbud controls |
| --- | --- |
| [![Equalizer presets, curve and sliders](docs/screenshots/equalizer.png)](docs/screenshots/equalizer.png) | [![Left and right touch controls](docs/screenshots/controls.png)](docs/screenshots/controls.png) |
| Drag a point or use the sliders. BudTune sends the curve when you release the control. | Assign supported gestures separately for the left and right earbuds. |

| Device profiles | Windows audio outputs |
| --- | --- |
| [![Searchable profile gallery](docs/screenshots/profiles.png)](docs/screenshots/profiles.png) | [![Example Sony and Samsung playback outputs](docs/screenshots/outputs.png)](docs/screenshots/outputs.png) |
| Search by model code to distinguish devices with similar names. | Adjust volume, mute or remember a level independently for each active output. |

<details>
<summary>See the first-run screen</summary>

![BudTune setup and demo buttons](docs/screenshots/setup.png)

</details>

Screenshots were captured in headless Edge using the app's simulator and example Windows outputs. Product illustrations represent device styles. You can choose a different picture or use your own.

## Device support

| Connection | What you can control |
| --- | --- |
| Supported Soundcore profiles on Windows, Linux and macOS | Battery, noise control, custom EQ, touch controls and other settings exposed by the device and firmware. One active Soundcore control connection at a time. |
| Windows playback devices, including other brands | Volume and mute through Windows, saved volume, nicknames and pictures. Each active playback output has its own controls. |

**Soundcore profiles** include Liberty 5 (A3957), Liberty 4 Pro (A3954), Liberty 4 NC (A3947), P31i (D1202), P20i / P25i / R50i (A3949) and Sport X20 (A3968). Check **Device profiles** for the complete list in your build. Hardware coverage varies by firmware.

**Using Sony, Samsung Galaxy Buds, Apple AirPods, JBL, Bose, Beats or another brand?** Pair through Windows, open **Audio outputs** and choose **Refresh**. The output must be active in Windows. Brand-specific ANC, touch mapping, firmware and earbud battery reporting require separate drivers. Never select a Soundcore profile for a different brand.

### Keep devices separate

- Use the pencil beside a device to set a nickname and choose a picture. Photos are resized locally. The Windows output and the Soundcore control profile have independent identities.
- Quick presets and custom EQ are stored separately for each Soundcore Bluetooth address. Two devices of the same model can have different presets with the same name.
- Upgrading from an earlier build? Disconnect the device, then choose the book icon beside it in **My devices** to import missing presets and EQ from the old shared model library. Existing names are preserved.
- Remembered Windows volume is applied only when you choose **Apply**. Re-pairing a device can give it a new Windows output ID.

## Help us test

If BudTune helps you, **[star the repository](https://github.com/SandhanuDulmeth/BudTune)** to help other listeners find it.

**Have a device to test?** [Send a compatibility report](https://github.com/SandhanuDulmeth/BudTune/issues/new?template=device-compatibility.yml) even if everything worked. Include the exact brand, model code, firmware, operating system and the controls you tried. Please remove Bluetooth addresses, serial numbers and personal device names from screenshots or logs.

**Want to contribute code?** [Pick an open issue](https://github.com/SandhanuDulmeth/BudTune/issues) or [read the contribution guide](CONTRIBUTING.md). Reports from Linux and macOS users, new driver contributions and reproducible Bluetooth bugs are especially welcome.

## Build from source

Install Git, stable Rust, Node.js 22+, PowerShell 7 and the [platform dependencies](CONTRIBUTING.md). The desktop app uses Rust, Tauri v2, TypeScript and CSS. The older C# files at the repository root are outside this build.

```powershell
git clone https://github.com/SandhanuDulmeth/BudTune.git
Set-Location BudTune
pwsh -File ./build-desktop.ps1 -TestProfiles
```

The build fetches OpenSCQ30 at `c941bc465786e8ec8d66367efb263e3df62ed9d4` into `engine-src/`. After this first build, run `./run-dev.ps1` for local development.

<details>
<summary>Run tests and regenerate the screenshots</summary>

From the repository root on Windows with Edge installed, run the following commands. The screenshot script uses a separate headless browser profile and simulated device data.

```powershell
npm --prefix ui run build
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib -- --include-ignored
node scripts/screenshots.cjs
```

</details>

## License and credits

[GPL-3.0-or-later](COPYING). BudTune is an independent community project based on [OpenSCQ30](https://github.com/Oppzippy/OpenSCQ30) by Kyle Scheuing and contributors. [Lucide icons and license](ui/public/icons.svg). BudTune is unaffiliated with Anker, Soundcore or other device manufacturers.
