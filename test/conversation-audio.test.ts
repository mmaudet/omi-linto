import { describe, expect, it } from 'vitest';

import type { Conversation } from '../src/engine';
import { decodePackets, loudness, playAudioFile, readAudioFile } from './audio-file';
import { FRAME_MS, durationOf, excerpt, silence, speech, type OpusFrames } from './fakes/audio';
import { createTestEngine, scanAndPair } from './harness';

/** The shortest silence the user can choose: Conversations close sooner, so the tests play less audio. */
const SILENCE_DURATION_MS = 30_000;

/** Enough silence after the last speech for the Conversation in progress to close. */
const closingSilence = silence(SILENCE_DURATION_MS + 5_000);

/** An engine paired with a Device, which closes each Conversation after the shortest silence. */
async function pairedEngine() {
  const test = await createTestEngine();
  const device = test.bluetooth.addDevice();
  await scanAndPair(test.engine, device);
  await test.engine.commands.setSilenceDuration(SILENCE_DURATION_MS);
  return { ...test, device };
}

/** The audio file of a Conversation, read by a standard media tool. */
function audioOf(conversation: Conversation | undefined) {
  if (!conversation?.audioUri) throw new Error('The Conversation has no audio');
  return readAudioFile(conversation.audioUri);
}

/** Where `run` starts in `frames`, unchanged and in order, or -1 if `frames` do not hold it. */
function indexOfRun(frames: OpusFrames, run: readonly Uint8Array[]): number {
  return frames.findIndex(
    (_, start) =>
      start + run.length <= frames.length &&
      run.every((packet, offset) => Buffer.from(packet).equals(frames[start + offset] ?? new Uint8Array(0))),
  );
}

