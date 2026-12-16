use std::{str::FromStr, sync::Arc};

use macaddr::MacAddr6;
use openscq30_i18n::Translate;
use openscq30_lib::{
    DeviceModel, OpenSCQ30Session,
    connection::ConnectionStatus,
    device::OpenSCQ30Device,
    quick_presets::QuickPresetsHandler,
    settings::{CategoryId, Setting, SettingId, Value},
    storage::{OpenSCQ30Database, PairedDevice, QuickPreset},
};
use serde::{Deserialize, Serialize};
use strum::VariantArray;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;

mod audio;
mod bluetooth;
#[cfg(windows)]
mod tray;
use bluetooth::{enable_bluetooth, open_bluetooth_settings};

type Device = Arc<dyn OpenSCQ30Device + Send + Sync>;
const DEMO: &str = "demo";

struct ActiveConnection {
    presets: QuickPresetsHandler,
    mac_address: String,
    device: Device,
    watcher_abort: tokio::task::AbortHandle,
}

impl Drop for ActiveConnection {
    fn drop(&mut self) {
        self.watcher_abort.abort();
    }
}

pub struct AppState {
    session: Arc<OpenSCQ30Session>,
    data_dir: std::path::PathBuf,
    active: Mutex<Option<ActiveConnection>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceModelInfo {
    pub id: DeviceModel,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDeviceInfo {
    pub mac_address: String,
    pub model: DeviceModel,
    pub model_name: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SettingEntry {
    pub id: SettingId,
    pub label: String,
    pub setting: Setting,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CategoryGroup {
    pub id: CategoryId,
    pub label: String,
    pub settings: Vec<SettingEntry>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSnapshot {
    pub mac_address: String,
    pub model: DeviceModel,
    pub model_name: String,
    pub connected: bool,
    pub demo: bool,
    pub battery: BatterySnapshot,
    pub categories: Vec<CategoryGroup>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BatteryReading {
    percent: u8,
    charging: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BatterySnapshot {
    left: Option<BatteryReading>,
    right: Option<BatteryReading>,
    device: Option<BatteryReading>,
    case: Option<BatteryReading>,
}

fn battery_percent(value: &str) -> Option<u8> {
    let (level, total) = value.split_once('/')?;
    let level = level.parse::<u16>().ok()?;
    let total = total.parse::<u16>().ok()?;
    if total == 0 || level > total {
        return None;
    }
    Some((u32::from(level) * 100 / u32::from(total)) as u8)
}

fn battery_reading(
    categories: &[CategoryGroup],
    level: SettingId,
    charging: Option<SettingId>,
) -> Option<BatteryReading> {
    // Reuse the values already read for this snapshot. Reading again can
    // produce two different percentages when a notification arrives.
    let find = |id| {
        categories
            .iter()
            .flat_map(|group| &group.settings)
            .find(|entry| entry.id == id)
            .map(|entry| &entry.setting)
    };
    let Setting::Information { value, .. } = find(level)? else {
        return None;
    };
    let charging = match charging.and_then(find) {
        Some(Setting::Information { value, .. }) => value.eq_ignore_ascii_case("yes"),
        Some(Setting::Toggle { value }) => *value,
        _ => false,
    };
    Some(BatteryReading {
        percent: battery_percent(value)?,
        charging,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingUpdate {
    pub setting_id: SettingId,
    pub value: Value,
}

// The demo engine has empty batteries. Supply example readings only in the
// isolated simulator so the dashboard and device details agree.
fn demo_level(id: SettingId) -> Option<Setting> {
    let level = match id {
        SettingId::BatteryLevelLeft => "5/5",
        SettingId::BatteryLevelRight => "4/5",
        SettingId::CaseBatteryLevel => "3/5",
        _ => return None,
    };
    Some(Setting::Information {
        value: level.into(),
        translated_value: level.into(),
    })
}

fn build_snapshot(
    mac_address: &str,
    device: &(dyn OpenSCQ30Device + Send + Sync),
) -> DeviceSnapshot {
    let connected = matches!(
        *device.connection_status().borrow(),
        ConnectionStatus::Connected
    );
    let categories = device
        .categories()
        .into_iter()
        .map(|category_id| {
            let settings = device
                .settings_in_category(&category_id)
                .into_iter()
                .filter_map(|setting_id| {
                    let sample = if mac_address == DEMO {
                        demo_level(setting_id)
                    } else {
                        None
                    };
                    sample
                        .or_else(|| device.setting(&setting_id))
                        .map(|setting| SettingEntry {
                            id: setting_id,
                            label: setting_id.translate(),
                            setting,
                        })
                })
                .collect::<Vec<_>>();
            CategoryGroup {
                id: category_id,
                label: category_id.translate(),
                settings,
            }
        })
        .collect::<Vec<_>>();

    DeviceSnapshot {
        mac_address: mac_address.to_string(),
        model: device.model(),
        model_name: device.model().translate(),
        connected,
        demo: mac_address == DEMO,
        battery: BatterySnapshot {
            left: battery_reading(
                &categories,
                SettingId::BatteryLevelLeft,
                Some(SettingId::IsChargingLeft),
            ),
            right: battery_reading(
                &categories,
                SettingId::BatteryLevelRight,
                Some(SettingId::IsChargingRight),
            ),
            device: battery_reading(
                &categories,
                SettingId::BatteryLevel,
                Some(SettingId::IsCharging),
            ),
            case: battery_reading(&categories, SettingId::CaseBatteryLevel, None),
        },
        categories,
    }
}

#[tauri::command]
fn list_device_models() -> Vec<DeviceModelInfo> {
    DeviceModel::VARIANTS
        .iter()
        .copied()
        .filter(|model| *model != DeviceModel::SoundcoreDevelopment)
        .map(|model| DeviceModelInfo {
            id: model,
            name: model.translate(),
        })
        .collect()
}

#[tauri::command]
async fn list_paired_devices(state: State<'_, AppState>) -> Result<Vec<PairedDeviceInfo>, String> {
    let devices = state
        .session
        .paired_devices()
        .await
        .map_err(|e| e.to_string())?;
    Ok(devices
        .into_iter()
        .filter(|device| !device.is_demo)
        .map(|d| PairedDeviceInfo {
            mac_address: d.mac_address.to_string(),
            model: d.model,
            model_name: d.model.translate(),
        })
        .collect())
}

#[tauri::command]
async fn pair_device(
    state: State<'_, AppState>,
    mac_address: String,
    model: DeviceModel,
    native_id: Option<String>,
) -> Result<(), String> {
    let mac = MacAddr6::from_str(&mac_address).map_err(|e| format!("Invalid MAC address: {e}"))?;
    if let Some(id) = native_id {
        bluetooth::pair_native(id, mac, model).await?;
    }
    state
        .session
        .pair(PairedDevice {
            mac_address: mac,
            model,
            is_demo: false,
        })
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn unpair_device(state: State<'_, AppState>, mac_address: String) -> Result<(), String> {
    {
        let mut guard = state.active.lock().await;
        if let Some(active) = guard.as_ref() {
            if active.mac_address.eq_ignore_ascii_case(&mac_address) {
                *guard = None;
            }
        }
    }
    let mac = MacAddr6::from_str(&mac_address).map_err(|e| format!("Invalid MAC address: {e}"))?;
    state.session.unpair(mac).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn connect_device(
    app: AppHandle,
    state: State<'_, AppState>,
    mac_address: String,
) -> Result<DeviceSnapshot, String> {
    let mac = MacAddr6::from_str(&mac_address).map_err(|e| format!("Invalid MAC address: {e}"))?;
    let mut guard = state.active.lock().await;
    let paired = state
        .session
        .paired_devices()
        .await
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|device| device.mac_address == mac && !device.is_demo)
        .ok_or("Select a Soundcore device from the Bluetooth scan first.")?;
    // OpenSCQ30 keys presets and custom EQ by model. A database per physical
    // address keeps even identical models independent, including custom EQ.
    let local = device_session(&state.data_dir, paired)
        .await
        .map_err(|e| e.to_string())?;
    *guard = None;
    let device = tokio::time::timeout(
        std::time::Duration::from_secs(18),
        local.connect(mac),
    )
        .await
        .map_err(|_| "Connection timed out. Wake your earbuds and try again.".to_string())?
        .map_err(|e| format!("Could not open earbud controls: {e}. Check that the earbuds are connected for audio, then retry."))?;

    watch_device(
        app,
        &mut guard,
        mac_address,
        device,
        local.quick_preset_handler(),
    )
}

async fn device_session(
    root: &std::path::Path,
    paired: PairedDevice,
) -> anyhow::Result<OpenSCQ30Session> {
    let path = device_path(root, paired.mac_address);
    let local = OpenSCQ30Session::new(path).await?;
    local.pair(paired).await?;
    Ok(local)
}

fn device_path(root: &std::path::Path, mac: MacAddr6) -> std::path::PathBuf {
    let key = mac.to_string().replace(':', "");
    root.join("devices").join(format!("{key}.sqlite"))
}

// Old versions stored profiles by model. Don't silently apply one customer's
// settings to all devices of that model. Only import on an explicit request.
async fn copy_missing_profiles(
    from: &OpenSCQ30Database,
    to: &OpenSCQ30Database,
    model: DeviceModel,
) -> anyhow::Result<usize> {
    let mut count = 0;
    let presets = to.fetch_all_quick_presets(model).await?;
    let eqs = to.fetch_all_equalizer_profiles(model).await?;
    for (name, curve) in from.fetch_all_equalizer_profiles(model).await? {
        if !eqs.iter().any(|(key, _)| key == &name) {
            to.upsert_equalizer_profile(model, name, curve).await?;
            count += 1;
        }
    }
    for preset in from.fetch_all_quick_presets(model).await? {
        if !presets.iter().any(|saved| saved.name == preset.name) {
            to.upsert_quick_preset(model, preset).await?;
            count += 1;
        }
    }
    Ok(count)
}

#[tauri::command]
async fn import_legacy_profiles(
    state: State<'_, AppState>,
    mac_address: String,
) -> Result<usize, String> {
    let mac = MacAddr6::from_str(&mac_address).map_err(|e| e.to_string())?;
    let active = state.active.lock().await;
    if active
        .as_ref()
        .is_some_and(|a| a.mac_address.eq_ignore_ascii_case(&mac_address))
    {
        return Err("Disconnect this device before importing.".into());
    }
    let model = state
        .session
        .paired_devices()
        .await
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|d| d.mac_address == mac && !d.is_demo)
        .ok_or("Unknown device")?
        .model;
    let old = OpenSCQ30Database::new_file(state.data_dir.join("budtune.sqlite"))
        .await
        .map_err(|e| e.to_string())?;
    let local = OpenSCQ30Database::new_file(device_path(&state.data_dir, mac))
        .await
        .map_err(|e| e.to_string())?;
    copy_missing_profiles(&old, &local, model)
        .await
        .map_err(|e| e.to_string())
}

// The engine's simulator and all its profiles share a temporary database. This
// path never pairs, opens a transport, or reads the user's device database.
async fn demo_device() -> anyhow::Result<(Device, QuickPresetsHandler)> {
    let db = Arc::new(OpenSCQ30Database::new_in_memory().await?);
    let model = DeviceModel::SoundcoreA3947;
    let registry = model.demo_device_registry(db.clone()).await?;
    let device = registry.connect(model.demo_mac_address()).await?;
    device
        .set_setting_values(vec![(
            SettingId::PresetEqualizerProfile,
            Value::OptionalString(Some("Rock".into())),
        )])
        .await?;
    Ok((device, QuickPresetsHandler::new(db)))
}

#[tauri::command]
async fn start_demo(app: AppHandle, state: State<'_, AppState>) -> Result<DeviceSnapshot, String> {
    let mut guard = state.active.lock().await;
    if guard.is_some() {
        return Err("Disconnect the current device first.".into());
    }
    let (device, presets) = demo_device().await.map_err(|e| e.to_string())?;
    watch_device(app, &mut guard, DEMO.into(), device, presets)
}

fn watch_device(
    app: AppHandle,
    guard: &mut Option<ActiveConnection>,
    mac_address: String,
    device: Device,
    presets: QuickPresetsHandler,
) -> Result<DeviceSnapshot, String> {
    let mut settings_rx = device.watch_for_changes();
    let mut conn_rx = device.connection_status();
    let snapshot = build_snapshot(&mac_address, device.as_ref());

    if !snapshot.connected {
        return Err("Device disconnected during setup. Please reconnect.".into());
    }
    let device_clone = Arc::clone(&device);
    let mac_clone = mac_address.clone();

    let handle = tokio::spawn(async move {
        loop {
            tokio::select! {
                res = settings_rx.changed() => {
                    if res.is_err() {
                        break;
                    }
                    let snap = build_snapshot(&mac_clone, device_clone.as_ref());
                    if !snap.connected { break; }
                    let _ = app.emit("device-updated", snap);
                }
                res = conn_rx.changed() => {
                    if res.is_err() {
                        break;
                    }
                    let status = *conn_rx.borrow();
                    if matches!(status, ConnectionStatus::Disconnected) {
                        break;
                    }
                }
            }
        }
        // A previous watcher can finish while another connection is starting,
        // even for the same MAC. Only retire the device this watcher owns.
        let state = app.state::<AppState>();
        let mut active = state.active.lock().await;
        if active
            .as_ref()
            .is_some_and(|a| Arc::ptr_eq(&a.device, &device_clone))
        {
            let _ = app.emit("device-disconnected", mac_clone);
            *active = None;
        }
    });

    *guard = Some(ActiveConnection {
        presets,
        mac_address,
        device,
        watcher_abort: handle.abort_handle(),
    });

    Ok(snapshot)
}

#[tauri::command]
async fn disconnect_device(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.active.lock().await;
    *guard = None;
    Ok(())
}

#[tauri::command]
async fn get_device_snapshot(state: State<'_, AppState>) -> Result<Option<DeviceSnapshot>, String> {
    let guard = state.active.lock().await;
    Ok(guard
        .as_ref()
        .map(|active| build_snapshot(&active.mac_address, active.device.as_ref()))
        .filter(|snapshot| snapshot.connected))
}

#[tauri::command]
async fn set_setting_values(
    state: State<'_, AppState>,
    updates: Vec<SettingUpdate>,
) -> Result<DeviceSnapshot, String> {
    let guard = state.active.lock().await;
    let active = guard.as_ref().ok_or("No device connected")?;
    let pairs = updates
        .into_iter()
        .map(|u| (u.setting_id, u.value))
        .collect::<Vec<_>>();
    active
        .device
        .set_setting_values(pairs)
        .await
        .map_err(|e| format!("Failed to update setting: {e}"))?;
    Ok(build_snapshot(&active.mac_address, active.device.as_ref()))
}

#[tauri::command]
async fn list_quick_presets(state: State<'_, AppState>) -> Result<Vec<QuickPreset>, String> {
    let guard = state.active.lock().await;
    let active = guard.as_ref().ok_or("No device connected")?;
    active
        .presets
        .quick_presets(active.device.as_ref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_quick_preset(
    state: State<'_, AppState>,
    name: String,
) -> Result<Vec<QuickPreset>, String> {
    let guard = state.active.lock().await;
    let active = guard.as_ref().ok_or("No device connected")?;
    let handler = &active.presets;
    save_preset(handler, active.device.as_ref(), &name).await
}

type DeviceRef = dyn OpenSCQ30Device + Send + Sync;

fn can_restore(setting: &Setting) -> bool {
    setting.mode().is_readable()
        && setting.mode().is_writable()
        && !matches!(setting, Setting::MultiSelectWithRemove { .. })
}

async fn save_preset(
    handler: &QuickPresetsHandler,
    device: &DeviceRef,
    name: &str,
) -> Result<Vec<QuickPreset>, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 48 {
        return Err("Choose a preset name between 1 and 48 characters.".into());
    }
    let existing = handler
        .quick_presets(device)
        .await
        .map_err(|e| e.to_string())?
        .iter()
        .any(|p| p.name == name);
    handler
        .save(device, name.into())
        .await
        .map_err(|e| e.to_string())?;
    let mut presets = handler
        .quick_presets(device)
        .await
        .map_err(|e| e.to_string())?;
    // OpenSCQ30 disables all fields on creation. Start with a small set of
    // audio settings and retain the user's choices on subsequent saves.
    if let Some(preset) = presets.iter_mut().find(|p| p.name == name && !existing) {
        let named_eq = preset.fields.iter().any(|field| {
            field.setting_id == SettingId::PresetEqualizerProfile
                && matches!(field.value, Value::OptionalString(Some(_)))
        });
        for field in &mut preset.fields {
            let id = field.setting_id;
            // Raw bands switch the device to Custom. Avoid overriding a named EQ.
            if id == SettingId::VolumeAdjustments && named_eq {
                continue;
            }
            if matches!(
                id,
                SettingId::AmbientSoundMode
                    | SettingId::NoiseCancelingMode
                    | SettingId::TransparencyMode
                    | SettingId::WindNoiseSuppression
                    | SettingId::VolumeAdjustments
                    | SettingId::PresetEqualizerProfile
            ) && !matches!(field.value, Value::OptionalString(None))
                && device.setting(&id).as_ref().is_some_and(can_restore)
            {
                handler
                    .toggle_field(device, name.into(), id, true)
                    .await
                    .map_err(|e| e.to_string())?;
                field.is_enabled = true;
            }
        }
    }
    Ok(presets)
}

async fn activate_preset(
    handler: &QuickPresetsHandler,
    device: &DeviceRef,
    name: &str,
) -> Result<(), String> {
    let preset = handler
        .quick_presets(device)
        .await
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|p| p.name == name)
        .ok_or("Preset not found")?;
    let updates: Vec<_> = preset
        .fields
        .into_iter()
        .filter(|field| field.is_enabled)
        .filter(|field| {
            device
                .setting(&field.setting_id)
                .as_ref()
                .is_some_and(can_restore)
        })
        .map(|field| (field.setting_id, field.value))
        .collect();
    if updates.is_empty() {
        return Err("Choose at least one available setting for this preset.".into());
    }
    device
        .set_setting_values(updates)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn activate_quick_preset(
    state: State<'_, AppState>,
    name: String,
) -> Result<DeviceSnapshot, String> {
    let guard = state.active.lock().await;
    let active = guard.as_ref().ok_or("No device connected")?;
    activate_preset(&active.presets, active.device.as_ref(), &name).await?;
    Ok(build_snapshot(&active.mac_address, active.device.as_ref()))
}

#[tauri::command]
async fn delete_quick_preset(
    state: State<'_, AppState>,
    name: String,
) -> Result<Vec<QuickPreset>, String> {
    let guard = state.active.lock().await;
    let active = guard.as_ref().ok_or("No device connected")?;
    let handler = &active.presets;
    handler
        .delete(active.device.as_ref(), name)
        .await
        .map_err(|e| e.to_string())?;
    handler
        .quick_presets(active.device.as_ref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn toggle_quick_preset_field(
    state: State<'_, AppState>,
    name: String,
    setting_id: SettingId,
    is_enabled: bool,
) -> Result<Vec<QuickPreset>, String> {
    let guard = state.active.lock().await;
    let active = guard.as_ref().ok_or("No device connected")?;
    let handler = &active.presets;
    handler
        .toggle_field(active.device.as_ref(), name, setting_id, is_enabled)
        .await
        .map_err(|e| e.to_string())?;
    handler
        .quick_presets(active.device.as_ref())
        .await
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let config_dir = dirs::config_dir()
                .unwrap_or_else(|| std::path::PathBuf::from("."))
                .join("BudTune");
            std::fs::create_dir_all(&config_dir)?;
            let db_path = config_dir.join("budtune.sqlite");
            let session = tauri::async_runtime::block_on(OpenSCQ30Session::new(db_path))
                .map_err(|e| anyhow::anyhow!("Failed to initialize BudTune database: {e}"))?;

            app.manage(bluetooth::NearbyScan::default());
            app.manage(AppState {
                session: Arc::new(session),
                data_dir: config_dir,
                active: Mutex::new(None),
            });
            #[cfg(windows)]
            if let Err(error) = tray::install(app) {
                eprintln!("Tray unavailable, Close will exit BudTune: {error}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            audio::audio_outputs,
            audio::set_audio_output,
            import_legacy_profiles,
            list_device_models,
            list_paired_devices,
            bluetooth::list_available_bluetooth_devices,
            bluetooth::discover_bluetooth_devices,
            bluetooth::stop_bluetooth_scan,
            enable_bluetooth,
            open_bluetooth_settings,
            pair_device,
            unpair_device,
            connect_device,
            start_demo,
            disconnect_device,
            get_device_snapshot,
            set_setting_values,
            list_quick_presets,
            save_quick_preset,
            activate_quick_preset,
            delete_quick_preset,
            toggle_quick_preset_field,
        ])
        .run(tauri::generate_context!())
        .expect("error while running BudTune");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn same_model_devices_have_independent_storage_and_imports() {
        let root = std::path::Path::new("devices-test");
        assert_ne!(
            device_path(root, MacAddr6::nil()),
            device_path(root, MacAddr6::from([0, 0, 0, 0, 0, 1]))
        );
        let legacy = OpenSCQ30Database::new_in_memory().await.unwrap();
        let one = OpenSCQ30Database::new_in_memory().await.unwrap();
        let two = OpenSCQ30Database::new_in_memory().await.unwrap();
        let model = DeviceModel::SoundcoreA3947;
        legacy
            .upsert_equalizer_profile(model, "Test".into(), vec![10; 8])
            .await
            .unwrap();
        assert_eq!(
            copy_missing_profiles(&legacy, &one, model).await.unwrap(),
            1
        );
        one.upsert_equalizer_profile(model, "Test".into(), vec![20; 8])
            .await
            .unwrap();
        assert_eq!(
            copy_missing_profiles(&legacy, &one, model).await.unwrap(),
            0
        );
        assert_eq!(
            one.fetch_equalizer_profile(model, "Test".into())
                .await
                .unwrap(),
            vec![20; 8]
        );
        assert!(
            two.fetch_all_equalizer_profiles(model)
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    #[ignore = "exports simulator data for the headless README screenshot script"]
    async fn export_demo_fixture() {
        let (device, _) = demo_device().await.unwrap();
        let fixture = serde_json::json!({
            "snapshot": build_snapshot(DEMO, device.as_ref()),
            "models": list_device_models()
        });
        let directory = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist");
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(
            directory.join("demo.json"),
            serde_json::to_vec(&fixture).unwrap(),
        )
        .unwrap();
    }

    #[tokio::test]
    async fn simulated_device_has_isolated_restorable_presets() {
        let (device, handler) = demo_device().await.unwrap();
        let dev = device.as_ref();
        let snapshot = build_snapshot(DEMO, dev);
        assert!(snapshot.demo && snapshot.connected);
        assert_eq!(snapshot.battery.right.as_ref().unwrap().percent, 80);
        let eq = SettingId::PresetEqualizerProfile;
        let before_eq = dev.setting(&eq).unwrap();
        assert!(save_preset(&handler, dev, "  ").await.is_err());
        let saved = save_preset(&handler, dev, "  Focus  ").await.unwrap();
        let preset = &saved[0];
        assert_eq!(preset.name, "Focus");
        let mode = SettingId::AmbientSoundMode;
        assert!(
            preset
                .fields
                .iter()
                .any(|f| f.setting_id == mode && f.is_enabled)
        );
        assert!(
            preset
                .fields
                .iter()
                .filter(|f| f.is_enabled)
                .all(|f| can_restore(&dev.setting(&f.setting_id).unwrap()))
        );
        let before = dev.setting(&mode).unwrap();
        if let Setting::Select { setting, value } = &before {
            let other = setting.options.iter().find(|opt| *opt != value).unwrap();
            dev.set_setting_values(vec![(mode, Value::String(other.clone()))])
                .await
                .unwrap();
            assert_ne!(dev.setting(&mode).unwrap(), before);
        }
        dev.set_setting_values(vec![(eq, Value::OptionalString(Some("Pop".into())))])
            .await
            .unwrap();
        assert_ne!(dev.setting(&eq).unwrap(), before_eq);
        activate_preset(&handler, dev, "Focus").await.unwrap();
        assert_eq!(dev.setting(&eq).unwrap(), before_eq);
        assert_eq!(dev.setting(&mode).unwrap(), before);
        for field in preset.fields.iter().filter(|f| f.is_enabled) {
            handler
                .toggle_field(dev, "Focus".into(), field.setting_id, false)
                .await
                .unwrap();
        }
        let updated = save_preset(&handler, dev, "Focus").await.unwrap();
        assert!(updated[0].fields.iter().all(|f| !f.is_enabled));
        assert!(activate_preset(&handler, dev, "Focus").await.is_err());
        let (other, isolated) = demo_device().await.unwrap();
        assert!(
            isolated
                .quick_presets(other.as_ref())
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn custom_bands_round_trip_without_a_named_eq() {
        let (device, handler) = demo_device().await.unwrap();
        let dev = device.as_ref();
        let bands = SettingId::VolumeAdjustments;
        let curve = Value::I16Vec(vec![10, -10, 0, 5, 20, 0, 0, -5]);
        dev.set_setting_values(vec![(bands, curve.clone())])
            .await
            .unwrap();
        let saved = save_preset(&handler, dev, "Custom").await.unwrap();
        assert!(
            saved[0]
                .fields
                .iter()
                .any(|f| f.setting_id == bands && f.is_enabled)
        );
        dev.set_setting_values(vec![(bands, Value::I16Vec(vec![0; 8]))])
            .await
            .unwrap();
        activate_preset(&handler, dev, "Custom").await.unwrap();
        assert_eq!(Value::from(dev.setting(&bands).unwrap()), curve);
    }

    #[tokio::test]
    async fn advertised_profiles_expose_their_reported_battery_readings() {
        use DeviceModel::*;
        let db = Arc::new(OpenSCQ30Database::new_in_memory().await.unwrap());
        for model in [
            SoundcoreA3957,
            SoundcoreA3954,
            SoundcoreA3947,
            SoundcoreD1202,
            SoundcoreA3949,
            SoundcoreA3968,
        ] {
            let registry = model.demo_device_registry(db.clone()).await.unwrap();
            let mac = model.demo_mac_address();
            let device = registry.connect(mac).await.unwrap();
            // Check the ordinary snapshot path without the demo-only sample levels.
            let state = build_snapshot(&mac.to_string(), device.as_ref());
            assert!(!state.demo && state.connected);
            assert!(!state.categories.is_empty());
            for (id, reading) in [
                (SettingId::BatteryLevelLeft, state.battery.left),
                (SettingId::BatteryLevelRight, state.battery.right),
                (SettingId::CaseBatteryLevel, state.battery.case),
                (SettingId::BatteryLevel, state.battery.device),
            ] {
                if let Some(Setting::Information { value, .. }) = device.setting(&id) {
                    assert_eq!(
                        reading.map(|r| r.percent),
                        battery_percent(&value),
                        "{model} {id}"
                    );
                }
            }
        }
    }

    #[test]
    fn uses_the_devices_reported_battery_scale() {
        assert_eq!(battery_percent("3/5"), Some(60));
        assert_eq!(battery_percent("2/100"), Some(2));
        assert_eq!(battery_percent("0/5"), Some(0));
        assert_eq!(battery_percent("255/5"), None);
        assert_eq!(battery_percent("1/0"), None);
    }
}
