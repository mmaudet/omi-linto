# Firmware updates in the app, chosen by Omi's API

The app updates the Device's firmware itself, over Bluetooth, with MCUmgr through `@playerdata/react-native-mcu-manager`. MCUmgr is the Nordic mechanism the official Omi app uses. Otherwise users would keep the official app installed just for updates, and while that app runs it competes for the Device and retrieves the Offline recordings. The Device accepts a single connection (`CONFIG_BT_MAX_CONN=1` in `omi/firmware/omi/omi.conf`, BasedHardware/omi at 799aa28).

To choose the firmware, the app asks Omi's public API (`GET /v2/firmware/latest`, no account) instead of reading Omi's GitHub releases itself. The API skips blocked releases and checks bootloader compatibility (`backend/routers/firmware.py`). Redoing that selection on our side would risk flashing an unsuitable image. The API is Omi's, not a server of our own, so ADR 0002 stands.

## Consequences

- Once a day, the API receives the Device's model and firmware and hardware revisions, along with the phone's IP address. When the API is unreachable, the app offers no update and nothing else changes.
- Requests without an account never get partial rollouts, so the app receives an update only once Omi has fully rolled it out.
- The bootloader overwrites the previous firmware with no automatic rollback (`SB_CONFIG_MCUBOOT_MODE_OVERWRITE_ONLY` in `omi/firmware/omi/sysbuild.conf`). The app follows the update steps published with each release, and the flow is tested on a real Device.

## Considered Options

- Keep the official app for updates: rejected for the friction, and because that app retrieves the Offline recordings while it is connected.
- Select the firmware from Omi's GitHub releases directly: rejected because it duplicates the blocked-release and bootloader checks.
