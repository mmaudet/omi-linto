# omi-linto

A mobile app that captures conversations from an Omi wearable, transcribes them with LinTO and summarizes them with an LLM the user configures. "omi-linto" is a working name.

## Language

### Device and capture

**Device**:
The Omi wearable that records audio and sends it to the phone over Bluetooth.
_Avoid_: Omi, pendant, necklace, wearable

**Capture**:
The continuous reception of the Device's audio by the phone while they are connected.
_Avoid_: recording, streaming, listening

**Offline recording**:
Audio the Device keeps in its own memory while it is not connected to the phone.
_Avoid_: SD card, storage, offline audio, WAL

**Retrieval**:
The transfer of Offline recordings from the Device to the phone.
_Avoid_: sync, download, import

**Pause**:
A state in which the phone keeps nothing of what the Device hears, and the Device turns its microphone down, without silencing it.
_Avoid_: mute, stop

**Audio timeline**:
The single chronological sequence of audio, from Capture and Retrieval alike, that Conversations are cut from.
_Avoid_: stream, buffer

**Association**:
Android's record that the paired Device belongs with the app, made once the user allows it in Android's dialog, from Android 16: Android then reports the Device's Presence to the app, and starts the app when the Device comes back in range.
_Avoid_: pairing, bond, companion device

**Presence**:
Whether the associated Device is within reach of the phone, as Android reports it to the app: in range or out of range, and connected or not.
_Avoid_: proximity, nearby

### Conversations

**Conversation**:
A span of speech that ends after a period of silence, when the user closes it, or when a phone call starts or ends. It is the unit that gets transcribed and summarized.
_Avoid_: session, memory, recording

**Live mode**:
A Conversation transcribed in real time while it happens, switched on by the user.
_Avoid_: live session, streaming transcription, real-time mode

**Batch transcription**:
The transcription of a closed Conversation's full audio, with Speakers separated.
_Avoid_: offline transcription, file transcription, post-processing

**Transcript**:
The text of a Conversation, as a sequence of Segments.
_Avoid_: transcription (which names the process, not its result)

**Segment**:
A continuous stretch of a Transcript spoken by one Speaker, with a start and an end time.
_Avoid_: utterance, turn, line

**Speaker**:
A label that tells voices apart within one Conversation ("Speaker 1"). It is not a person and is never shared across Conversations.
_Avoid_: person, participant, voice

**Summary**:
The LLM-written digest of a Conversation: a title, an overview, key points and Action items.
_Avoid_: recap, minutes, notes

**Action item**:
Something someone committed to do during a Conversation, as listed in its Summary.
_Avoid_: task, todo

**Call**:
A Conversation that covers a phone call taken on the phone, from the call's start to its end. It holds only what the Device heard.
_Avoid_: call recording, phone conversation

### External services

**LLM endpoint**:
The OpenAI-compatible API the user configures, identified by a base URL, a bearer token and a model.
_Avoid_: provider, LLM server, AI backend

**LinTO token**:
The LinTO Studio organization token the user provides to authorize transcription.
_Avoid_: API key, LinTO key

**LinTO conversation**:
The record, audio and transcript, that a transcription leaves in the user's LinTO Studio organization. It is distinct from a Conversation.
_Avoid_: remote conversation, LinTO media

**Twake account**:
The user's account on Twake Workplace or on their organization's server, whose Drive holds the Drive backup.
_Avoid_: Twake login, Cozy account

**Drive backup**:
The copy of the phone's Conversations, texts and audio, kept in the user's Twake Drive. It mirrors the phone: what the phone deletes, the Drive backup deletes too.
_Avoid_: sync, export, upload

**Restore**:
The import of a Drive backup into a phone that holds no Conversations of its own. That phone then takes the Drive backup over: only one phone writes to a Drive backup at a time.
_Avoid_: sync, recovery, import

**Export**:
A one-off archive of the texts of every Conversation, which the user sends to the app of their choice.
_Avoid_: backup, dump
