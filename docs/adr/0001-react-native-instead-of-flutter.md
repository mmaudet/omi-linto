# React Native instead of Flutter

We build the app in React Native with Expo, although the official Omi app it replaces is written in Flutter and would be the natural base for a fork. React Native is the product owner's preference, and it is viable: Omi publishes an MIT-licensed React Native SDK (`@omiai/omi-react-native`, built on react-native-ble-plx) that covers Device discovery, connection, audio notifications, codec and battery.

## Consequences

- The Flutter app is a reference we read, not code we reuse. The Offline recording protocol exists only in its Dart code (`app/lib/services/devices/ring_protocol.dart` and `app/lib/services/wals/ring_storage_sync.dart` in BasedHardware/omi at 799aa28) and must be ported to TypeScript.
- The React Native SDK does not decode Opus, so Opus decoding is a native module we write in Kotlin and Swift.
- Background Capture needs platform work the SDK does not provide: a foreground service on Android, the Bluetooth background mode and state restoration on iOS.
- Both platforms are specified together, with no Android-only choice; Android ships first, iOS second.
- The app does not depend on the SDK itself; it reads it as a reference for the UUIDs and the MTU of 512. The SDK pins react-native-ble-plx 2, whose Android build dates from 2021 (`jcenter()`, Android Gradle plugin 3.1.4), far behind the Gradle 9 of Expo SDK 58. It also speaks the Omi protocol over a private BleManager, while the engine owns that protocol above a Device link at the level of characteristics. The Device link's Android adapter uses react-native-ble-plx 3 directly. The product owner decided this on 2026-11-28, while building the walking skeleton (#5).
