import { describe, expect, it } from 'vitest';

import type { EngineState } from '../src/engine';
import { SPEECH_END_MS, SPEECH_START_MS, durationOf, excerpt, silence, speech } from './fakes/audio';
import { around, closedConversation, createTestEngine, scanAndPair } from './harness';

/** The Conversation of the speech fixture, closed, when Capture began to receive the fixture at `captureStart`. */
function closedSpeechConversation(captureStart: number) {
  return closedConversation(captureStart + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS);
}

describe('Capture', () => {
  it('starts a Conversation in progress when the Device hears speech', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();

    await play(device, speech);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(captureStart + SPEECH_START_MS), state: 'inProgress' }),
    ]);
  });

  it('shows how long the Conversation in progress has lasted so far, in whole seconds', async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    // 18.96 s of audio, whose speech starts at 0.51 s: 18.45 s so far.
    await play(device, [...speech, ...silence(10_000)]);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ durationMs: 18_000, state: 'inProgress' }),
    ]);
  });

  it('keeps the other Conversations and the rest of the state as they were while the Conversation in progress lasts, so that the screens render again only what changed', async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await play(device, [...speech, ...silence(125_000), ...speech]);
    const before = engine.getState();

    await play(device, silence(5_000));

    const after = engine.getState();
    expect(after.conversations[0]?.durationMs).toBeGreaterThan(before.conversations[0]?.durationMs ?? Infinity);
    expect(after.conversations[1]).toBe(before.conversations[1]);
    for (const part of Object.keys(before) as (keyof EngineState)[]) {
      if (part !== 'conversations') expect(after[part], part).toBe(before[part]);
    }
  });

  it('goes on counting the silence of the Conversation in progress while the Device sends no audio', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await play(device, [...speech, ...silence(10_000)]);

    // The Device puts its microphone to sleep after 10 s of silence, and sends no audio until it hears sound again.
    timers.advance(30_000);
    await catchUp();

    // 18.96 s of audio, whose speech starts at 0.51 s, then 30 s without audio: 48.45 s so far.
    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ durationMs: 48_000, state: 'inProgress' }),
    ]);
  });

  it('dates by the clock the speech that follows a silence in which the Device sent no audio', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(30_000);
    await play(device, [...speech, ...silence(10_000)]);
    timers.advance(60_000);
    await catchUp();
    const resumedAt = timers.now();

    await play(device, speech);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(resumedAt + SPEECH_START_MS), state: 'inProgress' }),
      expect.objectContaining({ state: 'pending' }),
    ]);
  });

  it('starts the next Conversation with speech that comes after the silence has lasted, though the phone slept through the close', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    await play(device, [...speech, ...silence(10_000)]);
    // Asleep, the phone runs no timer, and the close of the Conversation falls behind. The Device's audio wakes the
    // phone's Bluetooth before it.
    timers.sleep();
    timers.advance(180_000);
    await catchUp();
    const resumedAt = timers.now();

    await play(device, speech);
    timers.wake();
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(resumedAt + SPEECH_START_MS), state: 'inProgress' }),
      closedSpeechConversation(captureStart),
    ]);
  });

  it('logs as information when it dates the audio by the clock again, since the Device pauses in every silence', async () => {
    const { engine, bluetooth, timers, logs, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await play(device, silence(1_000));
    timers.advance(60_000);
    await catchUp();

    await play(device, silence(1_000));

    expect(logs.entries).toContainEqual({ level: 'info', event: 'capture.redated', details: { driftMs: 60_000 } });
  });

  it('closes the Conversation 120 seconds after its last speech, which ends it', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();

    // The speech fixture ends with half a second of silence: 119.5 s of silence in all.
    await play(device, [...speech, ...silence(119_000)]);
    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress' })]);

    await play(device, silence(1_000));
    expect(engine.getState().conversations).toEqual([closedSpeechConversation(captureStart)]);
  });

  it('keeps one Conversation when the speech resumes before the silence duration has elapsed', async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    await play(device, [...speech, ...silence(100_000), ...speech, ...silence(30_000)]);

    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress' })]);
  });

  it('closes the Conversation once, 120 seconds after its last speech in the audio, though the engine gets to the audio late', async () => {
    const { engine, bluetooth, timers, playLate } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();

    // The engine gets to the speech once the phone's clock is past its end by more than the silence duration.
    await playLate(device, [...speech, ...silence(121_000)]);

    expect(engine.getState().conversations).toEqual([closedSpeechConversation(captureStart)]);
  });

  it('keeps one Conversation when the speech resumes before the silence duration has elapsed, though the engine gets to the audio late', async () => {
    const { engine, bluetooth, playLate } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    // The engine gets to the first speech once the phone's clock is past its end by more than the silence duration.
    await playLate(device, [...speech, ...silence(100_000), ...speech, ...silence(30_000)]);

    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress' })]);
  });

  it('keeps one Conversation when the speech resumes before the silence duration has elapsed, though the engine falls behind during the silence', async () => {
    const { engine, bluetooth, play, playLate } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    await play(device, speech);
    // The engine gets to the speech that resumes once the phone's clock is past the silence duration after the first.
    await playLate(device, [...silence(110_000), ...speech, ...silence(5_000)]);

    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress' })]);
  });

  it("says in the log when it runs behind the Device's audio by more than the silence duration, and when it has caught up", async () => {
    const { engine, bluetooth, logs, playLate } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(30_000);
    const audio = [...speech, ...silence(40_000)];

    // The engine gets to the first frame once the Device has sent all the audio: it runs behind by as long as it lasts.
    await playLate(device, audio);

    expect(logs.entries.filter((entry) => ['capture.behind', 'capture.caughtUp'].includes(entry.event))).toEqual([
      { level: 'warn', event: 'capture.behind', details: { behindMs: around(durationOf(audio)) } },
      { level: 'info', event: 'capture.caughtUp', details: { mostBehindMs: around(durationOf(audio)) } },
    ]);
  });

  it("says nothing of it in the log while it runs behind the Device's audio by less than the silence duration", async () => {
    const { engine, bluetooth, logs, playLate } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    // 108.96 s behind at most, with the 120 s silence duration.
    await playLate(device, [...speech, ...silence(100_000)]);

    expect(logs.events()).not.toContain('capture.behind');
    expect(logs.events()).not.toContain('capture.caughtUp');
  });

  it("keeps the phone awake while the Device's audio waits for it, until it has taken it all", async () => {
    const { engine, bluetooth, keepAwake, playLate } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await engine.commands.setSilenceDuration(30_000);

    // Asleep, the phone would take the audio only as the Device's next notifications wake it, and fall further behind.
    await playLate(device, [...speech, ...silence(40_000)]);

    expect(keepAwake.spans).toContainEqual(expect.arrayContaining(['capture.behind', 'capture.caughtUp']));
    expect(keepAwake.awake).toBe(false);
  });

  it("keeps the phone awake while the Device's audio waits for it, though less than the silence duration behind", async () => {
    const { engine, bluetooth, keepAwake, playLate } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    // 18.96 s behind at most, with the 120 s silence duration: the log says nothing of it.
    await playLate(device, [...speech, ...silence(10_000)]);

    expect(keepAwake.spans).toContainEqual(expect.arrayContaining(['conversation.started']));
    expect(keepAwake.awake).toBe(false);
  });

  it('lets the phone sleep through a silence in which the Device sends no audio', async () => {
    const { engine, bluetooth, timers, keepAwake, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await play(device, [...speech, ...silence(10_000)]);

    timers.advance(30_000);
    await catchUp();

    expect(keepAwake.awake).toBe(false);
  });

  it('closes the Conversation in progress at once when the user closes it', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    await play(device, [...speech, ...silence(5_000)]);

    await engine.commands.closeConversation();

    expect(engine.getState().conversations).toEqual([closedSpeechConversation(captureStart)]);
  });

  it('starts the next Conversation at once when the user closes one in the middle of speech', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    // The speech fixture's first pause starts at 2.2 s.
    await play(device, excerpt(speech, 0, 1_800));

    await engine.commands.closeConversation();
    await play(device, excerpt(speech, 1_800, durationOf(speech)));

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(captureStart + 1_800), state: 'inProgress' }),
      closedConversation(captureStart + SPEECH_START_MS, 1_800 - SPEECH_START_MS),
    ]);
  });

  it('waits 2 minutes of silence by default', async () => {
    const { engine } = await createTestEngine();

    expect(engine.getState().settings.silenceDurationMs).toBe(120_000);
  });

  it('closes Conversations sooner when the user shortens the silence duration', async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    await engine.commands.setSilenceDuration(30_000);
    await play(device, [...speech, ...silence(29_000)]);
    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress' })]);

    await play(device, silence(1_000));
    expect(engine.getState().settings.silenceDurationMs).toBe(30_000);
    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ durationMs: around(SPEECH_END_MS - SPEECH_START_MS), state: 'pending' }),
    ]);
  });

  it('keeps the Conversation in progress through a longer silence once the user lengthens the duration', async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await play(device, [...speech, ...silence(60_000)]);

    await engine.commands.setSilenceDuration(300_000);
    await play(device, silence(100_000));

    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress' })]);
  });

  it('closes the Conversation in progress at once when its silence already outlasts the new duration', async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await play(device, [...speech, ...silence(60_000)]);

    await engine.commands.setSilenceDuration(30_000);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ durationMs: around(SPEECH_END_MS - SPEECH_START_MS), state: 'pending' }),
    ]);
  });

  it('opens no other Conversation when the user closes one just after its last words', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    // The voice activity model has not yet heard the 100 ms of silence that end the speech.
    const closedAt = SPEECH_END_MS + 60;
    await play(device, excerpt(speech, 0, closedAt));

    await engine.commands.closeConversation();
    await play(device, [...excerpt(speech, closedAt, durationOf(speech)), ...silence(10_000)]);

    expect(engine.getState().conversations).toEqual([
      closedConversation(captureStart + SPEECH_START_MS, closedAt - SPEECH_START_MS),
    ]);
  });

  it('keeps the Conversation in progress while the Device is off, then closes it at its last speech', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    // The speech fixture ends with half a second of silence: 5.5 s of silence before the Device goes off.
    await play(device, [...speech, ...silence(5_000)]);

    device.switchOff();
    await catchUp();
    // Until the Device comes back, the phone cannot know what it heard meanwhile (ADR 0005).
    timers.advance(60 * 60_000);
    await catchUp();
    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress' })]);

    device.switchOn();
    await catchUp();
    expect(engine.getState().conversations).toEqual([closedSpeechConversation(captureStart)]);
  });

  it('ends the speech where the audio stopped when the Device disconnects in the middle of it', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    await play(device, excerpt(speech, 0, 1_800));

    device.linkLost();
    await catchUp();
    timers.advance(120_000);
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ durationMs: around(1_800 - SPEECH_START_MS), state: 'pending' }),
    ]);
  });

  it('goes on with the same Conversation, dated by the clock, when the Device comes back before the silence has lasted', async () => {
    const { engine, bluetooth, timers, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    const firstSpan = [...speech, ...silence(5_000)];
    await play(device, firstSpan);
    device.goOutOfRange();
    await catchUp();

    timers.advance(60_000);
    device.comeBackInRange();
    await catchUp();
    await play(device, [...speech, ...silence(125_000)]);

    expect(engine.getState().conversations).toEqual([
      closedConversation(
        captureStart + SPEECH_START_MS,
        durationOf(firstSpan) + 60_000 + SPEECH_END_MS - SPEECH_START_MS,
      ),
    ]);
  });

  it('rebuilds the frames that a small MTU splits across notifications', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    // The smallest MTU at which the Device sends audio (MINIMAL_PACKET_SIZE in config.h): frames over 94 bytes split.
    const device = bluetooth.addDevice({ mtu: 100 });
    await scanAndPair(engine, device);
    const captureStart = timers.now();

    await play(device, [...speech, ...silence(125_000)]);

    expect(engine.getState().conversations).toEqual([closedSpeechConversation(captureStart)]);
  });

  it('dates the speech by the clock, and closes the Conversation on time, when the phone misses notifications', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    // Each notification missed loses its frame and the one before, which may have lost a fragment: 8% of the audio.
    const device = bluetooth.addDevice({ lossEvery: 25 });
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    // Capture dates the audio by the clock again once it has drifted 2 s; the Device sends it in steps of 200 ms.
    const drift = 2_200;

    await play(device, [...silence(60_000), ...speech, ...silence(116_000)]);
    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(captureStart + 60_000 + SPEECH_START_MS, drift), state: 'inProgress' }),
    ]);

    await play(device, silence(6_000));
    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ durationMs: around(SPEECH_END_MS - SPEECH_START_MS, drift), state: 'pending' }),
    ]);
  });

  it('goes on capturing when the phone misses notifications', async () => {
    const { engine, bluetooth, play } = await createTestEngine();
    const device = bluetooth.addDevice({ mtu: 100, lossEvery: 25 });
    await scanAndPair(engine, device);

    await play(device, [...speech, ...silence(125_000), ...speech]);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ state: 'inProgress' }),
      expect.objectContaining({ state: 'pending' }),
    ]);
  });

  it('logs when each Conversation starts and closes, and why it closed', async () => {
    const { engine, bluetooth, logs, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    await play(device, [...speech, ...silence(125_000), ...speech]);
    await engine.commands.closeConversation();

    const ids = engine
      .getState()
      .conversations.map((conversation) => conversation.id)
      .reverse();
    expect(logs.entries.filter((entry) => entry.event.startsWith('conversation.'))).toEqual([
      { level: 'info', event: 'conversation.started', details: { id: ids[0] } },
      { level: 'info', event: 'conversation.closed', details: { id: ids[0], reason: 'silence' } },
      { level: 'info', event: 'conversation.started', details: { id: ids[1] } },
      { level: 'info', event: 'conversation.closed', details: { id: ids[1], reason: 'user' } },
    ]);
  });

  it('logs, when the connection ends, how many frames Capture decoded and how many notifications it missed', async () => {
    const { engine, bluetooth, logs, play, catchUp } = await createTestEngine();
    const device = bluetooth.addDevice({ lossEvery: 25 });
    await scanAndPair(engine, device);

    // 490 frames, one notification each. The phone misses 19 of them, and each costs its frame and the one before,
    // which may have lost a fragment. The last frame waits for the next one, which never comes: 490 - 38 - 1 = 451.
    await play(device, silence(9_800));
    device.linkLost();
    await catchUp();

    expect(logs.entries).toContainEqual({
      level: 'info',
      event: 'capture.ended',
      details: { frames: 451, missedNotifications: 19, failures: 0 },
    });
  });

  it('keeps the Conversations when the app starts again', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);
    await before.play(device, [...speech, ...silence(125_000)]);

    const after = await createTestEngine({ database: before.database, files: before.files });

    expect(after.engine.getState().conversations).toEqual(before.engine.getState().conversations);
  });

  it('closes at its last speech the Conversation that was in progress when the app stopped', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);
    const captureStart = before.timers.now();
    await before.play(device, [...speech, ...silence(5_000)]);

    const after = await createTestEngine({ database: before.database, files: before.files });

    expect(after.engine.getState().conversations).toEqual([closedSpeechConversation(captureStart)]);
  });

  it('keeps the silence duration when the app starts again', async () => {
    const before = await createTestEngine();
    await before.engine.commands.setSilenceDuration(300_000);

    const after = await createTestEngine({ database: before.database });

    expect(after.engine.getState().settings.silenceDurationMs).toBe(300_000);
  });

  it('makes one Conversation of each span of speech, and lists the newest first', async () => {
    const { engine, bluetooth, timers, play } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    const firstSpan = [...speech, ...silence(125_000)];

    await play(device, [...firstSpan, ...speech, ...silence(125_000)]);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(captureStart + durationOf(firstSpan) + SPEECH_START_MS), state: 'pending' }),
      expect.objectContaining({ startedAt: around(captureStart + SPEECH_START_MS), state: 'pending' }),
    ]);
  });
});
