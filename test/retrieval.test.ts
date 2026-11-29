import { describe, expect, it } from 'vitest';

import { audioOf } from './audio-file';
import { durationOf, indexOfRun, silence, speech, SPEECH_END_MS, SPEECH_START_MS, type OpusFrames } from './fakes/audio';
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

/** How long the phone waits for each answer of the Device before it gives up. */
const REPLY_TIMEOUT_MS = 10_000;

/** How long after a failure the phone tries again, and for how long it goes on trying without keeping a window. */
const RETRY_MS = 5_000;
const RETRY_FOR_MS = 60_000;

/** The records one READ asks for from a Device whose firmware frees records as it sends them. */
const SELF_FREEING_WINDOW_RECORDS = 270;

/** How long the phone waits before it asks again a Device that is not ready, and how long it goes on asking. */
const NOT_READY_RETRY_MS = 5_000;
const NOT_READY_FOR_MS = 60_000;

/** An engine paired with a Device, which closes each Conversation after the shortest silence. */
async function pairedEngine(options?: FakeDeviceOptions) {
  const test = await createTestEngine();
  const device = test.bluetooth.addDevice(options);
  await scanAndPair(test.engine, device);
  await test.engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
  return { ...test, device };
}

/**
 * The wearer walks away from the phone, and the Device hears some audio a minute later, by default the speech fixture
 * and some silence, then nothing for a minute. Returns when the Device began to hear the audio, and its frames.
 */
async function hearWhileApart(
  { device, timers, play, catchUp }: TestEngine & { device: FakeDevice },
  heard: OpusFrames = [...speech, ...silence(5_000)],
) {
  device.goOutOfRange();
  await catchUp();
  timers.advance(60_000);
  const heardAt = timers.now();
  await play(device, heard);
  timers.advance(60_000);
  return { heardAt, heard };
}

/** The Conversation of the speech fixture, closed, when the Device began to hear the fixture at `heardAt`. */
function closedSpeechConversation(heardAt: number) {
  return closedConversation(heardAt + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS, RECORD_TIME_TOLERANCE_MS);
}