describe('Conversation audio', () => {
  it('keeps the audio of a closed Conversation as an MP4 file holding Opus, which lasts as long as the Conversation', async () => {
    const { engine, device, play } = await pairedEngine();

    await play(device, [...speech, ...closingSilence]);

    const [conversation] = engine.getState().conversations;
    const audio = audioOf(conversation);
    expect(audio).toMatchObject({ codec: 'Opus', channelCount: 1, inputSampleRate: 16_000 });
    expect(audio.durationMs).toBeCloseTo(conversation?.durationMs ?? 0, 0);
  });

  it("holds the Device's frames as they came, without encoding them again", async () => {
    const { engine, device, play } = await pairedEngine();
    const sent = [...speech, ...closingSilence];

    await play(device, sent);

    const { packets } = audioOf(engine.getState().conversations[0]);
    expect(packets.length).toBeGreaterThan(0);
    expect(indexOfRun(sent, packets)).not.toBe(-1);
  });

  it('keeps no file of the audio that no Conversation covers', async () => {
    const { engine, device, files, play } = await pairedEngine();

    await play(device, [...silence(10_000), ...speech, ...closingSilence, ...silence(10_000)]);

    const [conversation] = engine.getState().conversations;
    expect(files.list()).toEqual([`audio/${conversation?.id}.m4a`]);
    // A frame at most on either side, where the Conversation starts and ends inside it.
    expect(audioOf(conversation).packets.length * FRAME_MS).toBeLessThanOrEqual(
      (conversation?.durationMs ?? 0) + 2 * FRAME_MS,
    );
  });

  it('fills with silence the time the Device sent no audio, so that the file keeps time with the Conversation', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const before = [...speech, ...silence(10_000)];
    await play(device, before);
    // The Device puts its microphone to sleep after 10 s of silence, and sends no audio until it hears sound again.
    const withoutAudioMs = 15_000;
    timers.advance(withoutAudioMs);
    await catchUp();
    const resumedAt = timers.now();
    const after = [...speech, ...closingSilence];

    await play(device, after);

    const [conversation] = engine.getState().conversations;
    const audio = audioOf(conversation);
    expect(audio.durationMs).toBeCloseTo(conversation?.durationMs ?? 0, 0);
    // The Device's frames as they came, with packets of digital silence for the time it sent none.
    expect(indexOfRun([...before, ...silence(withoutAudioMs), ...after], audio.packets)).not.toBe(-1);
    const played = await playAudioFile(audio);
    /** Where a time of the Conversation plays in the file. */
    const inFile = (time: number) => time - (conversation?.startedAt ?? 0);
    const gap = loudness(played, inFile(resumedAt - withoutAudioMs + 1_000), inFile(resumedAt - 1_000));
    expect(gap).toBeLessThan(1e-4);
    const resumedSpeech = loudness(played, inFile(resumedAt + 1_000), inFile(resumedAt + 8_000));
    expect(resumedSpeech / loudness(await decodePackets(speech), 1_000, 8_000)).toBeCloseTo(1, 1);
  });

  it('fills with silence the time the Device was out of range, between its frames as they came', async () => {
    const { engine, device, timers, play, catchUp } = await pairedEngine();
    const before = [...speech, ...silence(5_000)];
    await play(device, before);
    device.goOutOfRange();
    await catchUp();
    const outOfRangeMs = 15_000;
    timers.advance(outOfRangeMs);
    device.comeBackInRange();
    await catchUp();
    const after = [...speech, ...closingSilence];

    await play(device, after);

    const [conversation] = engine.getState().conversations;
    const { durationMs, packets } = audioOf(conversation);
    expect(durationMs).toBeCloseTo(conversation?.durationMs ?? 0, 0);
    expect(indexOfRun([...before, ...silence(outOfRangeMs), ...after], packets)).not.toBe(-1);
  });

  it('keeps the audio of a Conversation that lasts three hours, as a long meeting does', async () => {
    const { engine, device, files, timers, play, catchUp } = await pairedEngine();
    await engine.commands.setSilenceDuration(600_000);
    // Someone says a few words every 9 minutes, and the Device sends no audio in between.
    for (let speaking = 0; speaking < 21; speaking++) {
      await play(device, [...excerpt(speech, 0, 2_200), ...silence(1_000)]);
      timers.advance(9 * 60_000);
      await catchUp();
    }
    timers.advance(600_000);
    await catchUp();

    const [conversation] = engine.getState().conversations;
    expect(conversation?.state).toBe('pending');
    expect(conversation?.durationMs).toBeGreaterThan(3 * 3_600_000);
    expect(audioOf(conversation).durationMs).toBeCloseTo(conversation?.durationMs ?? 0, 0);
    expect(files.list()).toEqual([`audio/${conversation?.id}.m4a`]);
  });

  it('cuts the audio where the user closes a Conversation in the middle of speech, and the next one goes on from there', async () => {
    const { engine, device, play } = await pairedEngine();
    const sent = [...speech, ...closingSilence];

    await play(device, excerpt(sent, 0, 1_800));
    await engine.commands.closeConversation();
    await play(device, excerpt(sent, 1_800, durationOf(sent)));

    const [second, first] = engine.getState().conversations;
    const [secondAudio, firstAudio] = [audioOf(second), audioOf(first)];
    expect(firstAudio.durationMs).toBeCloseTo(first?.durationMs ?? 0, 0);
    expect(secondAudio.durationMs).toBeCloseTo(second?.durationMs ?? 0, 0);
    expect(indexOfRun(sent, [...firstAudio.packets, ...secondAudio.packets])).not.toBe(-1);
  });

  it('finishes the audio of the Conversation in progress when the app stopped, up to its last speech', async () => {
    const before = await pairedEngine();
    await before.play(before.device, [...speech, ...silence(5_000)]);

    const { engine, files } = await before.restart();

    const [conversation] = engine.getState().conversations;
    expect(audioOf(conversation).durationMs).toBeCloseTo(conversation?.durationMs ?? 0, 0);
    expect(files.list()).toEqual([`audio/${conversation?.id}.m4a`]);
  });

  it('has no audio to play while the Conversation is in progress', async () => {
    const { engine, device, play } = await pairedEngine();

    await play(device, [...speech, ...silence(5_000)]);

    expect(engine.getState().conversations).toEqual([
      expect.objectContaining({ state: 'inProgress', audioUri: null }),
    ]);
  });

  it('keeps the Conversation without audio, and leaves no file behind, when the phone cannot write it', async () => {
    const { engine, device, files, logs, play } = await pairedEngine();
    files.fillUp();

    await play(device, [...speech, ...closingSilence]);

    const [conversation] = engine.getState().conversations;
    expect(conversation).toEqual(expect.objectContaining({ state: 'pending', audioUri: null }));
    expect(files.list()).toEqual([]);
    expect(logs.entries).toContainEqual({
      level: 'error',
      event: 'audio.writeFailed',
      details: { id: conversation?.id, reason: 'No space left on the device' },
    });
  });

  it('keeps the Conversation without audio, and leaves no file behind, when the phone fills up before it closes', async () => {
    const { engine, device, files, logs, play } = await pairedEngine();
    await play(device, [...speech, ...silence(5_000)]);
    files.fillUp();

    await play(device, closingSilence);

    const [conversation] = engine.getState().conversations;
    expect(conversation).toEqual(expect.objectContaining({ state: 'pending', audioUri: null }));
    expect(files.list()).toEqual([]);
    expect(logs.entries).toContainEqual({
      level: 'error',
      event: 'audio.finishFailed',
      details: { id: conversation?.id, reason: 'No space left on the device' },
    });
  });
});
