# LinTO spike findings (2026-11-28)

These findings answer the open questions of #4, raised by spec #1, with tests run on 2026-11-28 against LinTO Studio Cloud (https://studio.linto.ai). The transcription tickets (#13, #14, #15, #17, #18, #19, #21) build on them.

## How the tests were run

- **Token.** A LinTO token the owner created for the spike. It belongs to a machine user (`"type": "machine"`) whose role in the organization is quick meeting (3); the organization's permission bitmask is 63, microphone included. The scripts read the token from a file outside the repository and replaced it with `<token>` in everything they printed.
- **Organization.** A shared organization on a complimentary Business plan (`"planKey": "business"`, `"mode": "comp"`), with no quota limits and unmetered Live minutes. The tests cost nothing and the usage counters still moved, but no quota error could be triggered: those answers come from LinTO's terms and its deployed web app.
- **Audio.** A 9-second public-domain LibriVox reading in English. Batch requests sent it as Opus in MP4 written by the app's own MP4 writer (#7): 448 Opus packets of 20 ms, 16 kHz mono, 41,944 bytes. Live mode received the same reading as 16 kHz mono 16-bit PCM, sent as speech, 2 s of silence, the speech again and 4 s of silence (23.92 s in all).
- **Cleanup.** The three test conversations were deleted and every Live session discarded; the organization's conversation count was 145 before and after. A quick meeting that an earlier client of the same user had left running since 2026-11-24 was discarded with the owner's approval.
- **Redactions.** `<token>`, `<org>`, `<userId>`, `<conversationId>` and `<sessionId>` stand for real values. The audio WebSocket URL of a Live session is never quoted (see question 10).

## Sources

- LinTO Studio API reference (Swagger): https://studio.linto.ai/cm-api/apidoc/
- A LinTO Studio API quickstart the owner provided (not public). Its requests match the API reference.
- LinTO Studio's source code (AGPL-3.0), `master` at commit `a7083437f776865a450baa5cb9bea5e7b334794e`: https://github.com/linto-ai/linto-studio. Source paths below are relative to that repository.
- LinTO Studio's deployed configuration (https://studio.linto.ai/config.js) and web app bundle (https://studio.linto.ai/assets/index-0imcuZhk.js, as served on 2026-11-28). The bundle holds the quota error handling, which the open-source code lacks.
- LinTO's terms, in French:
  - Conditions générales de vente (terms of sale), version 1.1 of 2026-10-19: https://linto.ai/cgv/
  - Politique de confidentialité (privacy policy), version 1.0 of 2026-10-19: https://linto.ai/privacy/
  - Accord de sous-traitance (DPA), version 1.0 of 2026-10-20: https://linto.ai/dpa/
  - Pricing: https://linto.ai/pricing/

## Answers at a glance

