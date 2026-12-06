import { describe, expect, it } from 'vitest';

import { SPEECH_END_MS, SPEECH_START_MS, durationOf, excerpt, silence, speech } from './fakes/audio';
import { around, closedConversation, createTestEngine, RECORD_TIME_TOLERANCE_MS, scanAndPair } from './harness';

/** The shortest silence the user can choose: Conversations close sooner, so the tests play less audio. */
const SILENCE_DURATION_MS = 30_000;

/** The Device writes the record it was filling a second after its last frame: the phone comes back after that. */
const RECORD_WRITTEN_MS = 2_000;

/** How long the phone waits before it asks again a Device that is not ready, and how long it goes on asking. */
const NOT_READY_RETRY_MS = 5_000;
const NOT_READY_FOR_MS = 60_000;

/** A closed Conversation, not a Call, whose times come within a record's precision. */
function closedAround(startedAt: number, durationMs: number) {
  return {
    ...closedConversation(startedAt, durationMs, RECORD_TIME_TOLERANCE_MS),
    durationMs: around(durationMs, RECORD_TIME_TOLERANCE_MS),
  };
}

describe('Pause', () => {
  it("turns the Device's microphone down to the level its firmware calls mute, and keeps none of the audio that still comes", async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    await engine.commands.pause();
    await play(device, [...speech, ...silence(5_000)]);

    expect(engine.getState().paused).toBe(true);
    expect(device.micGain).toBe(0);
    expect(engine.getState().conversations).toEqual([]);
  });

  it("gives the Device's microphone back the gain it had once the user resumes, and keeps the audio again", async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    // The user had turned the microphone down in the official app.
    const device = bluetooth.addDevice({ micGain: 4 });
    await scanAndPair(engine, device);
    await engine.commands.pause();
    await play(device, silence(5_000));

    await engine.commands.resume();
    const resumedAt = timers.now();
    await play(device, speech);

    expect(engine.getState().paused).toBe(false);
    expect(device.micGain).toBe(4);
    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(resumedAt + SPEECH_START_MS), state: 'inProgress' }),
    ]);
  });

  it("leaves the Device's microphone as it was when the user Pauses and resumes at once", async () => {
    const { engine, bluetooth, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice({ micGain: 4 });
    await scanAndPair(engine, device);

    await Promise.all([engine.commands.pause(), engine.commands.resume()]);
    await catchUp();

    expect(engine.getState().paused).toBe(false);
    expect(device.micGain).toBe(4);
  });

  it('Pauses on a double tap on the Device button and resumes on the next, which the Device confirms by vibrating 300 ms, then 100 ms', async () => {
    const { engine, bluetooth, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    device.tapButton('double');
    await catchUp();
    const pausedThen = engine.getState().paused;
    const gainThen = device.micGain;
    device.tapButton('double');
    await catchUp();

    expect(pausedThen).toBe(true);
    expect(gainThen).toBe(0);
    expect(engine.getState().paused).toBe(false);
    expect(device.micGain).toBe(6);
    expect(device.vibrations).toEqual([300, 100]);
  });

  it("writes the microphone's gain a second time when the first write fails, and the Device then vibrates", async () => {
    const { engine, bluetooth, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    device.failMicGainWrites(1);

    device.tapButton('double');
    await catchUp();

    expect(device.micGain).toBe(0);
    expect(device.vibrations).toEqual([300]);
  });

  it("says that the Device's microphone could not be turned down, keeps nothing all the same, and the Device does not vibrate", async () => {
    const { engine, bluetooth, background, catchUp, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    device.failMicGainWrites(2);

    device.tapButton('double');
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);

    expect(engine.getState()).toEqual(
      expect.objectContaining({ paused: true, micNotTurnedDown: true, conversations: [] }),
    );
    expect(background.notification).toBe('pausedMicNotTurnedDown');
    expect(device.micGain).toBe(6);
    expect(device.vibrations).toEqual([]);
  });

  it("turns the Device's microphone down at the next connection after it could not, and no longer says it could not", async () => {
    const { engine, bluetooth, background, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    device.failMicGainWrites(2);
    await engine.commands.pause();

    device.goOutOfRange();
    await catchUp();
    device.comeBackInRange();
    await catchUp();

    expect(device.micGain).toBe(0);
    expect(engine.getState().micNotTurnedDown).toBe(false);
    expect(background.notification).toBe('paused');
  });

  it('shows the Pause in the persistent notification, whose button Pauses and resumes', async () => {
    const { engine, bluetooth, background, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    background.pressPauseButton();
    await catchUp();
    const shownThen = background.notification;
    const gainThen = device.micGain;
    background.pressPauseButton();
    await catchUp();

    expect(shownThen).toBe('paused');
    expect(gainThen).toBe(0);
    expect(background.notification).toBe('connected');
    expect(device.micGain).toBe(6);
  });

  it('closes the Conversation in progress on a single tap on the Device button', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    await play(device, [...speech, ...silence(5_000)]);

    device.tapButton('single');
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      closedConversation(captureStart + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS),
    ]);
  });

  it('counts the Pause as silence from its start: one longer than the silence duration closes the Conversation where the Pause began', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(30_000);
    const captureStart = timers.now();
    // The speech fixture's first pause starts at 2.2 s.
    await play(device, excerpt(speech, 0, 1_800));

    await engine.commands.pause();
    // The Device still sends what it hears.
    await play(device, [...excerpt(speech, 1_800, durationOf(speech)), ...silence(40_000)]);

    expect(engine.getState().conversations).toEqual([
      closedConversation(captureStart + SPEECH_START_MS, 1_800 - SPEECH_START_MS),
    ]);
  });

  it('counts a Pause made while the phone catches up with the audio held as silence from its start', async () => {
    const { engine, bluetooth, timers, decoder, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    device.goOutOfRange();
    await catchUp();
    await play(device, silence(2_000));
    timers.advance(RECORD_WRITTEN_MS);
    // The Retrieval of the gap takes long: the phone holds what the Device sends meanwhile.
    device.stallTransferAt(0);
    device.comeBackInRange();
    await catchUp();
    const heardAt = timers.now();
    await play(device, excerpt(speech, 0, 1_800));

    // The Retrieval completes, and the phone starts catching up with what it holds, which takes long too.
    decoder.stallDecoding();
    device.resumeTransfer();
    await catchUp();
    await engine.commands.pause();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));
    await engine.commands.resume();
    await play(device, silence(5_000));
    decoder.resumeDecoding();
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      closedConversation(heardAt + SPEECH_START_MS, 1_800 - SPEECH_START_MS),
    ]);
  });

  it('keeps one Conversation through a Pause shorter than the silence duration, and dates the audio after it as it comes', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    await play(device, excerpt(speech, 0, 1_800));

    await engine.commands.pause();
    await play(device, silence(1_000));
    await engine.commands.resume();
    const resumedAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    await engine.commands.closeConversation();

    const startedAt = captureStart + SPEECH_START_MS;
    expect(engine.getState().conversations).toEqual([
      closedConversation(startedAt, resumedAt + SPEECH_END_MS - startedAt),
    ]);
  });

  it("turns the Device's microphone down again at each connection while Paused", async () => {
    const { engine, bluetooth, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.pause();
    device.goOutOfRange();
    await catchUp();
    // The user turns the microphone up in the official app meanwhile.
    device.setMicGain(6);

    device.comeBackInRange();
    await catchUp();

    expect(device.micGain).toBe(0);
  });

  it("turns the Device's microphone down at the next connection when the user Pauses while it is away", async () => {
    const { engine, bluetooth, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice({ micGain: 4 });
    await scanAndPair(engine, device);
    device.goOutOfRange();
    await catchUp();

    await engine.commands.pause();
    device.comeBackInRange();
    await catchUp();
    const gainThen = device.micGain;
    await engine.commands.resume();

    expect(gainThen).toBe(0);
    expect(device.micGain).toBe(4);
  });

  it('stays Paused when the app starts again, and gives the Device back the gain it had once the user resumes', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice({ micGain: 4 });
    await scanAndPair(before.engine, device);
    await before.engine.commands.pause();

    const { engine, catchUp, play } = await before.restart();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    const stateThen = engine.getState();
    await engine.commands.resume();

    expect(stateThen.paused).toBe(true);
    expect(stateThen.conversations).toEqual([]);
    expect(device.micGain).toBe(4);
  });

  it("gives the Device's microphone back its gain at the next connection when the user resumes while it is away", async () => {
    const { engine, bluetooth, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice({ micGain: 4 });
    await scanAndPair(engine, device);
    await engine.commands.pause();
    device.goOutOfRange();
    await catchUp();

    await engine.commands.resume();
    device.comeBackInRange();
    await catchUp();

    expect(device.micGain).toBe(4);
  });

  it('keeps none of the audio that the Device recorded away from the phone during a Pause', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    device.goOutOfRange();
    await catchUp();

    await engine.commands.pause();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(RECORD_WRITTEN_MS);
    device.comeBackInRange();
    await catchUp();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));

    expect(engine.getState().conversations).toEqual([]);
  });

  it('keeps none of the audio that the Device recorded once it went away during a Pause made while connected', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    await engine.commands.pause();
    device.goOutOfRange();
    await catchUp();

    await play(device, [...speech, ...silence(5_000)]);
    await engine.commands.resume();
    timers.advance(RECORD_WRITTEN_MS);
    device.comeBackInRange();
    await catchUp();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));

    expect(engine.getState().conversations).toEqual([]);
  });

  it('keeps none of the audio that the Device recorded while the app was stopped during a Pause', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);
    await before.engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    await before.engine.commands.pause();

    const restarting = before.restart();
    // Android ended the app's connection without telling it, and the wearer walked away before the app started again.
    device.goOutOfRange();
    const { engine, timers, play, catchUp } = await restarting;
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(RECORD_WRITTEN_MS);
    device.comeBackInRange();
    await catchUp();
    await engine.commands.resume();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));

    expect(engine.getState().conversations).toEqual([]);
  });

  it('ends the speech that the Device recorded away from the phone where a Pause began, which counts as silence', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    device.goOutOfRange();
    await catchUp();
    const heardAt = timers.now();
    // The speech fixture's first pause starts at 2.2 s.
    await play(device, excerpt(speech, 0, 1_800));
    await engine.commands.pause();
    await play(device, excerpt(speech, 1_800, durationOf(speech)));
    timers.advance(SILENCE_DURATION_MS);
    await engine.commands.resume();
    const resumedAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(RECORD_WRITTEN_MS);

    device.comeBackInRange();
    await catchUp();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));

    expect(engine.getState().conversations).toEqual([
      closedAround(resumedAt + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS),
      closedAround(heardAt + SPEECH_START_MS, 1_800 - SPEECH_START_MS),
    ]);
  });

  it('ends where a Pause began the speech of the Offline recordings that come back after Capture went on without them', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    device.goOutOfRange();
    await catchUp();
    const heardAt = timers.now();
    await play(device, excerpt(speech, 0, 1_800));
    await engine.commands.pause();
    await play(device, excerpt(speech, 1_800, durationOf(speech)));
    timers.advance(SILENCE_DURATION_MS);
    await engine.commands.resume();
    const resumedAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(RECORD_WRITTEN_MS);
    // The Device is not ready to send them for longer than the phone asks: Capture goes on without them.
    device.answerNotReady();
    device.comeBackInRange();
    await catchUp();
    for (let waited = 0; waited <= NOT_READY_FOR_MS; waited += NOT_READY_RETRY_MS) {
      timers.advance(NOT_READY_RETRY_MS);
      await catchUp();
    }

    device.becomeReady();
    device.linkLost();
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      closedAround(resumedAt + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS),
      closedAround(heardAt + SPEECH_START_MS, 1_800 - SPEECH_START_MS),
    ]);
  });

  it('keeps none of the audio dated approximately that the Device may have recorded during a Pause', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    // The phone can neither read nor set the Device's clock: it estimates when the Device recorded, late.
    const device = bluetooth.addDevice({ clockSet: false, timeService: false });
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    device.goOutOfRange();
    await catchUp();
    await engine.commands.pause();
    await play(device, [...speech, ...silence(5_000)]);
    await engine.commands.resume();
    // The phone comes back long after: by the estimate, the Device recorded the speech after the Pause.
    timers.advance(SILENCE_DURATION_MS * 2);

    device.comeBackInRange();
    await catchUp();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));

    expect(engine.getState().conversations).toEqual([]);
  });

  it('keeps the audio dated approximately that the Device recorded once it gave the phone all it had since a Pause', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice({ clockSet: false, timeService: false });
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    await engine.commands.pause();
    await play(device, silence(5_000));
    await engine.commands.resume();
    device.goOutOfRange();
    await catchUp();
    timers.advance(SILENCE_DURATION_MS);
    device.comeBackInRange();
    await catchUp();

    device.goOutOfRange();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(RECORD_WRITTEN_MS);
    device.comeBackInRange();
    await catchUp();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ state: 'pending', approximateDate: true }),
    ]);
  });

  it('keeps the audio dated approximately that the Device recorded away after a Pause spent connected', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice({ clockSet: false, timeService: false });
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
    // The phone receives all the Device hears during this Pause: the Device keeps none of it.
    await engine.commands.pause();
    await play(device, silence(5_000));
    await engine.commands.resume();

    device.goOutOfRange();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(RECORD_WRITTEN_MS);
    device.comeBackInRange();
    await catchUp();
    await play(device, silence(SILENCE_DURATION_MS + 5_000));

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ state: 'pending', approximateDate: true }),
    ]);
  });
});