describe('Retrieval', () => {
  it('turns the Offline recordings into Conversations at their original times when the Device comes back', async () => {
    const test = await pairedEngine();
    const { engine, device, catchUp } = test;
    const { heardAt, heard } = await hearWhileApart(test);

    device.comeBackInRange();
    await catchUp();

    const { conversations } = engine.getState();
    expect(conversations).toEqual([closedSpeechConversation(heardAt)]);
    expect(indexOfRun(heard, audioOf(conversations[0]).packets)).not.toBe(-1);
    expect(device.recordsKept).toBe(0);
  });

  it('resumes a Retrieval that a disconnection interrupted where it stopped, with no gap and no duplicate', async () => {
    const test = await pairedEngine();
    const { engine, device, catchUp } = test;
    const { heardAt, heard } = await hearWhileApart(test);
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();

    device.linkLost();
    device.resumeTransfer();
    await catchUp();

    expect(device.reads.map((read) => read.start)).toEqual([0, 0]);
    const { conversations } = engine.getState();
    expect(conversations).toEqual([closedSpeechConversation(heardAt)]);
    expect(indexOfRun(heard, audioOf(conversations[0]).packets)).not.toBe(-1);
  });

  it('resumes after the windows the phone has kept when a disconnection interrupts a long Retrieval', async () => {
    const test = await pairedEngine();
    const { engine, device, catchUp } = test;
    // Four and a half minutes of speech: more records than the phone asks for at a time.
    const long = Array.from({ length: 30 }, () => speech).flat();
    const { heardAt, heard } = await hearWhileApart(test, long);
    device.stallTransferAt(2_900);
    device.comeBackInRange();
    await catchUp();

    device.linkLost();
    device.resumeTransfer();
    await catchUp();

    const [first, second, resumed, ...more] = device.reads;
    expect(first?.start).toBe(0);
    expect(second?.start).toBeGreaterThan(0);
    expect(resumed?.start).toBe(second?.start);
    expect(more).toEqual([]);
    const { conversations } = engine.getState();
    expect(conversations).toEqual([
      {
        ...closedSpeechConversation(heardAt),
        durationMs: around(durationOf(long) - durationOf(speech) + SPEECH_END_MS - SPEECH_START_MS),
      },
    ]);
    expect(indexOfRun(heard, audioOf(conversations[0]).packets)).not.toBe(-1);
    expect(device.recordsKept).toBe(0);
  });

  it('retrieves the record the Device writes after the phone is back, in the same connection', async () => {
    const test = await pairedEngine();
    const { engine, device, timers, play, catchUp } = test;
    device.goOutOfRange();
    await catchUp();
    timers.advance(60_000);
    const heardAt = timers.now();
    await play(device, speech);
    // The phone is back before the Device writes the record it was filling, a second after its last frame.
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();

    timers.advance(2_000);
    device.resumeTransfer();
    await catchUp();
    // The Conversation closes once its silence has lasted.
    timers.advance(SILENCE_DURATION_MS);
    await catchUp();

    expect(device.recordsKept).toBe(0);
    expect(engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
  });

  it('dates the Offline recordings of a Device whose clock is not set by when the phone comes back', async () => {
    const test = await pairedEngine({ clockSet: false });
    const { engine, device, timers, play, catchUp } = test;
    device.goOutOfRange();
    await catchUp();
    timers.advance(60_000);
    const heardAt = timers.now();
    await play(device, speech);
    // The phone comes back as the Device writes its last record, a second after the last frame.
    timers.advance(1_000);

    device.comeBackInRange();
    await catchUp();
    // The Conversation closes once its silence has lasted.
    timers.advance(SILENCE_DURATION_MS);
    await catchUp();

    // The Device counts whole seconds since it started, for each record and for the last one, which the others are
    // dated from.
    expect(engine.getState().conversations).toEqual([
      {
        ...closedSpeechConversation(heardAt),
        startedAt: around(heardAt + SPEECH_START_MS, 2 * RECORD_TIME_TOLERANCE_MS),
      },
    ]);
  });

  it('does not retrieve again records the phone kept when the Device never heard that it kept them', async () => {
    const test = await pairedEngine();
    const { engine, device, catchUp } = test;
    const { heardAt } = await hearWhileApart(test);
    device.loseNextAdvance();
    device.comeBackInRange();
    await catchUp();

    device.linkLost();
    await catchUp();

    expect(device.reads).toHaveLength(1);
    expect(engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
    expect(device.recordsKept).toBe(0);
  });

  it('lets the Device free no record before the phone has kept it, even when the app dies in between', async () => {
    const test = await pairedEngine();
    const { device, database, catchUp, restart } = test;
    const { heardAt } = await hearWhileApart(test);
    const recorded = device.recordsKept;
    database.dieDuringNextWrite();
    device.comeBackInRange();
    await catchUp();
    const keptAfterCrash = device.recordsKept;

    const restarted = await restart();
    await restarted.catchUp();

    expect(keptAfterCrash).toBe(recorded);
    expect(restarted.engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
    expect(device.recordsKept).toBe(0);
  });

  it('retrieves the Offline recordings of a Device whose firmware frees them as it sends them', async () => {
    const test = await pairedEngine({ custody: false });
    const { engine, device, catchUp } = test;
    const { heardAt, heard } = await hearWhileApart(test);

    device.comeBackInRange();
    await catchUp();

    const { conversations } = engine.getState();
    expect(conversations).toEqual([closedSpeechConversation(heardAt)]);
    expect(indexOfRun(heard, audioOf(conversations[0]).packets)).not.toBe(-1);
  });

  it('retrieves the Offline recordings of a Device not ready at first as soon as it is, in the same connection', async () => {
    const test = await pairedEngine();
    const { engine, device, timers, catchUp } = test;
    const { heardAt } = await hearWhileApart(test);
    device.answerNotReady();
    device.comeBackInRange();
    await catchUp();

    device.becomeReady();
    timers.advance(NOT_READY_RETRY_MS);
    await catchUp();

    expect(engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
    expect(device.recordsKept).toBe(0);
  });

  it('shows that the Device is not ready for as long as it says so, and retrieves once it restarts', async () => {
    // As the Device of #41 did, whose firmware frees records as it sends them.
    const test = await pairedEngine({ custody: false });
    const { engine, device, timers, catchUp } = test;
    const { heardAt } = await hearWhileApart(test);
    device.answerNotReady();
    device.comeBackInRange();
    await catchUp();
    // Longer than the phone goes on asking.
    for (let waited = 0; waited <= NOT_READY_FOR_MS; waited += NOT_READY_RETRY_MS) {
      timers.advance(NOT_READY_RETRY_MS);
      await catchUp();
    }
    const waiting = engine.getState().retrieval;

    device.switchOff();
    await catchUp();
    device.switchOn();
    await catchUp();

    expect(waiting).toEqual({ status: 'notReady' });
    expect(engine.getState().retrieval).toEqual({ status: 'caughtUp' });
    expect(engine.getState().conversations).toEqual([closedSpeechConversation(heardAt)]);
  });

  it('stops asking a Device still not ready after a minute, since each wait keeps the phone awake', async () => {
    const test = await pairedEngine();
    const { engine, device, timers, catchUp } = test;
    await hearWhileApart(test);
    device.answerNotReady();
    device.comeBackInRange();
    await catchUp();
    for (let waited = 0; waited <= NOT_READY_FOR_MS; waited += NOT_READY_RETRY_MS) {
      timers.advance(NOT_READY_RETRY_MS);
      await catchUp();
    }

    device.becomeReady();
    timers.advance(NOT_READY_RETRY_MS);
    await catchUp();

    expect(engine.getState().retrieval).toEqual({ status: 'notReady' });
    expect(engine.getState().conversations).toEqual([]);
  });

  it('stops the transfer of a window when the Device stops answering', async () => {
    const test = await pairedEngine();
    const { engine, device, timers, catchUp } = test;
    await hearWhileApart(test);
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();

    timers.advance(REPLY_TIMEOUT_MS);
    await catchUp();

    expect(device.transferring).toBe(false);
    expect(engine.getState().retrieval).toBeNull();
  });

  it('tries a failed Retrieval again for a minute after the last window it kept, while the Device stays connected', async () => {
    const test = await pairedEngine({ custody: false });
    const { engine, device, timers, catchUp } = test;
    await hearWhileApart(test, [...speech, ...speech, ...speech, ...speech]);
    const recorded = device.recordsKept;
    // The first window is kept, but the Device never learns it: the phone fails waiting for its answer.
    device.loseNextAdvance();
    device.comeBackInRange();
    await catchUp();
    timers.advance(REPLY_TIMEOUT_MS);
    await catchUp();
    // The Device is not ready when the phone tries again, until a minute after the failure.
    device.answerNotReady();
    for (let waited = 0; waited < RETRY_FOR_MS; waited += NOT_READY_RETRY_MS) {
      timers.advance(NOT_READY_RETRY_MS);
      await catchUp();
    }
    // The second window is kept, and the phone fails again the same way.
    device.loseNextAdvance();
    device.becomeReady();
    timers.advance(NOT_READY_RETRY_MS);
    await catchUp();
    timers.advance(REPLY_TIMEOUT_MS);
    await catchUp();

    timers.advance(RETRY_MS);
    await catchUp();

    expect(recorded).toBeGreaterThan(SELF_FREEING_WINDOW_RECORDS);
    expect(engine.getState().retrieval).toEqual({ status: 'caughtUp' });
    expect(device.recordsKept).toBe(0);
  });

  it('stops trying a failed Retrieval again after a minute without keeping a window, since each wait keeps the phone awake', async () => {
    const test = await pairedEngine();
    const { engine, device, timers, catchUp } = test;
    await hearWhileApart(test);
    const recorded = device.recordsKept;
    device.stallTransferAt(10);
    device.comeBackInRange();
    await catchUp();
    for (let waited = 0; waited <= RETRY_FOR_MS + REPLY_TIMEOUT_MS; waited += RETRY_MS) {
      timers.advance(RETRY_MS);
      await catchUp();
    }
    const readsWhileFailing = device.reads.length;

    // The Device answers again: the phone has stopped asking.
    device.resumeTransfer();
    await catchUp();
    timers.advance(RETRY_FOR_MS);
    await catchUp();

    expect(readsWhileFailing).toBeGreaterThan(1);
    expect(device.reads).toHaveLength(readsWhileFailing);
    expect(engine.getState().retrieval).toBeNull();
    expect(device.recordsKept).toBe(recorded);
  });

  it('shows how much of the Offline recordings the phone has received, then that it has caught up', async () => {
    const test = await pairedEngine();
    const { engine, device, catchUp } = test;
    await hearWhileApart(test);
    device.stallTransferAt(10);

    device.comeBackInRange();
    await catchUp();
    const stalled = engine.getState().retrieval;
    device.resumeTransfer();
    await catchUp();

    expect(stalled).toEqual({
      status: 'retrieving',
      percent: expect.toSatisfy((percent: number) => percent > 0 && percent < 100),
    });
    expect(engine.getState().retrieval).toEqual({ status: 'caughtUp' });
  });
});
