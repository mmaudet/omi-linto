import { describe, expect, it } from 'vitest';

import { audioOf } from './audio-file';
import {
  durationOf,
  excerpt,
  FRAME_MS,
  indexOfRun,
  silence,
  speech,
  SPEECH_END_MS,
  SPEECH_START_MS,
  type OpusFrames,
} from './fakes/audio';
import type { FakeDeviceOptions } from './fakes/fake-device';
import { around, closedConversation, createTestEngine, RECORD_TIME_TOLERANCE_MS, scanAndPair } from './harness';
import type { Conversation } from '../src/engine';

/** The shortest silence the user can choose: Conversations close sooner, so the tests play less audio. */
const SILENCE_DURATION_MS = 30_000;

/** The Device writes the record it was filling a second after its last frame: the phone comes back after that. */
const RECORD_WRITTEN_MS = 2_000;

/** How long the phone waits before it asks again a Device that is not ready, and how long it goes on asking. */
const NOT_READY_RETRY_MS = 5_000;
const NOT_READY_FOR_MS = 60_000;

/** How long the phone waits for each answer of the Device, and how long after a failure it tries again. */
const REPLY_TIMEOUT_MS = 10_000;
const RETRY_MS = 5_000;

/** The speech fixture in three parts, which the Device hears one after the other. */
const FIRST_PART_END_MS = 3_000;
const SECOND_PART_END_MS = 6_000;
const firstPart = excerpt(speech, 0, FIRST_PART_END_MS);
const secondPart = excerpt(speech, FIRST_PART_END_MS, SECOND_PART_END_MS);
const thirdPart = excerpt(speech, SECOND_PART_END_MS, durationOf(speech));

/**
 * What the Conversation's audio holds of the first and third parts, from after its speech starts to before it ends.
 * The last frame sent before a disconnection never completes: the phone keeps the frames before it.
 */
const firstPartKept = excerpt(speech, 1_000, FIRST_PART_END_MS - FRAME_MS);
const thirdPartKept = excerpt(speech, SECOND_PART_END_MS, SPEECH_END_MS - 400);

/** An engine paired with a Device, which closes each Conversation after the shortest silence. */
async function pairedEngine(options?: FakeDeviceOptions) {
  const test = await createTestEngine();
  const device = test.bluetooth.addDevice(options);
  await scanAndPair(test.engine, device);
  await test.engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
  return { ...test, device };
}

/** Where each run of frames starts in the audio of the Conversation, in the order given. */
function placesOf(conversation: Conversation | undefined, ...runs: OpusFrames[]): number[] {
  const { packets } = audioOf(conversation);
  return runs.map((run) => indexOfRun(packets, run));
}

/** Whether the places are all found, in increasing order. */
function inOrder(places: number[]): boolean {
  return places.every((place, index) => place >= 0 && (index === 0 || place > (places[index - 1] ?? -1)));
}

/** A closed Conversation, not a Call, whose times come within a record's precision. */
function closedAround(startedAt: number, durationMs: number) {
  return {
    ...closedConversation(startedAt, durationMs, RECORD_TIME_TOLERANCE_MS),
    durationMs: around(durationMs, RECORD_TIME_TOLERANCE_MS),
  };
}

/** The Conversation of the three parts heard from `heardAt`, the third after the phone came back. */
function wholeSpeech(heardAt: number) {
  return closedAround(heardAt + SPEECH_START_MS, SPEECH_END_MS + RECORD_WRITTEN_MS - SPEECH_START_MS);
}