| # | Question | Answer |
| --- | --- | --- |
| 1 | Does the batch API accept Opus in MP4? | Yes. The 500 MB cap (500 MiB in the code) holds 31 to 35 hours of the Device's audio, so neither WAV nor a split is needed. |
| 2 | Socket.IO URL and authentication | `wss://studio.linto.ai/cm-api/socket.io/`, with the token in the handshake's auth payload, then the room `<sessionId>/<channelId>`. |
| 3 | Deleting a LinTO conversation | `DELETE /cm-api/api/conversations/<conversationId>/`, which also deletes the stored audio. |
| 4 | How long LinTO keeps the audio | Until the LinTO conversation is deleted. Deleted data then leaves LinTO's daily backups as they rotate, at a period LinTO does not publish. |
| 5 | Automatic language in Live mode | Works, detected per segment. Tested in English only. |
| 6 | Does API transcription count against Premium's 30 hours? | Yes. Each file's duration is added at upload to the `import.minutes` quota, 1,800 minutes a month on Premium. |
| 7 | Batch flow | Upload, poll the LinTO conversation, read its turns. The detected language comes per turn, not per conversation. |
| 8 | Languages that can be forced | Batch: `fr`, `en`, `de`, `es`, `it`, `pt`, `nl`, `ru`, `zh`, `ja`, `ko`, `ar`. Live mode: `fr-FR`, `en-US`, `es-ES`, `de-DE`, `nl-NL`, `pt-BR`, `ar-SA`, `it-IT`, `ru-RU`. |
| 9 | Validating a token and reading its expiry | `GET /cm-api/api/users/self/` and its `tokenExpiresAt`. |
| 10 | Live mode flow | A LinTO "quick meeting": create it, stream PCM to its WebSocket, read results over Socket.IO, discard it with one `DELETE`. |
| 11 | Telling the errors apart | Four distinct 401 bodies for token problems (observed). Quota errors carry `code` and `capability` (read in LinTO's web app, not observed). |

## 1. Opus in MP4

The upload of the Opus in MP4 file (b1):

```text
POST /cm-api/api/organizations/<org>/conversations/create/
Authorization: Bearer <token>
Content-Type: multipart/form-data
  file: speech-device.m4a (audio/mp4, 41,944 bytes), other fields as in question 7

201 {"message":"A conversation is currently being processed","conversationId":"<conversationId>"}
```

The first poll, 4.4 s after the upload started, found the transcription done, with the expected text. LinTO stores the audio as an MP3 transcode: the LinTO conversation's `metadata.audio` is `{"filename":"speech-device.m4a","duration":9.036,"mimetype":"audio/mpeg","filepath":"audios/<uuid>.mp3"}`, and its `metadata.file` describes a 16 kHz mono MP3 at 96 kbps.

**Size cap.** `studio-api/.envdefault` sets `EXPRESS_SIZE_FILE_MAX=500mb`. `studio-api/components/WebServer/index.js` gives it to the upload middleware, parsed by the `bytes` package in binary units (524,288,000 bytes), with the same value as fallback. Its limit handler raises `ConversationFileTooLarge`, which the error handler turns into this answer (read in the source, not observed):

```text
413 {"message":"File exceeds the maximum allowed size of 500MB","code":"FILE_TOO_LARGE","maxSize":"500MB","maxSizeBytes":524288000}
```

The deployed value was not measured.

**Duration under the cap.** The test file averages 37.4 kbps, MP4 tables included (41,944 bytes for 8.96 s), so 524,288,000 bytes would last 31 hours. At the Device's nominal 32 kbps, plus the MP4 sample table's 4 bytes per 20 ms packet (4,200 bytes per second), they would last 34.7 hours. No Conversation gets near this, so the WAV fallback and the split beyond about 4 hours that #1 planned are not needed.

## 2. Socket.IO

LinTO Studio's deployed configuration sets `"VUE_APP_SESSION_WS_PATH": "/cm-api/socket.io"`, and its web app connects with `io(url, { path, auth, transports })` (`studio-frontend/src/services/websocket/ApiEventWebSocket.js`). The spike spoke the Engine.IO 4 protocol directly over a WebSocket:

```text
connect   wss://studio.linto.ai/cm-api/socket.io/?EIO=4&transport=websocket
server    0{"sid":"…",…}                         Engine.IO open
client    40{"token":"<token>"}                  Socket.IO connect, the token as auth payload
server    40{"sid":"…"}                          connected
client    42["join_room","<sessionId>/1400"]     the room of the session's channel
```

The server reads `socket.handshake.auth.token` (`isAuthenticateSocket` in `studio-api/components/WebServer/config/passport/middleware.js`). Observed answers to bad connect packets:

| Connect packet | Server answer |
| --- | --- |
| `40` (no auth payload) | `44{"message":"Authentication token is missing"}` |
| `40{}` | `44{"message":"Authentication token is missing"}` |
| `40{"token":"not-a-jwt"}` | `44{"message":"Authentication failed"}` |
| `40{"token":"<token with one signature character changed>"}` | `44{"message":"Invalid or expired token"}` |

The room is `<sessionId>/<channelId>`, where `channelId` is the channel's `id` (1400 in the test), not its `index` (0). A first run that joined `<sessionId>/0` received no results and no error. LinTO's live page builds the room the same way (`studio-frontend/src/components/SessionLiveNG.vue` passes the active channel's id to `subscribeSessionRoom`).

After joining, the spike received `broker_ok` four times without payload, `orga_<org>_session_update` (`{"added":[],"removed":[],"updated":[<session>]}`) when the session became active, then the `partial` and `final` events of question 10.

## 3. Deleting a LinTO conversation

```text
DELETE /cm-api/api/conversations/<conversationId>/
200 {"message":"Conversation has been deleted"}
```

Afterwards, a `GET` of the same id, a second `DELETE`, and any unknown id all answer `401 {"message":"User doesn't have access to the conversation"}`. A retried deletion can therefore count that answer as done, once `GET /cm-api/api/users/self/` has shown that the token still works.

In the source, the deletion removes the stored audio file and its waveform when no other LinTO conversation uses them, then the conversation record (`deleteConversationCascade` in `studio-api/components/WebServer/controllers/organization/utility.js`, `deleteAudioFileIfOrphaned` in `studio-api/components/WebServer/controllers/files/store.js`).

## 4. How long LinTO keeps the audio

- Privacy policy, section 5: Contents (audio, transcripts) are kept "jusqu'à leur suppression par le client ; voir le DPA".
- DPA, 11.3: "les transcriptions et les fichiers audio/vidéo sont supprimés lors de la suppression de la conversation ou de l'organisation concernée", and "les données supprimées disparaissent des sauvegardes à mesure de leur rotation". Annex 2.6 repeats the deletion, "fichiers stockés compris". Annex 2.5 describes a "Sauvegarde quotidienne des machines de production, conservée en France" but gives no rotation period.
- Privacy policy, section 4: the servers are in France, rented from OVH, and "Aucun Contenu n'est envoyé à un fournisseur de modèles ou d'API extérieur."
- Live mode with `keepAudio: false` kept no audio file: the channel's `audioFile` is empty, and discarding the session created no LinTO conversation.

LinTO therefore keeps the audio until the app deletes the LinTO conversation, removes it from its storage at once, and from its backups as they rotate. Only LinTO can say how long the rotation takes.

## 5. Automatic language in Live mode

The quick meeting was created without a `languages` field, and its channel came back with all nine languages of the "LinTO Live" profile. The transcriber then detected the language per segment: the first partial had `"lang": null`, every later result `"lang": "en-US"`. Only English was tested.

## 6. Premium's 30 hours

- Terms, 6.1: Premium's "Transcription de fichiers limitée à 30 heures par mois", while AI, chatbot and API are "en usage illimité au sens de l'article 6.3". Annex 1 sets Premium's API threshold at 5,000 calls a month; the Free plan has 2 hours and 100 calls.
- `GET /cm-api/cloud/plans` lists Premium's entitlements as `"import.minutes": {"type":"quota","limit":1800,"period":"monthly","scope":"org"}` and `"api.calls": {"type":"quota","limit":5000,"period":"monthly","scope":"org"}`.
- Measured: uploading the 9-second file through the API added 0.15 to `import.minutes` (its 9.036 s, already counted 2 s after the upload) and 1 to `api.calls`.

Transcription through the API therefore counts against the 30 hours. Three rules of the terms go with it:

- 6.2: the quotas reset "à la date anniversaire de la souscription" (UTC), not on the first of the month.
- 6.4: a reached quota refuses new requests, and "Un fichier dont la durée dépasse le volume restant est refusé en entier."
- 6.3: "illimité" means fair use, "l'usage humain normal d'une personne ou d'une équipe dans son travail, à l'exclusion de tout usage automatisé, industriel ou de revente". The app makes one API call per Batch transcription, far below the 5,000 threshold.

Live mode is billed apart (7.2): prepaid language-minutes, 16 of them offered once to Premium and Business organizations. A start needs at least 10 language-minutes per language, the balance is debited every 60 s, and the session is stopped automatically at minus 5 (7.2.4). With `keepAudio`, the session's audio would also count against `import.minutes` at its end (7.2.5), which is one more reason to keep it off.

## 7. Batch flow

**Service.** `GET /cm-api/api/services` lists the services. The one whose `scope` contains `"stt"` has `"serviceName": "whisper-large-v3-turbo"`, the endpoint `"/whisper-large-v3-turbo"`, `"model_type": "whisper"`, the accepted languages `"language": "*,fr,en,de,es,it,pt,nl,ru,zh,ja,ko,ar"`, and three Speaker separation services: `auto`, `stt-diarization-pyannote` and `stt-diarization-nemotron`. It offers no punctuation service.

**Upload.** `POST /cm-api/api/organizations/<org>/conversations/create/` as multipart/form-data. The route requires the uploader role (2) and the organization's upload permission. Fields of b1 (automatic language, Speakers separated):

| Field | Value |
| --- | --- |
| `file` | the .m4a file, `audio/mp4` |
| `name` | any name |
| `serviceName` | `whisper-large-v3-turbo` |
| `endpoint` | `whisper-large-v3-turbo` |
| `lang` | `*`, or the forced language |
| `transcriptionConfig` | the JSON below |
| `segmentCharSize` | `2000` |
| `membersRight` | `0` |

```json
{
  "language": "*",
  "punctuationConfig": { "enablePunctuation": false, "serviceName": null },
  "diarizationConfig": { "enableDiarization": true, "numberOfSpeaker": null, "maxNumberOfSpeaker": 100, "serviceName": "auto" },
  "enableNormalization": true,
  "modelType": "whisper",
  "vadConfig": { "enableVAD": true, "methodName": "WebRTC", "minDuration": 30 }
}
```

`membersRight` matters in a shared organization. Without it, the upload handler gives every member of the organization read access to the LinTO conversation (`transcribeReq` in `studio-api/components/WebServer/routecontrollers/organizations/uploader/transcriptor.js`). With `0`, members no longer see it, although the organization's maintainers and administrators (role 5 and up) still do (`studio-api/components/WebServer/controllers/organization/utility.js`).

The answer is `201 {"message":"A conversation is currently being processed","conversationId":"<conversationId>"}`.

**Polling.** `GET /cm-api/api/conversations/<conversationId>/` until `jobs.transcription.state` is `"done"` or `"error"`. While the job runs, `jobs.transcription.steps` reports each step's status and progress (as in the quickstart's example; the spike's 9-second files were done at the first poll, with `"steps": {}`). This poll costs no API call, whereas the quickstart's list of processing conversations (`GET /cm-api/api/organizations/<org>/conversations?…`) costs one per request.

**Result** (b1, abridged):

```json
{
  "_id": "<conversationId>",
  "locale": "*",
  "jobs": { "transcription": { "job_id": "…", "state": "done", "endpoint": "whisper-large-v3-turbo", "result_id": "…", "steps": {} } },
  "metadata": { "audio": { "filename": "speech-device.m4a", "duration": 9.036, "mimetype": "audio/mpeg", "filepath": "audios/<uuid>.mp3" }, "file": "…", "normalize": "…", "transcription": "…" },
  "speakers": [{ "speaker_id": "<uuid>", "speaker_name": "spk1", "stime": 0, "etime": 8.46, "defined": false }],
  "text": [
    {
      "turn_id": "<uuid>",
      "speaker_id": "<uuid>",
      "language": "en",
      "segment": "The Declaration of Independence, a public domain recording for LibriVox.org, …",
      "raw_segment": "the declaration of independence, a public domain recording for librivox.org, …",
      "words": [{ "wid": "<uuid>", "word": "The", "stime": 0, "etime": 0.58, "confidence": 0.5 }, "…"]
    }
  ]
}
```

The other top-level keys are `created`, `description`, `last_update`, `name`, `organization`, `owner`, `securityLevel`, `sharedWithUsers`, `tags` and `type`.

Each turn of `text` becomes a Segment:

- Speaker: the `speaker_name` of the `speakers` entry with the turn's `speaker_id`. The single voice of the test was `"spk1"` with Speaker separation and `"speaker"` without it.
- Start and end: the first word's `stime` and the last word's `etime`, because turns carry no times of their own.
- Text: `segment`, which is cased and punctuated even with the punctuation service off. `raw_segment` is the same text in lowercase.

**Detected language.** LinTO reports it per turn (`text[].language`, `"en"`), while `locale` stays `"*"` when the language is automatic. The Conversation's language, which the Summary needs, has to be derived from the turns, for example as the language of most words.

## 8. Forced languages

- Batch transcription: the service's `language` field accepts `fr`, `en`, `de`, `es`, `it`, `pt`, `nl`, `ru`, `zh`, `ja`, `ko` and `ar`, and `*` for automatic.
- Live mode: the "LinTO Live" profile (`"type": "voxstral"`, no Speaker separation) lists `fr-FR`, `en-US`, `es-ES`, `de-DE`, `nl-NL`, `pt-BR`, `ar-SA`, `it-IT` and `ru-RU`. Forcing one in Live mode was not tested.
- Forcing `fr` on the English reading (b2) gave `"locale": "fr"` and `"language": "fr"` on the turn, but the text stayed the same English, word for word, and the first word's confidence fell from 0.5 to 0.05. A wrong forced language mislabels the Transcript; it does not translate it.

## 9. Validating a token and reading its expiry

```text
GET /cm-api/api/users/self/
Authorization: Bearer <token>

200 {"_id":"<userId>","type":"machine","tokenCreatedAt":"…","tokenExpiresAt":"2027-11-24T03:16:01.090Z",…}
```

The answer's keys are `_id`, `created`, `firstname`, `fromSso`, `last_update`, `lastname`, `metadata`, `pendingEmail`, `private`, `role`, `tokenCreatedAt`, `tokenExpiresAt` and `type`. The call is not metered. The answers for a token that does not work are listed in question 11.

The token is an HS256 JWT whose own `exp` claim lies in the year 3026, so the app must not decode it for the expiry. The server keeps a record per token, holding the salt of its signing key, and a MongoDB TTL index on `expiresAt` removes the record when the token expires (`studio-api/components/MongoMigration/controllers/schema/tokens.js`).

## 10. Live mode flow

1. **Profile.** `GET /cm-api/api/organizations/<org>/transcriber_profiles` lists the transcriber profiles; the app needs one with `"quickMeeting": true`. The spike's organization had one, id 26, "LinTO Live". Each call costs one API call, so the app should keep the id.
2. **Leftover session.** `GET /cm-api/api/users/self/quickMeeting/` answers `{"sessions":[…],"totalItems":n}`. A user runs at most one quick meeting at a time: creating another fails with `409 {"message":"A quick meeting is already running"}`. The spike's first attempt hit this, because of a session left running four days earlier.
3. **Create.**

   ```text
   POST /cm-api/api/organizations/<org>/quickMeeting/
   {"channels":[{"name":"Main","diarization":false,"keepAudio":false,"compressAudio":true,"enableLiveTranscripts":true,
                 "transcriberProfileId":26,"translations":[],"meta":{"transcriptionService":null}}],
    "meta":{"securityLevel":0}}

   200 {"id":"<sessionId>","status":"ready","name":"@<userId>","visibility":"user","organizationId":"<org>",
        "channels":[{"id":1400,"index":0,"languages":["fr-FR","en-US",…],"streamStatus":"inactive",
                     "streamEndpoints":{"ws":"…","srt":"…","rtmp":"…"},…}],…}
   ```

   The session's other keys are `startTime`, `endTime`, `scheduleOn`, `endOn`, `erroredOn`, `pausedAt`, `owner`, `autoStart`, `autoEnd`, `meta`, `createdAt` and `updatedAt`. Its `srt` and `rtmp` endpoints are unusable (they start with `null`). The `ws` endpoint is a URL under `wss://studio.linto.ai/transcriber-ws/` that takes no token: whoever holds it can stream audio into the session, so the app must never log it.
4. **Results.** Connect to Socket.IO and join `<sessionId>/<channelId>` as in question 2, before sending audio.
5. **Audio.** Open the `ws` endpoint and send the text message `{"type":"init","sampleRate":16000,"encoding":"pcm"}`. The answer is `{"type":"ack","message":"Init done","perStream":false,"mixedRecording":false}`. Then send binary messages of 16 kHz mono 16-bit little-endian PCM; the spike sent 8,192 bytes (256 ms) at a time, at real-time pace. The session then turned `"active"` in an `orga_<org>_session_update` event.
6. **Partial and final results** arrive as `partial` and `final` Socket.IO events:

   ```text
   partial {"astart":"2026-11-28T22:01:57.646Z","text":" The Declaration","start":0,"end":0.793,"lang":"en-US","locutor":null,"segmentId":1}
   final   {"astart":"2026-11-28T22:01:57.646Z","text":"The Declaration of Independence, a public domain recording, for LibriVox.org, …","start":0,"end":9.015,"lang":"en-US","locutor":null,"segmentId":1}
   ```

   Each `partial` holds the segment's whole text so far, with a leading space, so it replaces the previous one. The `final` closes the segment, and the next segment's `segmentId` is one higher. `start` and `end` are seconds on the stream's timeline, `astart` is when the stream started, and `locutor` stays null because the profile has no Speaker separation. Partials trailed the speech by about 1 to 1.5 s, and each final came about 1.5 s after its speech ended.

   Live times are approximate. Segments are contiguous: the second one started at 9.015, where the first ended, although its speech only began at 10.96 after 2 s of silence; its `end`, 18.418, came 1.5 s before the speech really ended (19.92). The Batch transcription's Transcript replaces the live text at close anyway (#1).
7. **Stop and discard.**

   ```text
   DELETE /cm-api/api/organizations/<org>/quickMeeting/<sessionId>?trash=true&force=true
   200 {"success":true}
   ```

   This one call stops and discards the session: afterwards no session was running and no LinTO conversation had been created. Without `trash=true`, the server stops the session and saves it as a LinTO conversation (`storeQuickMeetingFromStop` in `studio-api/components/WebServer/controllers/session/conversation.js`). LinTO's mobile web page also sends `force=true` when it stops a session (`studio-frontend/src/mobile/services/live/liveSession.js`).
8. **Who can start Live mode.** LinTO's web app allows it when the organization has the microphone permission (bit 4) and the user's role is at least quick meeting (3), and says the server's quick meeting route applies the same rule (`studio-frontend/src/mobile/tools/canStartLive.js`). Premium's entitlements include `"live.sessions": false`, but in LinTO's web app that entitlement gates the separate Sessions mode (SRT and RTMP streams, sold on quote to Business organizations per terms 7.2.6), not the microphone. Quick meetings were not tested on a Premium organization.
9. **Running out of Live minutes.** Terms 7.2.4 refuse a start below 10 language-minutes per language and stop a running session at minus 5; the organization's usage reports the same values (`"admissionMinutes": 10`, `"overdraftMinutes": 5`). How a refused start or an automatic stop reaches the app was not observed.

## 11. Telling the errors apart

**Token errors (observed)** on `GET /cm-api/api/users/self/`:

| Token | Answer |
| --- | --- |
| none | `401 {"message":"No authorization token was found","code":"credentials_required"}` |
| not a JWT | `401 {"message":"Malformed token"}` |
| wrong signature | `401 {"message":"invalid signature","code":"invalid_token"}` |
| well formed, but its record is gone | `401 {"message":"Invalid credentials"}` |

The last case was produced with a token whose `tokenId` points to no record. An expired token gets the same answer once the TTL index has removed its record. So does a revoked one, and so does the old token after the key is regenerated in LinTO Studio: both delete the user's token records (`deleteApiKey` and `refreshApiKey` in `studio-api/components/WebServer/controllers/apikey/token.js`). The app tells expiry apart with the `tokenExpiresAt` it stored. Socket.IO's answers are in question 2.

**Quota errors (not observed).** The spike's organization has no limits, and the open-source server has no quota code besides `FILE_TOO_LARGE`. LinTO's deployed web app reads them from the answer's body: its request helper checks `code` for `"SAAS_QUOTA_EXCEEDED"` or `"SAAS_FEATURE_LOCKED"`, reads `capability`, and shows `message`; it opens its upgrade dialog for every capability except `"import.minutes"` and `"live.minutes"`. It reads the HTTP status only to recognize the seat limit (402 with `"capability": "seats"`). The capability names match the usage API's (`import.minutes`, `live.minutes`, `api.calls`, `ai.credits`, `collaboration`…), plus `seats`. So, as far as the web app shows:

- an exhausted batch quota should be `"SAAS_QUOTA_EXCEEDED"` with `"capability": "import.minutes"`, and a file longer than the remaining quota is refused whole (terms 6.4);
- exhausted Live minutes should carry `"capability": "live.minutes"`; the code is not known, and the web app's activity log calls the event "Live balance exhausted";
- the API call threshold should carry `"capability": "api.calls"`.

The HTTP statuses of these errors are not known. The app should rely on `code` and `capability`, and treat any other error as a failure to retry.

## Metering

Deltas of the organization's `api.calls` counter (`GET /cm-api/cloud/usage/<org>`) for one request at a time, late in the evening, with control readings that stayed at zero:

| Request | `api.calls` |
| --- | --- |
| `GET /api/users/self/` | 0 |
| `GET /api/organizations/` | 0 |
| `GET /api/services` | 0 |
| `GET /cloud/usage/<org>` | 0 |
| `POST /api/organizations/<org>/conversations/create/` | 1, and the file's duration on `import.minutes` |
| `GET /api/conversations/<conversationId>/` | 0 |
| `DELETE /api/conversations/<conversationId>/` | 0 |
| `GET /api/organizations/<org>/conversations?…` | 1 |
| `GET /api/organizations/<org>/transcriber_profiles` | 1 |
| `GET /api/users/self/quickMeeting/` | 0 |
| `POST /api/organizations/<org>/quickMeeting/` | 1 |
| `DELETE /api/organizations/<org>/quickMeeting/<sessionId>?…` | 1 |

Every request under `/api/organizations/<org>/` was counted, and none of the others. A Batch transcription costs one API call; a Live mode session costs two, three if the profiles are listed again. Live minutes could not be measured, since the organization's Live mode is unmetered.

## The LinTO calls the transcription tickets need

All calls go to `https://studio.linto.ai/cm-api` with the header `Authorization: Bearer <token>`. Bodies are JSON, except the upload's.

**Check the token** (#13, #14, #32). `GET /api/users/self/` answers 200 with the token's user when the token works, and 401 when it does not (question 11). The app reads `tokenExpiresAt` from it, to show the expiry and warn before it. The call is not metered, so the app can make it when the token is entered and before retrying jobs that failed with a 401.

**Find the organization** (#13, #19). `GET /api/organizations/` lists the organizations of the token's user, each with its `_id`, its `permissions` bitmask and its `users` (`userId`, `role`, `visibility`). The app keeps the `_id` for the calls below. It can check Live mode's requirements from the bitmask (microphone is 4) and from its own entry's role (3 or more). In a shared organization the list names every member, so the app reads only its own entry and never logs the rest. Not metered. The spike's token saw a single organization; what to do with several is left to the tickets.

**Read the transcription service** (#13, #17). `GET /api/services` returns the services. The one whose `scope` contains `"stt"` gives the `serviceName` and endpoint the upload needs, the languages it accepts and its Speaker separation services (question 7). Not metered.

**Submit a Conversation's audio** (#13, #17). `POST /api/organizations/<org>/conversations/create/` takes the .m4a file and the fields of question 7, with `lang` and the configuration's `language` set to `*` or to the forced language, and `membersRight` set to `0`. It answers 201 with the `conversationId`. It costs one API call, and the file's duration counts against `import.minutes` at once. A file above 500 MiB gets 413 `FILE_TOO_LARGE`, and a file longer than the remaining quota is refused whole (question 11). Retranscribe makes the same call with the chosen language.

**Wait for the Transcript** (#13). `GET /api/conversations/<conversationId>/`, repeated until `jobs.transcription.state` is `"done"` or `"error"`. The done result's `text` and `speakers` become the Transcript's Segments, and its turns' `language` gives the Conversation's language (question 7). Not metered.

**Delete the LinTO conversation** (#18). `DELETE /api/conversations/<conversationId>/` answers 200 and also deletes the stored audio. A repeated deletion answers 401 "User doesn't have access to the conversation", which counts as done once the token is known to work (question 3). Not metered.

**Read LinTO's usage** (#14, if the owner wants it). `GET /cloud/usage/<org>`, outside `/api`, returns the plan and, for each capability, the quota used, its limit, what remains, and the period's start and reset dates, plus the Live mode balance. Not metered.

**Run Live mode** (#19, #21). Once, `GET /api/organizations/<org>/transcriber_profiles` finds a profile with `quickMeeting: true`; the app keeps its id, since each listing costs an API call. Before starting, `GET /api/users/self/quickMeeting/` finds any session left running, which the app discards. `POST /api/organizations/<org>/quickMeeting/` then creates the session with one channel (question 10) for one API call. A Socket.IO connection to `wss://studio.linto.ai/cm-api/socket.io/`, authenticated by the token in its auth payload, joins the room `<sessionId>/<channelId>` and receives the `partial` and `final` events. The channel's audio WebSocket receives the init message, then 16 kHz mono 16-bit PCM. At close, `DELETE /api/organizations/<org>/quickMeeting/<sessionId>?trash=true&force=true` stops and discards the session for one more API call.

## What changes for #1 and the tickets

1. **No WAV, no split** (#13). #1 planned "WAV, split beyond about 4 hours to stay under LinTO's 500 MB cap" if LinTO refused Opus in MP4. LinTO accepts it, and the cap holds 31 to 35 hours.
2. **Polling** (#13). Poll the LinTO conversation itself: the organization's conversation list, which the quickstart uses, costs an API call per request, and the Free plan allows 100 a month.
3. **Segments** (#13). #1 stores "the Transcript as Segments (Speaker, start, end, text)". LinTO's turns have no start or end, so they come from the first and last word.
4. **The Conversation's language** (#13, #15). The Summary is written "in the Conversation's language", but LinTO detects the language per turn and leaves `locale` at `*`. The app derives the Conversation's language from the turns.
5. **Members' access** (#13, #18). In a shared organization, an upload without `membersRight` lets every member read the LinTO conversation. The app sends `0`, which still leaves it visible to the organization's maintainers and administrators.
6. **Token expiry and failures** (#14, #32). The expiry comes from `tokenExpiresAt`, not from the JWT. Expired, revoked and regenerated tokens all give the same 401 "Invalid credentials", and the stored expiry tells expiry apart.
7. **The quota month** (#14). #1 and #14 count "the hours it sends to LinTO each month", with a reset "each calendar month", but LinTO's quotas reset on the subscription's anniversary date (UTC), and LinTO publishes its own counters. One option, for the owner to decide: show LinTO's counters and period instead of, or next to, the app's own count.
8. **Quota errors** (#14). Tell an exhausted batch quota from exhausted Live minutes by `code` and `capability` (question 11). A file longer than the remaining quota is refused whole, not cut.
9. **Forced languages** (#17). Batch transcription accepts 12 languages and Live mode 9 locales. A wrong forced language mislabels the Transcript rather than translating it.
10. **Retention** (#18). #1 deletes the LinTO conversation "so that my audio does not stay at LinTO". The deletion removes the audio from LinTO's storage at once, but LinTO's daily backups keep it until they rotate, at a period LinTO does not publish. A repeated deletion answers 401, which counts as done.
11. **One quick meeting per user** (#19, #21). A second one fails with 409, so the app discards any leftover before starting. At a Call boundary with Live mode on (#21), it has to discard the old session before creating the next. One option, for the owner to decide: keep a single session across the boundary and give each live result to the Conversation that is current when it arrives, which saves two API calls and a gap per boundary.
12. **Stop and discard** (#19). #1 "stops the session and asks LinTO to discard it": one `DELETE` with `trash=true&force=true` does both.
13. **Live minutes** (#19). LinTO refuses a start below 10 language-minutes and stops a running session at minus 5. How the app learns of that stop was not observed.
14. **Live mode settings** (#19). Keep `keepAudio` off, so the session's audio does not also count against the batch quota. Never log the channel's audio WebSocket URL, which needs no token.

The onboarding's advice (#32), "a role of at least quick meeting and below admin, the organization's microphone permission", matches LinTO's rule for starting Live mode. ADR 0003 quotes Live packs at "€8 to €9 per hour"; the pricing page and terms 7.2.1 also list a 50-hour pack at €350, €7 per hour.

## Still open

- How long LinTO's backups keep deleted data (ask LinTO).
- The bodies and statuses of quota errors on a Free or Premium organization, and how a session stopped for lack of Live minutes reaches the app.
- Quick meetings on a Premium organization.
- Live mode in languages other than English, and with a forced language.
- The deployed upload cap (500 MiB in the code).
