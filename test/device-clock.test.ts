import { describe, expect, it } from 'vitest';

import { silence, speech, SPEECH_END_MS, SPEECH_START_MS } from './fakes/audio';
import type { FakeDevice, FakeDeviceOptions } from './fakes/fake-device';
import {
  around,
  closedConversation,
  createTestEngine,
  RECORD_TIME_TOLERANCE_MS,
  scanAndPair,
  type TestEngine,
} from './harness';

/** The shortest silence the user can choose: Conversations close sooner, so the tests play less audio. */
const SILENCE_DURATION_MS = 30_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** A record holds some 100 ms of audio: 20 ms frames of about 80 bytes, each after its length, in 439 bytes. */
const RECORD_AUDIO_MS = 100;
/** How long the Retrieval waits before it asks again a Device that is not ready. */
const NOT_READY_RETRY_MS = 5_000;

/** An engine paired with a Device, which closes each Conversation after the shortest silence. */
async function pairedEngine(options?: FakeDeviceOptions) {
  const test = await createTestEngine();
  const device = test.bluetooth.addDevice(options);
  await scanAndPair(test.engine, device);
  await test.engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
  return { ...test, device };
}

type PairedEngine = TestEngine & { device: FakeDevice };

/** The Device, apart from the phone, hears the speech fixture, then nothing for a minute. Returns when it began. */
async function hearSpeech({ device, timers, play }: PairedEngine) {
  const heardAt = timers.now();
  await play(device, [...speech, ...silence(5_000)]);
  timers.advance(MINUTE_MS);
  return heardAt;
}

/** The wearer walks away from the phone, and comes back after `awayMs`. */
async function walkAway({ device, timers, catchUp }: PairedEngine, awayMs: number) {
  device.goOutOfRange();
  await catchUp();
  timers.advance(awayMs);
}

async function comeBack({ device, catchUp }: PairedEngine) {
  device.comeBackInRange();
  await catchUp();
}

/** The Conversation of the speech fixture, closed, when the Device began to hear the fixture at `heardAt`. */
function closedSpeechConversation(heardAt: number) {
  return closedConversation(heardAt + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS, RECORD_TIME_TOLERANCE_MS);
}

/** The same, dated by an estimate: the Device's whole seconds, counted from the last record it wrote. */
function estimatedSpeechConversation(heardAt: number) {
  return {
    ...closedSpeechConversation(heardAt),
    startedAt: around(heardAt + SPEECH_START_MS, 2 * RECORD_TIME_TOLERANCE_MS),
    approximateDate: true,
  };
}

