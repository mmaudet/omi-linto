# omi-linto

An alternative to the official app of the Omi wearable, called the Device here. It transcribes with LinTO using your own token, summarizes with the LLM endpoint you choose, and can back up to your Twake Drive. It has no backend of its own.

The V1 spec is [issue #1](https://github.com/mmaudet/omi-linto/issues/1). The domain language is in [GLOSSARY.md](GLOSSARY.md) and the decisions are in [docs/adr](docs/adr).

**Status:** One Audio timeline across disconnections, on Android ([#10](https://github.com/mmaudet/omi-linto/issues/10)). On Android, the app finds the Device, pairs it, and shows its connection and battery level. While they are connected, it cuts the speech the Device hears into Conversations, without network or credentials. It goes on with the app closed and the screen off, connects again by itself when the Device comes back in range or Bluetooth turns back on, and finds the Device again when the app restarts. When the Device comes back, the app retrieves what it recorded while they were apart, and cuts it into Conversations at the times it was said, together with what the Device hears from then on: a Conversation goes on across a disconnection, and its audio holds what was said before, during and after, in order. Each closed Conversation keeps its audio as one MP4 file of the Device's Opus frames, which its screen plays back. The audio no Conversation covers is not kept. With call detection on, a phone call closes the Conversation in progress, and what the Device hears until the call ends is a Call.

## Requirements

- Node.js 22 and npm.
- On macOS, Watchman (`brew install watchman`). Without it, Metro can stop with `EMFILE: too many open files`.
- To build the Android app: JDK 21 (Temurin) and the Android SDK, as installed by Android Studio.
- A phone on Android 12 or later, with USB debugging on.
- A Device.

## Run the check

```sh
npm ci
npm run check
```

The check runs type checking, lint and the tests. The tests build the whole engine on Node with test adapters, including a fake Device that follows the Omi protocol. CI runs the same check on every push, and builds the Android development APK.

## Build the development APK

The development APK is an Expo development build: it loads the app's JavaScript from Metro, the development server on your computer.

**From CI.** Open the latest run of the CI workflow on GitHub Actions, download the `omi-linto-development-apk` artifact, unzip it, and install it with `adb install app-debug.apk`.

**Locally.** With the phone plugged in:

```sh
npx expo prebuild --platform android
JAVA_HOME=$(/usr/libexec/java_home -v 21) npx expo run:android
```

`expo run:android` builds the APK, installs it on the phone and starts Metro. The APK lands in `android/app/build/outputs/apk/debug/`.

**Connect the app to Metro.** Start Metro with `npm start`. When the phone is on the same Wi-Fi network as the computer, the app lists the server. Over USB, run `adb reverse tcp:8081 tcp:8081`, then choose **Enter URL manually** in the app and type `http://localhost:8081`.

## Owner check on a real phone

1. Release the Device from the official Omi app: force-stop it (Settings › Apps › Omi › Force stop) or remove the Device from it. The Device talks to one phone at a time and stops advertising while connected.
2. Turn airplane mode on, then Bluetooth back on: Capture needs no network. Reach Metro over USB.
3. Open omi-linto and go to the Device tab. Read the explanation, tap **Continue** and allow **Nearby devices**.
4. Tap **Find my Device**, then **Pair** next to the Device. If the search finds nothing within 30 seconds, the screen says so.
5. The Device shows **Connected** and its battery level.
6. Read the **Notifications** card, tap **Continue** and allow notifications. The notification shade shows **Capturing**, and stays so.
7. With the app in the foreground, speak near the Device. The Conversations tab shows a Conversation **In progress**, whose duration grows.
8. Stop speaking. Two minutes after the last speech, the Conversation shows **Pending**, with the duration of its speech. In Settings, a shorter silence closes the next Conversations sooner.
9. Tap the Conversation. Its screen shows when it started, its duration and its state. Tap **Play**: its audio plays from its first words to its end, with silence where the Device sent none. **Back 10 seconds**, **Forward 10 seconds** and the position bar move playback, and at the end it goes back to the start.
10. Speak again, and tap **Close** on the Conversation in progress while you speak: it closes at once, and the speech that goes on starts a new Conversation.
11. Stop speaking, then switch the Device off. It shows **Disconnected**, the notification **Device disconnected**, and the Conversation stays **In progress** for as long as the Device is off, since the phone cannot know what the Device hears meanwhile. Switch the Device on again: it connects by itself, and the Conversation shows **Pending** two minutes after the last speech, at once if they have passed.
12. Go back to the home screen, and walk away with the phone until the notification shows **Device disconnected**. Come back: it shows **Capturing** again, without opening the app.
13. Switch the Device off. Turn Bluetooth off, then on again, from the quick settings, and lock the phone. A minute later, switch the Device on: the notification shows **Capturing** again, without opening the app.
14. Lock the phone for 30 minutes near the Device, and speak now and then. Unlock it: the Conversations tab shows the Conversations of that time, each closed two minutes after its last speech.
15. Leave the phone in another room for ten minutes, and read a few sentences near the Device meanwhile. Bring the phone back and open the Device tab: it shows **Retrieving Offline recordings…** with the share received, then **All Offline recordings retrieved**. The Conversations tab shows a Conversation for the sentences read, dated when they were read, and its audio plays them. While the Device's clock is not set, the dates are only estimates, until [#11](https://github.com/mmaudet/omi-linto/issues/11).
16. Repeat the previous step with a few minutes of reading, and turn Bluetooth off from the quick settings while the Device tab shows **Retrieving Offline recordings…**. Turn it back on: the Retrieval goes on, or the Device tab says that the Device is not ready to send its Offline recordings and what to do; do it. The Conversations then hold each sentence once, except, from a Device whose firmware frees records as it sends them, up to 20 seconds of reading that it sent just before Bluetooth went off.
17. Read aloud near the Device, and in the middle of a sentence walk away with the phone until the notification shows **Device disconnected**: the Conversation stays **In progress**, and its duration stops growing. Keep reading while you come back, and stop once the Device tab shows **All Offline recordings retrieved**. Two minutes later, the Conversations tab shows one Conversation for the whole reading, and its audio plays it in order: before, while and after you were away. While the Device's clock is not set, until [#11](https://github.com/mmaudet/omi-linto/issues/11), the app dates what the Device recorded while you were away by when the phone came back: a silence just before you come back shifts it later, and a long one can split the reading in two.
18. Turn airplane mode off. In Settings, turn **Detect phone calls** on, read why the app needs the Phone permission and tap **Continue**: Android asks to allow the app to make and manage phone calls; allow it. Speak near the Device, then answer an incoming call and talk for a minute. The Conversation in progress shows **Pending**, and a Conversation marked **Call** shows **In progress**. Hang up: the Call shows **Pending** with the call's duration, its screen says that it holds only what the Device heard, and its audio plays your side of the call. The notification still shows **Capturing**.
19. Make an outgoing call and talk for a minute: it makes another Call in the same way.
20. Force-stop omi-linto (Settings › Apps › omi-linto › Force stop) and open it again: the Device shows **Connected** without pairing it again.
21. Go through the three tabs and a Conversation's screen with the phone in dark theme, in French, at the largest font size, and with TalkBack on. The screens follow the theme and the language, the text grows without being cut off, TalkBack reads a label for every control, the player's included, and it announces the connection status and the battery level when they change.

The app keeps its logs on the phone, as JSON lines, and the audio of the Conversations in `files/audio`: one `.m4a` file for each closed Conversation, and the `.frames` file of the one in progress. On a development build, read them with:

```sh
adb shell run-as io.github.mmaudet.omilinto cat files/logs/app.log
adb shell run-as io.github.mmaudet.omilinto ls -l files/audio
```

## Layout

- `src/engine`: the headless engine. The UI sends it commands and renders its observable state. It reaches the platform only through ports: the Device link (Bluetooth at the level of characteristics), the clock and timers, the logger, the database (SQLite), the app's files, Opus decoding and voice activity (Silero VAD), notifications, the background runtime that keeps Capture going while the app is closed, and the phone's call state. It writes each Conversation's MP4 file itself.
- `src/adapters`: the phone's side of the ports. Bluetooth goes through react-native-ble-plx ([ADR 0001](docs/adr/0001-react-native-instead-of-flutter.md)), the database through expo-sqlite, the files through expo-file-system.
- `modules/audio`: a local Expo module for Android. It decodes the Device's Opus frames with MediaCodec and runs Silero VAD with ONNX Runtime. Its model is the file the tests use ([models/README.md](modules/audio/models/README.md)).
- `modules/background`: a local Expo module for Android. A foreground service of the connectedDevice type keeps the app running with the screen off, behind a persistent notification that shows whether the Device is connected. It also shows the notices and runs the engine's timers, which keep the phone awake while one is pending: React Native pauses JavaScript timers in the background.
- `modules/calls`: a local Expo module for Android. It tells whether a phone call goes on, from the call state that the Phone permission lets the app read.
- `src/app` and `src/ui`: the screens, with Expo Router. Every string exists in English and French, following the phone's language. The screens follow the system's light or dark theme and font size, and label every control for screen readers. Audio plays through expo-audio.
- `test`: the engine tests, their fakes and their Node adapters: libopus in WebAssembly, onnxruntime-node, node:sqlite and the file system, with mp4box.js to read the audio files back. The fake Device sends real Opus frames of test speech ([fixtures/README.md](test/fixtures/README.md)).

The app name, the Android package `io.github.mmaudet.omilinto` and the `omilinto` scheme are provisional, until [#2](https://github.com/mmaudet/omi-linto/issues/2) settles them.

## License

Apache-2.0. See [LICENSE](LICENSE).
