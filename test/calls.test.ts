import { describe, expect, it } from 'vitest';

import { audioOf } from './audio-file';
import { SPEECH_END_MS, SPEECH_START_MS, durationOf, excerpt, indexOfRun, silence, speech } from './fakes/audio';
import { around, closedConversation, createTestEngine, RECORD_TIME_TOLERANCE_MS, scanAndPair } from './harness';

/** An engine paired with a Device, once the user has turned call detection on and allowed the Phone permission. */
async function engineWithCallDetection() {
  const test = await createTestEngine();
  const device = test.bluetooth.addDevice();
  await scanAndPair(test.engine, device);
  await test.engine.commands.setCallDetection(true);
  return { ...test, device };
}

/** A closed Call with its audio, from the call's start to its end: the phone tells both exactly. */
function closedCall(startedAt: number, endedAt: number) {
  return {
    id: expect.any(Number),
    startedAt,
    durationMs: endedAt - startedAt,
    state: 'pending',
    audioUri: expect.any(String),
    call: true,
    approximateDate: false,
  };
}

describe('Calls', () => {
  it('closes the Conversation in progress when a call starts, and makes a Call of what the Device hears until it ends', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    const captureStart = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    const callStart = timers.now();

    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    const callEnd = timers.now();
    telephony.endCall();
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      closedCall(callStart, callEnd),
      closedConversation(captureStart + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS),
    ]);
  });

  it('changes nothing while call detection is off', async () => {
    const { engine, bluetooth, telephony, timers, play, catchUp } = await createTestEngine({ callAccess: 'granted' });
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    const captureStart = timers.now();
    await play(device, [...speech, ...silence(5_000)]);

    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    telephony.endCall();
    await catchUp();

    expect(engine.getState().settings.callDetection).toBe(false);
    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(captureStart + SPEECH_START_MS), state: 'inProgress', call: false }),
    ]);
  });

  it('keeps the Call open through a silence longer than the silence duration, until the call ends', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    await engine.commands.setSilenceDuration(30_000);
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);

    // The other party speaks at length, which the Device does not hear with the phone at the ear.
    timers.advance(60_000);
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    const callEnd = timers.now();
    telephony.endCall();
    await catchUp();

    expect(engine.getState().conversations).toEqual([closedCall(callStart, callEnd)]);
  });

  it('makes no Call of a call in which the Device heard no speech', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    const captureStart = timers.now();
    await play(device, [...speech, ...silence(5_000)]);

    telephony.startCall();
    await catchUp();
    timers.advance(60_000);
    await catchUp();
    telephony.endCall();
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      closedConversation(captureStart + SPEECH_START_MS, SPEECH_END_MS - SPEECH_START_MS),
    ]);
  });

  it('closes the Conversation at the call start when the wearer is speaking, and the speech goes on in the Call', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    const captureStart = timers.now();
    // The speech fixture's first pause starts at 2.2 s.
    await play(device, excerpt(speech, 0, 1_800));
    const callStart = timers.now();

    telephony.startCall();
    await catchUp();
    await play(device, [...excerpt(speech, 1_800, durationOf(speech)), ...silence(5_000)]);
    const callEnd = timers.now();
    telephony.endCall();
    await catchUp();

    expect(engine.getState().conversations).toEqual([
      closedCall(callStart, callEnd),
      closedConversation(captureStart + SPEECH_START_MS, 1_800 - SPEECH_START_MS),
    ]);
  });

  it('starts the next Conversation at the call end when the wearer goes on speaking', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(device, excerpt(speech, 0, 1_800));
    const callEnd = timers.now();

    telephony.endCall();
    await catchUp();
    await play(device, excerpt(speech, 1_800, durationOf(speech)));

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(callEnd), state: 'inProgress', call: false }),
      closedCall(callStart, callEnd),
    ]);
  });

  it('keeps audio for the whole call, with silence where the Device sent none', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    // The Device sends no audio while it hears silence.
    timers.advance(3_000);
    await catchUp();
    await play(device, speech);
    timers.advance(10_000);
    await catchUp();
    const callEnd = timers.now();

    telephony.endCall();
    await catchUp();

    const audio = audioOf(engine.getState().conversations[0]);
    expect(audio.durationMs).toBeCloseTo(callEnd - callStart, 0);
    expect(indexOfRun(audio.packets, excerpt(speech, 1_000, durationOf(speech)))).not.toBe(-1);
  });

  it('splits the audio retrieved after a disconnection at the times of a call taken meanwhile', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    await engine.commands.setSilenceDuration(30_000);
    device.goOutOfRange();
    await catchUp();
    timers.advance(60_000);
    const heardAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    const callEnd = timers.now();
    telephony.endCall();
    await catchUp();
    timers.advance(5_000);
    const heardAfterCallAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(60_000);

    device.comeBackInRange();
    await catchUp();

    const speechDuration = SPEECH_END_MS - SPEECH_START_MS;
    expect(engine.getState().conversations).toEqual([
      closedConversation(heardAfterCallAt + SPEECH_START_MS, speechDuration, RECORD_TIME_TOLERANCE_MS),
      closedCall(callStart, callEnd),
      closedConversation(heardAt + SPEECH_START_MS, speechDuration, RECORD_TIME_TOLERANCE_MS),
    ]);
  });

  it('splits the audio retrieved after a disconnection at the end of a call that started before it', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    await engine.commands.setSilenceDuration(30_000);
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    device.goOutOfRange();
    await catchUp();
    timers.advance(10_000);
    await play(device, [...speech, ...silence(5_000)]);
    const callEnd = timers.now();
    telephony.endCall();
    await catchUp();
    timers.advance(5_000);
    const heardAfterCallAt = timers.now();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(60_000);

    device.comeBackInRange();
    await catchUp();

    // Without the call, the speech heard after it would be in the same Conversation as the speech heard during it. The
    // speech retrieved from the call joins the Call that Capture started: one Audio timeline (ADR 0005).
    const conversations = engine.getState().conversations;
    expect(conversations).toEqual([
      expect.objectContaining({
        startedAt: around(heardAfterCallAt + SPEECH_START_MS, RECORD_TIME_TOLERANCE_MS),
        state: 'pending',
        call: false,
      }),
      closedCall(callStart, callEnd),
    ]);
    const { packets } = audioOf(conversations[1]);
    const duringCall = excerpt(speech, 1_000, SPEECH_END_MS - 400);
    expect(indexOfRun(packets.slice(indexOfRun(packets, duringCall) + duringCall.length), duringCall)).not.toBe(-1);
  });

  it('keeps the Call that audio retrieved while the call goes on opens until the call ends', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    device.goOutOfRange();
    await catchUp();
    timers.advance(60_000);
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    timers.advance(60_000);

    device.comeBackInRange();
    await catchUp();
    expect(engine.getState().conversations).toEqual([expect.objectContaining({ state: 'inProgress', call: true })]);

    await play(device, silence(5_000));
    const callEnd = timers.now();
    telephony.endCall();
    await catchUp();
    expect(engine.getState().conversations).toEqual([closedCall(callStart, callEnd)]);
  });

  it('opens another Call for what the Device hears after the user closed one during the call', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);

    await engine.commands.closeConversation();
    await play(device, [...speech, ...silence(5_000)]);
    const callEnd = timers.now();
    telephony.endCall();
    await catchUp();

    // The user closed the first Call at its last speech; the second goes on from there.
    const firstEnd = callStart + SPEECH_END_MS;
    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(firstEnd), durationMs: around(callEnd - firstEnd), call: true }),
      expect.objectContaining({ startedAt: callStart, durationMs: around(SPEECH_END_MS), call: true }),
    ]);
  });

  it('ends the Call at once when the user turns call detection off during the call', async () => {
    const { engine, device, telephony, timers, play, catchUp } = await engineWithCallDetection();
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(device, [...speech, ...silence(5_000)]);
    const offAt = timers.now();

    await engine.commands.setCallDetection(false);
    telephony.endCall();
    await catchUp();

    expect(engine.getState().settings.callDetection).toBe(false);
    expect(engine.getState().conversations).toEqual([closedCall(callStart, offAt)]);
  });

  it('asks for the Phone permission only when the user turns call detection on', async () => {
    const { engine, telephony } = await createTestEngine();
    expect(telephony.requests).toBe(0);
    expect(engine.getState().callAccess).toBe('notGranted');

    await engine.commands.setCallDetection(true);

    expect(telephony.requests).toBe(1);
    expect(engine.getState().callAccess).toBe('granted');
    expect(engine.getState().settings.callDetection).toBe(true);
  });

  it('leaves call detection off when the user refuses the Phone permission, until they allow it', async () => {
    const { engine, telephony } = await createTestEngine();
    telephony.permission.userWillAnswer('deny');

    await engine.commands.setCallDetection(true);
    expect(engine.getState()).toMatchObject({ callAccess: 'notGranted', settings: { callDetection: false } });
    // Android stops asking after the second refusal: only the phone's settings can allow it.
    await engine.commands.setCallDetection(true);
    expect(engine.getState()).toMatchObject({ callAccess: 'blocked', settings: { callDetection: false } });

    telephony.permission.allowInSettings();
    await engine.commands.checkCallAccess();
    expect(engine.getState()).toMatchObject({ callAccess: 'granted', settings: { callDetection: false } });
    await engine.commands.setCallDetection(true);
    expect(engine.getState().settings.callDetection).toBe(true);
  });

  it('follows calls again once the app restarts, as the user left call detection on', async () => {
    const before = await engineWithCallDetection();
    const { engine, telephony, timers, play, catchUp } = await before.restart();
    await catchUp();
    const callStart = timers.now();
    telephony.startCall();
    await catchUp();
    await play(before.device, [...speech, ...silence(5_000)]);
    const callEnd = timers.now();

    telephony.endCall();
    await catchUp();

    expect(engine.getState().settings.callDetection).toBe(true);
    expect(engine.getState().conversations).toEqual([closedCall(callStart, callEnd)]);
  });

  it('captures when call detection fails to start', async () => {
    const before = await engineWithCallDetection();
    before.telephony.checkAccess = () => Promise.reject(new Error('The phone did not answer'));
    const { engine, timers, play, catchUp } = await before.restart();
    await catchUp();
    const captureStart = timers.now();

    await play(before.device, speech);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ startedAt: around(captureStart + SPEECH_START_MS), state: 'inProgress' }),
    ]);
  });

  it('turns call detection off when the user took the Phone permission back', async () => {
    const before = await engineWithCallDetection();
    // Android stops the app when the user takes one of its permissions back in the phone's settings.
    before.telephony.permission.revokeInSettings();

    const { engine } = await before.restart();

    expect(engine.getState()).toMatchObject({ callAccess: 'notGranted', settings: { callDetection: false } });
  });
});