describe('Device clock', () => {
  it("sets the Device's clock to the phone's time at every connection", async () => {
    const test = await pairedEngine();
    const pairedAt = test.timers.now();

    await walkAway(test, HOUR_MS);
    await comeBack(test);

    expect(test.device.clockTimesWritten).toEqual([Math.floor(pairedAt / 1000), Math.floor(test.timers.now() / 1000)]);
  });

  it("sets the Device's clock even when the phone cannot retrieve its Offline recordings", async () => {
    const test = await pairedEngine({ storageService: false });

    expect(test.device.clockTimesWritten).toEqual([Math.floor(test.timers.now() / 1000)]);
  });

  it('dates the Offline recordings of a Device whose clock was not set by the time the phone set', async () => {
    const test = await pairedEngine({ clockSet: false });
    await walkAway(test, HOUR_MS);
    const heardAt = await hearSpeech(test);

    await comeBack(test);

    expect(test.engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
  });

  it('dates the Offline recordings of a Device that restarted while apart, though its clock went back', async () => {
    const test = await pairedEngine();
    await walkAway(test, HOUR_MS);
    // The wearer switches the Device off and on: it sets its clock to the time the phone last wrote, an hour behind.
    test.device.switchOff();
    test.device.switchOn();
    // An hour later, its times pass the time it restarted, which the phone learns: they were written since.
    test.timers.advance(HOUR_MS + 2 * MINUTE_MS);
    const heardAt = await hearSpeech(test);

    await comeBack(test);

    expect(test.engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
  });

  it('says the times are approximate when the Device restarted while apart and recorded only since', async () => {
    const test = await pairedEngine();
    await walkAway(test, HOUR_MS);
    test.device.switchOff();
    test.device.switchOn();
    // Its times, an hour behind, could be those of audio before the restart: the phone corrects them all the same.
    const heardAt = await hearSpeech(test);

    await comeBack(test);

    expect(test.engine.getState().conversations).toEqual([
      { ...closedSpeechConversation(heardAt), approximateDate: true },
    ]);
  });

  it('dates the Offline recordings from before and after a restart of the Device while apart', async () => {
    const test = await pairedEngine();
    await walkAway(test, 10 * MINUTE_MS);
    const heardBefore = await hearSpeech(test);
    test.device.switchOff();
    test.device.switchOn();
    const heardAfter = await hearSpeech(test);

    await comeBack(test);

    expect(test.engine.getState().conversations).toEqual([
      // Found in the audio that goes on from the speech before, the speech ends some 130 ms later, restart or not.
      { ...closedSpeechConversation(heardAfter), durationMs: around(SPEECH_END_MS - SPEECH_START_MS, 200) },
      closedSpeechConversation(heardBefore),
    ]);
  });

  it('says the times before a restart are approximate when the phone never set the clock before', async () => {
    const test = await createTestEngine();
    const device = test.bluetooth.addDevice();
    await test.engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    // Before the app first connects, the Device records by the clock another app set, and restarts: should it have
    // restarted before too, the times before this restart would be behind as well.
    test.timers.advance(10 * MINUTE_MS);
    const heardBefore = await hearSpeech({ ...test, device });
    device.switchOff();
    device.switchOn();
    const heardAfter = await hearSpeech({ ...test, device });

    await scanAndPair(test.engine, device);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([
      // Found in the audio that goes on from the speech before, the speech ends some 130 ms later.
      { ...closedSpeechConversation(heardAfter), durationMs: around(SPEECH_END_MS - SPEECH_START_MS, 200) },
      { ...closedSpeechConversation(heardBefore), approximateDate: true },
    ]);
  });

  it('finds where the Device restarted while apart by its times going back, even by less than a minute', async () => {
    const test = await pairedEngine();
    await walkAway(test, 40_000);
    const heardBefore = await hearSpeech(test);
    test.device.switchOff();
    test.device.switchOn();
    const heardAfter = await hearSpeech(test);

    await comeBack(test);

    expect(test.engine.getState().conversations).toEqual([
      // Found in the audio that goes on from the speech before, the speech ends some 130 ms later, restart or not.
      { ...closedSpeechConversation(heardAfter), durationMs: around(SPEECH_END_MS - SPEECH_START_MS, 200) },
      closedSpeechConversation(heardBefore),
    ]);
  });

  it('says the times are approximate when nothing shows where the Device restarted while apart', async () => {
    const test = await pairedEngine();
    await walkAway(test, MINUTE_MS);
    const heardBefore = await hearSpeech(test);
    // Should the Device record nothing as it starts again, its times after the restart, behind, go on past those
    // before: the phone cannot tell whether it heard the speech before the restart or after.
    test.device.switchOff();
    test.device.switchOn();
    test.timers.advance(20 * MINUTE_MS);
    const heardAfter = await hearSpeech(test);

    await comeBack(test);

    expect(test.engine.getState().conversations).toEqual([
      // Found in the audio that goes on from the speech before, the speech ends some 130 ms later.
      { ...closedSpeechConversation(heardAfter), durationMs: around(SPEECH_END_MS - SPEECH_START_MS, 200) },
      { ...closedSpeechConversation(heardBefore), startedAt: expect.any(Number), approximateDate: true },
    ]);
  });

  it('keeps the times of the Offline recordings in order, though the phone can correct only some of them', async () => {
    const test = await pairedEngine();
    const pairedAt = test.timers.now();
    await walkAway(test, 10 * MINUTE_MS);
    const heardAt = await hearSpeech(test);
    test.device.switchOff();
    test.device.switchOn();
    // Moved forward by how far behind the clock ran, the first half of the speech is within a minute of the phone's
    // return, and the second half past it, which the phone doubts: it estimates those times from its return.
    test.timers.advance(heardAt - pairedAt + (SPEECH_START_MS + SPEECH_END_MS) / 2 - MINUTE_MS);

    await comeBack(test);
    test.timers.advance(SILENCE_DURATION_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([
      { ...closedSpeechConversation(heardAt), startedAt: expect.any(Number), approximateDate: true },
    ]);
  });

  it('dates the record a restarted Device was filling as the phone came back, which it wrote with the time set', async () => {
    const test = await pairedEngine();
    await walkAway(test, HOUR_MS);
    test.device.switchOff();
    test.device.switchOn();
    test.timers.advance(HOUR_MS + 2 * MINUTE_MS);
    const heardAt = test.timers.now();
    await test.play(test.device, speech);
    // The phone comes back as the speech ends, and sets the clock before the Device writes its last record, a second
    // after the last frame: the Device answers what it keeps only once it is ready.
    test.device.answerNotReady();
    await comeBack(test);
    test.timers.advance(NOT_READY_RETRY_MS);
    test.device.becomeReady();
    await test.catchUp();

    test.timers.advance(SILENCE_DURATION_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
  });

  it('estimates the dates of a Device whose clock the phone cannot set, and says they are approximate', async () => {
    const test = await pairedEngine({ clockSet: false, timeService: false });
    await walkAway(test, MINUTE_MS);
    const heardAt = test.timers.now();
    await test.play(test.device, speech);
    // The phone comes back as the Device writes its last record, a second after the last frame.
    test.timers.advance(1_000);

    await comeBack(test);
    test.timers.advance(SILENCE_DURATION_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([estimatedSpeechConversation(heardAt)]);
    const again = await test.restart();
    expect(again.engine.getState().conversations).toEqual([estimatedSpeechConversation(heardAt)]);
  });

  it('estimates the dates of a Device whose clock is wrong and cannot be read, and says they are approximate', async () => {
    const test = await pairedEngine({ clockAheadMs: DAY_MS, timeService: false });
    await walkAway(test, MINUTE_MS);
    const heardAt = test.timers.now();
    await test.play(test.device, speech);
    test.timers.advance(1_000);

    await comeBack(test);
    test.timers.advance(SILENCE_DURATION_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([estimatedSpeechConversation(heardAt)]);
  });
});

describe('Lost audio', () => {
  it('shows how much audio the Device overwrote while its memory was full, and tells the user once', async () => {
    const test = await pairedEngine({ capacity: 20 });
    await walkAway(test, MINUTE_MS);
    await hearSpeech(test);
    const lost = test.device.droppedRecords * RECORD_AUDIO_MS;

    await comeBack(test);

    expect(lost).toBeGreaterThan(0);
    expect(test.engine.getState().lostAudio).toEqual({ durationMs: lost, learntAt: test.timers.now() });
    expect(test.notifications.shown).toEqual([{ kind: 'audioLost', durationMs: lost }]);
  });

  it('tells the user of the loss once the Retrieval that revealed it has ended', async () => {
    const test = await pairedEngine({ capacity: 20 });
    await walkAway(test, MINUTE_MS);
    await hearSpeech(test);
    const lost = test.device.droppedRecords * RECORD_AUDIO_MS;
    test.device.stallTransferAt(test.device.droppedRecords + 5);

    await comeBack(test);
    expect(test.engine.getState().retrieval).toEqual(expect.objectContaining({ status: 'retrieving' }));
    expect(test.engine.getState().lostAudio).toEqual({ durationMs: lost, learntAt: test.timers.now() });
    expect(test.notifications.shown).toEqual([]);

    test.device.resumeTransfer();
    await test.catchUp();
    expect(test.notifications.shown).toEqual([{ kind: 'audioLost', durationMs: lost }]);
  });

  it('tells the user nothing after a later Retrieval that reveals no new loss, even after a restart', async () => {
    const test = await pairedEngine({ capacity: 20 });
    await walkAway(test, MINUTE_MS);
    await hearSpeech(test);
    await comeBack(test);
    const { lostAudio } = test.engine.getState();

    await walkAway(test, MINUTE_MS);
    await comeBack(test);
    const again = await test.restart();
    await again.catchUp();

    expect(again.engine.getState().lostAudio).toEqual(lostAudio);
    expect(again.notifications.shown).toHaveLength(1);
  });

  it('tells the user of a new loss alone, once more', async () => {
    const test = await pairedEngine({ capacity: 20 });
    await walkAway(test, MINUTE_MS);
    await hearSpeech(test);
    await comeBack(test);
    const droppedBefore = test.device.droppedRecords;

    await walkAway(test, MINUTE_MS);
    await hearSpeech(test);
    await comeBack(test);

    const lost = (test.device.droppedRecords - droppedBefore) * RECORD_AUDIO_MS;
    expect(lost).toBeGreaterThan(0);
    expect(test.engine.getState().lostAudio).toEqual({ durationMs: lost, learntAt: test.timers.now() });
    expect(test.notifications.shown).toEqual([
      expect.objectContaining({ kind: 'audioLost' }),
      { kind: 'audioLost', durationMs: lost },
    ]);
  });

  it('counts the loss of a Device whose firmware frees records as it sends them', async () => {
    const test = await pairedEngine({ capacity: 20, custody: false });
    await walkAway(test, MINUTE_MS);
    await hearSpeech(test);
    const lost = test.device.droppedRecords * RECORD_AUDIO_MS;

    await comeBack(test);
    await walkAway(test, MINUTE_MS);
    await comeBack(test);

    expect(test.engine.getState().lostAudio).toEqual({ durationMs: lost, learntAt: expect.any(Number) });
    expect(test.notifications.shown).toEqual([{ kind: 'audioLost', durationMs: lost }]);
  });
});