describe('One Audio timeline', () => {
  it('keeps one Conversation across a disconnection in the middle of it, with what the Device kept in order', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const heardAt = timers.now();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, secondPart);
    timers.advance(RECORD_WRITTEN_MS);

    device.comeBackInRange();
    await catchUp();
    await play(device, [...thirdPart, ...silence(SILENCE_DURATION_MS + 5_000)]);

    const { conversations } = engine.getState();
    expect(conversations).toEqual([wholeSpeech(heardAt)]);
    expect(placesOf(conversations[0], firstPartKept, secondPart, thirdPartKept)).toSatisfy(inOrder);
  });

  it('keeps the phone awake while it catches up with what the Device kept, until it has', async () => {
    const { device, timers, keepAwake, play, catchUp } = await pairedEngine();
    device.goOutOfRange();
    await catchUp();
    await play(device, [...speech, ...silence(SILENCE_DURATION_MS + 5_000)]);
    timers.advance(RECORD_WRITTEN_MS);

    device.comeBackInRange();
    await catchUp();

    // Asleep, the phone would catch up only as the Device's notifications wake it, as the Device sends more audio.
    expect(keepAwake.spans).toContainEqual(expect.arrayContaining(['conversation.started', 'timeline.caughtUp']));
    expect(keepAwake.awake).toBe(false);
  });

  it('lets the phone sleep while the Device is away, with nothing to catch up with yet', async () => {
    const { device, timers, keepAwake, play, catchUp } = await pairedEngine();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();

    await play(device, secondPart);
    timers.advance(60_000);
    await catchUp();

    expect(keepAwake.awake).toBe(false);
  });

  it('holds what Capture receives after a reconnection until the Retrieval of the gap completes, then puts it after', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const heardAt = timers.now();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, secondPart);
    timers.advance(RECORD_WRITTEN_MS);
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();
    await play(device, [...thirdPart, ...silence(3_000)]);
    const whileRetrieving = engine.getState().conversations;

    device.resumeTransfer();
    await catchUp();
    timers.advance(SILENCE_DURATION_MS);
    await catchUp();

    expect(whileRetrieving).toEqual([expect.objectContaining({ state: 'inProgress' })]);
    const { conversations } = engine.getState();
    expect(conversations).toEqual([wholeSpeech(heardAt)]);
    expect(placesOf(conversations[0], firstPartKept, secondPart, thirdPartKept)).toSatisfy(inOrder);
  });

  it('puts what Capture receives after the record that the Device writes once the phone is back', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const heardAt = timers.now();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, secondPart);
    // The phone is back before the Device writes the record it was filling, a second after its last frame. Dated in
    // whole seconds, that record may seem to end after Capture's first frames.
    device.stallTransferAt(0);
    device.comeBackInRange();
    await catchUp();
    await play(device, [...thirdPart, ...silence(3_000)]);

    device.resumeTransfer();
    await catchUp();
    timers.advance(SILENCE_DURATION_MS);
    await catchUp();

    const { conversations } = engine.getState();
    expect(conversations).toEqual([closedAround(heardAt + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS)]);
    expect(placesOf(conversations[0], firstPartKept, secondPart, thirdPartKept)).toSatisfy(inOrder);
  });

  it('puts what Capture receives while a Device whose clock is not set is not ready after what it kept', async () => {
    // A Device whose clock the phone cannot set: it dates what it keeps by its time since it started.
    const { engine, device, timers, play, catchUp } = await pairedEngine({ clockSet: false, timeService: false });
    const heardAt = timers.now();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, secondPart);
    timers.advance(RECORD_WRITTEN_MS);
    device.answerNotReady();
    device.comeBackInRange();
    await catchUp();
    await play(device, [...thirdPart, ...silence(3_000)]);

    device.becomeReady();
    timers.advance(NOT_READY_RETRY_MS);
    await catchUp();
    timers.advance(SILENCE_DURATION_MS);
    await catchUp();

    const { conversations } = engine.getState();
    expect(conversations).toEqual([{ ...wholeSpeech(heardAt), approximateDate: true }]);
    expect(placesOf(conversations[0], firstPartKept, secondPart, thirdPartKept)).toSatisfy(inOrder);
  });

  it('tries a failed Retrieval again while the Device stays connected, and puts what Capture held after it', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const heardAt = timers.now();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, secondPart);
    timers.advance(RECORD_WRITTEN_MS);
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();
    await play(device, [...thirdPart, ...silence(3_000)]);
    // The Device stops answering in the middle of the transfer, then answers again.
    timers.advance(REPLY_TIMEOUT_MS);
    await catchUp();

    device.resumeTransfer();
    timers.advance(RETRY_MS);
    await catchUp();
    timers.advance(SILENCE_DURATION_MS);
    await catchUp();

    const { conversations } = engine.getState();
    expect(conversations).toEqual([wholeSpeech(heardAt)]);
    expect(placesOf(conversations[0], firstPartKept, secondPart, thirdPartKept)).toSatisfy(inOrder);
  });

  it('holds Capture until a later Retrieval completes when one fails as the wearer walks away again', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const heardAt = timers.now();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, secondPart);
    timers.advance(RECORD_WRITTEN_MS);
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();
    // The Device stops answering in the middle of the transfer: the phone gives up waiting for it before it notices
    // that the wearer walked away again.
    timers.advance(REPLY_TIMEOUT_MS);
    await catchUp();
    device.goOutOfRange();
    await catchUp();

    device.resumeTransfer();
    device.comeBackInRange();
    await catchUp();
    await play(device, [...thirdPart, ...silence(SILENCE_DURATION_MS + 5_000)]);

    const { conversations } = engine.getState();
    expect(conversations).toEqual([
      closedAround(heardAt + SPEECH_START_MS, SPEECH_END_MS + RECORD_WRITTEN_MS + REPLY_TIMEOUT_MS - SPEECH_START_MS),
    ]);
    expect(placesOf(conversations[0], firstPartKept, secondPart, thirdPartKept)).toSatisfy(inOrder);
  });

  it('keeps what Capture held when the app stops, and puts it in order once the Retrieval completes', async () => {
    const test = await pairedEngine();
    const { device, timers, play, catchUp, restart } = test;
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, secondPart);
    timers.advance(RECORD_WRITTEN_MS);
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();
    await play(device, [...thirdPart, ...silence(3_000)]);

    const restarted = await restart();
    await restarted.catchUp();
    device.resumeTransfer();
    await restarted.catchUp();
    restarted.timers.advance(SILENCE_DURATION_MS);
    await restarted.catchUp();

    // The app closed the Conversation in progress when it started again: what came after it is in the next one.
    const [after, before] = restarted.engine.getState().conversations;
    expect(before).toEqual(expect.objectContaining({ state: 'pending' }));
    expect(after).toEqual(expect.objectContaining({ state: 'pending' }));
    expect(placesOf(after, secondPart, thirdPartKept)).toSatisfy(inOrder);
  });

  it('closes the Conversation at its last speech when a silence in the gap lasts longer than the silence duration', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const heardAt = timers.now();
    await play(device, firstPart);
    device.goOutOfRange();
    await catchUp();
    await play(device, [...secondPart, ...thirdPart, ...silence(5_000)]);
    // The Device records nothing in a silence: it puts its microphone to sleep.
    timers.advance(SILENCE_DURATION_MS + 30_000);
    const heardAgainAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(RECORD_WRITTEN_MS);

    device.comeBackInRange();
    await catchUp();
    timers.advance(SILENCE_DURATION_MS);
    await catchUp();

    const speechDuration = SPEECH_END_MS - SPEECH_START_MS;
    expect(engine.getState().conversations).toEqual([
      closedAround(heardAgainAt + SPEECH_START_MS, speechDuration),
      closedAround(heardAt + SPEECH_START_MS, speechDuration),
    ]);
  });

  it('cuts apart, at their times, the Offline recordings that come back after Capture went on without them', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    device.goOutOfRange();
    await catchUp();
    timers.advance(60_000);
    const heardApartAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(60_000);
    // The Device is not ready to send them for longer than the phone asks: Capture goes on without them.
    device.answerNotReady();
    device.comeBackInRange();
    await catchUp();
    for (let waited = 0; waited <= NOT_READY_FOR_MS; waited += NOT_READY_RETRY_MS) {
      timers.advance(NOT_READY_RETRY_MS);
      await catchUp();
    }
    const heardAt = timers.now();
    await play(device, [...speech, ...silence(SILENCE_DURATION_MS + 5_000)]);

    device.becomeReady();
    device.linkLost();
    await catchUp();

    const speechDuration = SPEECH_END_MS - SPEECH_START_MS;
    expect(engine.getState().conversations).toEqual([
      closedConversation(heardAt + SPEECH_START_MS, speechDuration),
      closedAround(heardApartAt + SPEECH_START_MS, speechDuration),
    ]);
  });
});
