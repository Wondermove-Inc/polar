use serde::Serialize;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use windows_sys::Win32::UI::{
    Input::XboxController::*,
    WindowsAndMessaging::{GA_ROOT, GetAncestor, GetForegroundWindow},
};

#[derive(Serialize)]
pub struct ControllerState {
    foreground: bool,
    buttons: Option<u16>,
}

#[derive(Default)]
struct Slots {
    connected: [bool; XUSER_MAX_COUNT as usize],
    last_probe: Option<Instant>,
}

impl Slots {
    fn sample(&mut self, now: Instant, mut read: impl FnMut(u32) -> Option<u16>) -> Option<u16> {
        // Empty XInput slots can be slow to query. Probe them only when looking for new devices.
        let probe = self
            .last_probe
            .is_none_or(|last| now.duration_since(last) >= Duration::from_secs(2));
        if probe {
            self.last_probe = Some(now);
        }
        let mut active = None;
        for (index, connected) in self.connected.iter_mut().enumerate() {
            if probe || *connected {
                let mask = read(index as u32);
                *connected = mask.is_some();
                if active.unwrap_or(0) == 0 && mask.is_some() {
                    active = mask;
                }
            }
        }
        active
    }
}
fn buttons(pad: XINPUT_GAMEPAD) -> u16 {
    let mask = pad.wButtons
        & (XINPUT_GAMEPAD_A
            | XINPUT_GAMEPAD_B
            | XINPUT_GAMEPAD_START
            | XINPUT_GAMEPAD_LEFT_SHOULDER
            | XINPUT_GAMEPAD_RIGHT_SHOULDER
            | XINPUT_GAMEPAD_DPAD_LEFT
            | XINPUT_GAMEPAD_DPAD_RIGHT
            | XINPUT_GAMEPAD_DPAD_UP
            | XINPUT_GAMEPAD_DPAD_DOWN);
    let x = i32::from(pad.sThumbLX);
    let y = i32::from(pad.sThumbLY);
    let stick = if x.abs().max(y.abs()) <= 21_300 {
        0
    } else if x.abs() > y.abs() {
        if x < 0 {
            XINPUT_GAMEPAD_DPAD_LEFT
        } else {
            XINPUT_GAMEPAD_DPAD_RIGHT
        }
    } else if y < 0 {
        XINPUT_GAMEPAD_DPAD_DOWN
    } else {
        XINPUT_GAMEPAD_DPAD_UP
    };
    mask | stick
}

#[tauri::command]
pub async fn controller_state(window: tauri::WebviewWindow) -> Result<ControllerState, String> {
    static SLOTS: std::sync::LazyLock<Mutex<Slots>> = std::sync::LazyLock::new(Mutex::default);
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    // A foreground WebView child belongs to this window; an owned file picker has its own root.
    let foreground = || unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) == hwnd };
    let buttons = if foreground() {
        SLOTS.lock().unwrap().sample(Instant::now(), |index| {
            let mut state = XINPUT_STATE::default();
            (unsafe { XInputGetState(index, &mut state) } == 0).then(|| buttons(state.Gamepad))
        })
    } else {
        None
    };
    Ok(ControllerState {
        foreground: foreground(),
        buttons,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_the_dominant_axis_and_only_launcher_buttons() {
        let mut pad = XINPUT_GAMEPAD {
            wButtons: XINPUT_GAMEPAD_A | XINPUT_GAMEPAD_Y,
            sThumbLX: 5000,
            sThumbLY: -100,
            ..Default::default()
        };
        assert_eq!(buttons(pad), XINPUT_GAMEPAD_A);
        pad.sThumbLX = i16::MIN;
        pad.sThumbLY = 24_000;
        assert_eq!(buttons(pad), XINPUT_GAMEPAD_A | XINPUT_GAMEPAD_DPAD_LEFT);
        pad.sThumbLX = 0;
        assert_eq!(buttons(pad), XINPUT_GAMEPAD_A | XINPUT_GAMEPAD_DPAD_UP);
    }

    #[test]
    fn preserves_both_shoulders_for_shelf_paging() {
        let shoulders = XINPUT_GAMEPAD_LEFT_SHOULDER | XINPUT_GAMEPAD_RIGHT_SHOULDER;
        let pad = XINPUT_GAMEPAD {
            wButtons: shoulders,
            ..Default::default()
        };
        assert_eq!(buttons(pad), shoulders);
    }

    #[test]
    fn checks_connected_slots_and_periodically_discovers_new_ones() {
        let mut slots = Slots::default();
        let start = Instant::now();
        assert_eq!(
            slots.sample(start, |i| match i {
                0 => Some(0),
                2 => Some(8),
                _ => None,
            }),
            Some(8)
        );
        let mut polled = Vec::new();
        assert_eq!(
            slots.sample(start + Duration::from_millis(35), |i| {
                polled.push(i);
                None
            }),
            None
        );
        assert_eq!(polled, [0, 2]);
        assert_eq!(
            slots.sample(start + Duration::from_secs(3), |i| (i == 3).then_some(4096)),
            Some(4096)
        );
    }
}
