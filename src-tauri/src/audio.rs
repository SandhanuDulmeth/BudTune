//! Per-endpoint controls. Only active render devices are eligible, never inputs.
use serde::Serialize;

#[derive(Serialize)]
pub struct Output {
    id: String,
    name: String,
    volume: u8,
    muted: bool,
}

#[tauri::command]
pub async fn audio_outputs() -> Result<Option<Vec<Output>>, String> {
    #[cfg(windows)]
    return platform::request(None).await.map(Some);
    #[cfg(not(windows))]
    Ok(None)
}

#[tauri::command]
pub async fn set_audio_output(
    id: String,
    volume: Option<u8>,
    muted: Option<bool>,
) -> Result<Output, String> {
    if id.is_empty() || volume.is_some_and(|n| n > 100) || volume.is_some() == muted.is_some() {
        return Err("Choose an output and change one volume or mute setting.".into());
    }
    #[cfg(windows)]
    return platform::request(Some((id, volume, muted)))
        .await?
        .pop()
        .ok_or_else(|| "Output disconnected. Refresh audio outputs.".into());
    #[cfg(not(windows))]
    Err("Audio output controls require Windows.".into())
}

#[cfg(windows)]
mod platform {
    use super::Output;
    use windows::{
        Win32::{
            Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
            Media::Audio::{
                DEVICE_STATE_ACTIVE, Endpoints::IAudioEndpointVolume, IMMDevice,
                IMMDeviceEnumerator, MMDeviceEnumerator, eRender,
            },
            System::Com::{
                CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
                CoUninitialize, STGM_READ,
                StructuredStorage::{PropVariantClear, PropVariantToStringAlloc},
            },
        },
        core::{PWSTR, Result as WinResult},
    };

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }

    type Edit = (String, Option<u8>, Option<bool>);

    // Keep COM initialization, use and cleanup on the same worker thread.
    pub(super) async fn request(edit: Option<Edit>) -> Result<Vec<Output>, String> {
        tokio::task::spawn_blocking(move || enumerate(edit).map_err(|e| e.to_string()))
            .await
            .map_err(|e| e.to_string())?
    }

    // GetId and PropVariantToStringAlloc return owned, task-allocated strings.
    unsafe fn owned_string(raw: PWSTR) -> String {
        unsafe {
            let text = raw.to_string().unwrap_or_default();
            CoTaskMemFree(Some(raw.0.cast()));
            text
        }
    }

    fn name(device: &IMMDevice) -> WinResult<String> {
        unsafe {
            let store = device.OpenPropertyStore(STGM_READ)?;
            let mut value = store.GetValue(&PKEY_Device_FriendlyName)?;
            let result = PropVariantToStringAlloc(&value);
            let _ = PropVariantClear(&mut value);
            Ok(owned_string(result?))
        }
    }

    fn enumerate(edit: Option<Edit>) -> WinResult<Vec<Output>> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let _apartment = Apartment;
            let manager: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let devices = manager.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
            let mut result = Vec::new();
            for index in 0..devices.GetCount()? {
                let Ok(device) = devices.Item(index) else {
                    continue;
                };
                let Ok(raw) = device.GetId() else { continue };
                let id = owned_string(raw);
                if id.is_empty() || edit.as_ref().is_some_and(|(target, ..)| target != &id) {
                    continue;
                }
                let volume_control: IAudioEndpointVolume = match device.Activate(CLSCTX_ALL, None) {
                    Ok(endpoint) => endpoint,
                    Err(_) if edit.is_none() => continue,
                    Err(error) => return Err(error),
                };
                if let Some((_, level, mute)) = &edit {
                    if let Some(n) = level {
                        volume_control
                            .SetMasterVolumeLevelScalar(f32::from(*n) / 100.0, std::ptr::null())?;
                    }
                    if let Some(muted) = mute {
                        volume_control.SetMute(*muted, std::ptr::null())?;
                    }
                }
                let volume = (volume_control.GetMasterVolumeLevelScalar()? * 100.).round() as u8;
                let muted = volume_control.GetMute()?.as_bool();
                result.push(Output {
                    id,
                    name: name(&device).unwrap_or_else(|_| format!("Audio output {}", index + 1)),
                    volume,
                    muted,
                });
                if edit.is_some() {
                    break;
                }
            }
            Ok(result)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn invalid_edits_fail_before_accessing_audio() {
        assert!(
            set_audio_output("test".into(), Some(101), None)
                .await
                .is_err()
        );
        assert!(
            set_audio_output("test".into(), Some(5), Some(false))
                .await
                .is_err()
        );
        assert!(
            set_audio_output(String::new(), None, Some(true))
                .await
                .is_err()
        );
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn reads_windows_outputs_without_writing() {
        let outputs = audio_outputs().await.unwrap().unwrap();
        assert!(outputs.iter().all(|d| !d.id.is_empty() && d.volume <= 100));
        println!("{} active audio outputs", outputs.len());
    }
}
