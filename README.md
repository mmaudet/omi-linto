# omi-linto

An alternative to the official app of the Omi wearable, called the Device here. It transcribes with LinTO using your own token, summarizes with the LLM endpoint you choose, and can back up to your Twake Drive. It has no backend of its own.

The V1 spec is [issue #1](https://github.com/mmaudet/omi-linto/issues/1). The domain language is in [GLOSSARY.md](GLOSSARY.md) and the decisions are in [docs/adr](docs/adr).

**Status:** Pause and the Device's button, on Android ([#12](https://github.com/mmaudet/omi-linto/issues/12)). On Android, the app finds the Device, pairs it, and shows its connection and battery level. While they are connected, it cuts the speech the Device hears into Conversations, without network or credentials. It goes on with the app closed and the screen off, connects again by itself when the Device comes back in range or Bluetooth turns back on, and finds the Device again when the app restarts. When Android ends the app's process, Capture starts again by itself, without the app's screen. When the Device comes back, the app retrieves what it recorded while they were apart, and cuts it into Conversations at the times it was said, together with what the Device hears from then on: a Conversation goes on across a disconnection, and its audio holds what was said before, during and after, in order. At each connection, the app sets the Device's clock to the phone's time, and corrects the times of what the Device recorded after restarting, which its clock set back. A Conversation whose times the app could only estimate says that they are approximate. When the Device overwrote audio because its memory was full, the Device tab shows about how much, and a notification says so once. Each closed Conversation keeps its audio as one MP4 file of the Device's Opus frames, which its screen plays back. The audio no Conversation covers is not kept. With call detection on, a phone call closes the Conversation in progress, and what the Device hears until the call ends is a Call. The user Pauses and resumes from the Device tab, the notification, or a double tap on the Device's button, which vibrates. During a Pause, the phone keeps nothing of what the Device hears, live or recorded away from the phone, and turns the Device's microphone down to the level its firmware calls mute: 25 to 30 dB lower, which does not silence it. Should the phone fail to turn it down twice in a row, the Device tab and the notification say so, and the Device does not vibrate. A Pause counts as silence: one longer than the silence duration closes the Conversation in progress. It holds across the app's restarts and the Device's reconnections. A single tap on the Device's button closes the Conversation in progress. With a LinTO token entered in Settings, each closed Conversation goes to LinTO once the phone is online, and its screen then shows its Transcript, Segment by Segment, with its Speaker and times. The token stays in the phone's secure storage, out of the database, the logs and the backups.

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

The development APK is an Expo development build: it loads the app's JavaScript from Metro, the development server on your computer. After Android ends its process, its Capture service comes back and loads the JavaScript from Metro again, which can fail, as when Metro is not running: the service then stops 30 seconds later, and Capture waits for you to open the app.

**From CI.** Open the latest run of the CI workflow on GitHub Actions, download the `omi-linto-development-apk` artifact, unzip it, and install it with `adb install app-debug.apk`.

**Locally.** With the phone plugged in:

```sh
npx expo prebuild --platform android
JAVA_HOME=$(/usr/libexec/java_home -v 21) npx expo run:android
```

`expo run:android` builds the APK, installs it on the phone and starts Metro. The APK lands in `android/app/build/outputs/apk/debug/`.

**Connect the app to Metro.** Start Metro with `npm start`. When the phone is on the same Wi-Fi network as the computer, the app lists the server. Over USB, run `adb reverse tcp:8081 tcp:8081`, then choose **Enter URL manually** in the app and type `http://localhost:8081`.

## Build an APK that carries its JavaScript

Step 26 of the owner check needs an app that starts without Metro, and that adb can debug, to kill its process: a release APK, made debuggable. After `npx expo prebuild --platform android`, add `debuggable true` to the `release` build type in `android/app/build.gradle`, then:

```sh
cd android && JAVA_HOME=$(/usr/libexec/java_home -v 21) ./gradlew assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

The generated project signs the release APK with the debug key, so it replaces the development APK and keeps the app's data. Install the development APK again afterwards.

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
15. Leave the phone in another room for ten minutes, and read a few sentences near the Device meanwhile. Bring the phone back and open the Device tab: it shows **Retrieving Offline recordings…** with the share received, then **All Offline recordings retrieved**. The Conversations tab shows a Conversation for the sentences read, dated when they were read, and its audio plays them.
16. Repeat the previous step with a few minutes of reading, and turn Bluetooth off from the quick settings while the Device tab shows **Retrieving Offline recordings…**. Turn it back on: the Retrieval goes on, or the Device tab says that the Device is not ready to send its Offline recordings and what to do; do it. The Conversations then hold each sentence once, except, from a Device whose firmware frees records as it sends them, up to 20 seconds of reading that it sent just before Bluetooth went off.
17. Read aloud near the Device, and in the middle of a sentence walk away with the phone until the notification shows **Device disconnected**: the Conversation stays **In progress**, and its duration stops growing. Keep reading while you come back, and stop once the Device tab shows **All Offline recordings retrieved**. Two minutes later, the Conversations tab shows one Conversation for the whole reading, and its audio plays it in order: before, while and after you were away.
18. Leave the phone behind for an hour or more with the Device on you. A few minutes after you leave, speak near the Device; then switch the Device off and on again, and speak again at once; speak again later. Come back: once the Device tab shows **All Offline recordings retrieved**, the Conversations tab shows a Conversation for each time you spoke, at the time you spoke within a few seconds, before and after the restart, and none says that its time is approximate.
19. Turn airplane mode off. In Settings, turn **Detect phone calls** on, read why the app needs the Phone permission and tap **Continue**: Android asks to allow the app to make and manage phone calls; allow it. Speak near the Device, then answer an incoming call and talk for a minute. The Conversation in progress shows **Pending**, and a Conversation marked **Call** shows **In progress**. Hang up: the Call shows **Pending** with the call's duration, its screen says that it holds only what the Device heard, and its audio plays your side of the call. The notification still shows **Capturing**.
20. Make an outgoing call and talk for a minute: it makes another Call in the same way.
21. In Settings, under **LinTO transcription**, enter a wrong token and tap **Check and save**: the screen says that LinTO refused it. Then enter a LinTO token created in LinTO Studio: the screen says that LinTO accepted it, and the field empties. Every Conversation that shows **Pending** then goes to LinTO, the newest first, those from before included: each costs an API call, and its duration counts against the organization's quota. A few minutes later, a Conversation shows **Transcribed**, and its screen shows the Transcript under the audio: each Segment with its Speaker (**Speaker 1**, **Speaker 2**…), when it starts and ends in the audio, and its text in the language spoken. Speak with someone near the Device, in French then in English: their Conversation, once closed and transcribed, tells the two Speakers apart and keeps each language. Turn airplane mode on, speak, and let the Conversation close: it stays **Pending**, and its screen says that its Transcript will appear once LinTO has transcribed it. Turn airplane mode off: it goes to LinTO at once.
22. Force-stop omi-linto (Settings › Apps › omi-linto › Force stop) and open it again: the Device shows **Connected** without pairing it again, and Settings says that each Conversation goes to LinTO, with the token kept. Tap **Remove the token**: Settings says that Conversations wait for a token, and the next Conversation stays **Pending**, its screen asking for a token. Enter the token again: that Conversation goes to LinTO at once.
23. On the Device tab, tap **Pause**: the card shows **Paused** and says that the phone keeps nothing and that the Device's microphone is turned down, not off. The Conversations tab shows the same card above the list, and the notification shows **Paused** with a **Resume** button. Speak: no Conversation starts. Tap **Resume** in the notification, then **Pause** in it: the app follows each. Resume, then double tap the Device's button, the second tap within about a third of a second: the Device vibrates for 300 ms, and the app shows **Paused**. Double tap again: it vibrates for 100 ms, and the app resumes. Speak, then tap the button once: the Conversation in progress closes at once. Never hold the button for 3 seconds: that switches the Device off.
24. Go through the three tabs and a Conversation's screen with the phone in dark theme, in French, at the largest font size, and with TalkBack on. The screens follow the theme and the language, the text grows without being cut off, TalkBack reads a label for every control, the player's included, and it announces the connection status and the battery level when they change. Pause and resume with a double tap on the Device's button while another tab is open: TalkBack says « En pause. Le téléphone ne garde rien. », then « La capture reprend. ».
25. Once the Device tab shows **All Offline recordings retrieved**, kill the app's process with SIGKILL: `adb shell run-as io.github.mmaudet.omilinto kill -9 $(adb shell pidof io.github.mmaudet.omilinto)`. Open omi-linto again, and read the exits in its log with `adb shell run-as io.github.mmaudet.omilinto cat files/logs/app.log | grep app.exited`: the last one has the time of the kill, the reason `SIGNALED` and the status 9. Force-stop omi-linto and open it again: the log adds one `app.exited` entry, with the reason `USER_REQUESTED`, and does not repeat the kill.
26. Install the APK that carries its JavaScript (see **Build an APK that carries its JavaScript**), open omi-linto, and wait for the Device tab to show **All Offline recordings retrieved**. Go to the home screen, kill the app's process with SIGKILL as in step 25, and speak near the Device right away, for a minute, without touching the phone. Within seconds, the persistent notification comes back by itself and shows what it showed before the kill: the service runs again. It then shows **Device disconnected**, and **Capturing** a few seconds later: the engine runs again and has connected to the Device. After the kill, the log holds `app.exited` with the reason `SIGNALED`, a single `device.connected`, and `retrieval.started` with at least one record: what the Device recorded while the app was gone. Open omi-linto: the Device shows **Connected**, the Conversations tab shows a Conversation for what you said from the kill on, and the notification shade holds one persistent notification of omi-linto. Pause, go to the home screen, kill the process again, and wait for the notification to come back: it shows **Paused**, and so does the Device tab once you open the app.
27. On Android 16 or later, have Android report the Device's presence to omi-linto. Until the app associates the Device with itself, do it through adb: `adb shell cmd companiondevice associate 0 io.github.mmaudet.omilinto <address>`, with the Device's Bluetooth address, which `adb shell cmd companiondevice list 0` shows for the official Omi app's association, if it has one. Open omi-linto: `adb shell cmd companiondevice list 0` shows the new association with `mNotifyOnDeviceNearby=true`. Force-stop omi-linto and wait a minute without opening it: `adb shell pidof io.github.mmaudet.omilinto` prints a process number, as Android started the app's process when the Device advertised. Open omi-linto: its log holds, after the `app.exited` entry with the reason `USER_REQUESTED`, a `device.presence` entry with the change `appeared`, from while the app was stopped, then one with the change `connected` as the app connects to the Device.
28. With the association of step 27, install the APK that carries its JavaScript and open omi-linto. Switch the Device off, and force-stop omi-linto once the notification shows **Device disconnected**: Android no longer starts the app's process by itself, as in step 26. Wait 30 seconds, then switch the Device on without touching the phone. Within seconds, the persistent notification comes back, then shows **Capturing**: Android reported the Device in range and started the app's process, which started Capture. The log holds, from the force-stop on, `app.exited` with the reason `USER_REQUESTED`, `device.presence` with the change `appeared`, then `device.connected` a few seconds later.

The app keeps its logs on the phone, as JSON lines, and the audio of the Conversations in `files/audio`: one `.m4a` file for each closed Conversation, and the `.frames` file of the one in progress. On a development build, read them with:

```sh
adb shell run-as io.github.mmaudet.omilinto cat files/logs/app.log
adb shell run-as io.github.mmaudet.omilinto ls -l files/audio
```

## Layout

- `src/engine`: the headless engine. The UI sends it commands and renders its observable state. It reaches the platform only through ports: the Device link (Bluetooth at the level of characteristics), the clock and timers, the keep-awake, which keeps the CPU from sleeping while audio waits to be processed, the logger, the database (SQLite), the app's files, Opus decoding and voice activity (Silero VAD), notifications, the background runtime that keeps Capture going while the app is closed, the phone's call state, secure storage, connectivity, HTTP, the exits of the app's process that Android recorded, and Android's reports of the Device's presence. It writes each Conversation's MP4 file itself, and runs the network work through a job queue in the database.
- `src/adapters`: the phone's side of the ports. Bluetooth goes through react-native-ble-plx ([ADR 0001](docs/adr/0001-react-native-instead-of-flutter.md)), the database through expo-sqlite, the files through expo-file-system, secure storage through expo-secure-store, connectivity through expo-network, and HTTP through React Native's fetch.
- `plugins`: the app's own Expo config plugins. `backup-rules.js` leaves the LinTO token out of Android's backups.
- `modules/audio`: a local Expo module for Android. It decodes the Device's Opus frames with libopus, built from xiph's release at the version the tests use, and runs Silero VAD with ONNX Runtime. Its model is the file the tests use ([models/README.md](modules/audio/models/README.md)).
- `modules/background`: a local Expo module for Android. A foreground service of the connectedDevice type keeps the app running with the screen off, behind a persistent notification that shows whether the Device is connected or the user has Paused, with a button to Pause or resume. It also shows the notices and runs the engine's timers, which keep the phone awake while one is pending: React Native pauses JavaScript timers in the background. The keep-awake goes through them, with one timer pending while it is acquired. When Android ends the app's process, it starts the service again, and the service starts the app's JavaScript without a screen; the service stops instead when the app may no longer connect to the Device, or when its JavaScript has not started 30 seconds later. The module reads what Android recorded each time it ended the app's process. Last, from Android 16, it asks Android to report the presence of the Device associated with the app: Android binds the module's companion device service when the Device comes in range or connects, and starts the app's process for it. The service keeps each report until the engine writes it to the log, and when the Device comes in range while the app's JavaScript does not run, it starts the Capture service, which starts the JavaScript.
- `modules/calls`: a local Expo module for Android. It tells whether a phone call goes on, from the call state that the Phone permission lets the app read.
- `index.ts`: the app's entry. It hands the screens to Expo Router and starts the engine as the JavaScript loads, with or without a screen.
- `src/app` and `src/ui`: the screens, with Expo Router. Every string exists in English and French, following the phone's language. The screens follow the system's light or dark theme and font size, and label every control for screen readers. Audio plays through expo-audio.
- `test`: the engine tests, their fakes and their Node adapters: libopus in WebAssembly, onnxruntime-node, node:sqlite and the file system, with mp4box.js to read the audio files back. The fake Device sends real Opus frames of test speech ([fixtures/README.md](test/fixtures/README.md)), and a fake LinTO answers over real HTTP as the LinTO spike found ([docs/linto-spike-2026-11-28.md](docs/linto-spike-2026-11-28.md)).

The app name, the Android package `io.github.mmaudet.omilinto` and the `omilinto` scheme are provisional, until [#2](https://github.com/mmaudet/omi-linto/issues/2) settles them.

## License

Apache-2.0. See [LICENSE](LICENSE).
