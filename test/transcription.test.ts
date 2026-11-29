import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { silence, speech } from './fakes/audio';
import type { FakeDevice } from './fakes/fake-device';
import { FakeLinTo, type LinToSegment } from './fakes/fake-linto';
import { createTestEngine, scanAndPair, type TestEngine, type TestEngineOptions } from './harness';

/** The LinTO token the user created in LinTO Studio. */
const TOKEN = 'token-of-the-user';

/** How long a silence closes a Conversation after, by default. */
const SILENCE_DURATION_MS = 120_000;

/** How long the app waits before it asks LinTO again whether a transcription is done, and how long it asks so. */
const POLL_MS = 10_000;
const POLL_FOR_MS = 60 * 60_000;

/** How long the app waits after a first failure, twice as long after each next one, for seven that keep it awake. */
const RETRY_MS = 10_000;
const TIMED_TRIES = 7;

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const UPLOAD = 'POST /api/organizations/org-1/conversations/create/';
const POLL = 'GET /api/conversations/conversation-1/';

/** Two Speakers, whom LinTO names in an order of its own. */
const SEGMENTS: readonly LinToSegment[] = [
  { speaker: 'spk2', text: 'Shall we start?', start: 0.5, end: 1.5 },
  { speaker: 'spk1', text: 'Oui, allons-y.', start: 2, end: 3.25, language: 'fr' },
  { speaker: 'spk2', text: 'Good.', start: 3.5, end: 4 },
];

/** An engine paired with a Device, whose calls to LinTO reach a fake LinTO that accepts the user's token. */
async function transcribing(options: TestEngineOptions = {}) {
  const linTo = await FakeLinTo.start();
  linTo.accept(TOKEN);
  const test = await createTestEngine({ ...options, linTo });
  const device = test.bluetooth.addDevice();
  await scanAndPair(test.engine, device);
  return { ...test, linTo, device };
}

/** The Device hears the speech fixture, then the silence lasts until it closes the Conversation. */
async function converse(test: TestEngine, device: FakeDevice) {
  await test.play(device, [...speech, ...silence(10_000)]);
  test.timers.advance(SILENCE_DURATION_MS);
  await test.catchUp();
}

/** Time goes on until LinTO is asked again where the transcription stands. */
async function nextPoll(test: TestEngine) {
  test.timers.advance(POLL_MS);
  await test.catchUp();
}

/** Time goes on through each wait that keeps the phone awake after a failure, the job trying again after each. */
async function waitThroughTimedTries(test: TestEngine) {
  for (let failures = 1; failures <= TIMED_TRIES; failures += 1) {
    test.timers.advance(RETRY_MS * 2 ** (failures - 1));
    await test.catchUp();
  }
}

describe('Batch transcription', () => {
  it('sends a closed Conversation to LinTO with Speakers separated and the language automatic, then keeps its Transcript', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);

    await converse(test, test.device);

    const [conversation] = test.engine.getState().conversations;
    if (!conversation?.audioUri) throw new Error('The Conversation has no audio');
    expect(test.linTo.uploads).toEqual([
      {
        token: TOKEN,
        fields: expect.objectContaining({
          serviceName: 'whisper-large-v3-turbo',
          endpoint: 'whisper-large-v3-turbo',
          lang: '*',
          segmentCharSize: '2000',
          membersRight: '0',
        }),
        file: { name: expect.stringMatching(/\.m4a$/), type: 'audio/mp4', bytes: expect.any(Uint8Array) },
      },
    ]);
    const [upload] = test.linTo.uploads;
    expect(Buffer.from(upload?.file?.bytes ?? [])).toEqual(readFileSync(fileURLToPath(conversation.audioUri)));
    expect(JSON.parse(upload?.fields.transcriptionConfig ?? '')).toMatchObject({
      language: '*',
      diarizationConfig: { enableDiarization: true, serviceName: 'auto' },
    });

    // LinTO is still transcribing when the app first asks.
    await nextPoll(test);
    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'pending' })]);

    test.linTo.finish(SEGMENTS);
    await nextPoll(test);

    expect(test.engine.getState().conversations).toEqual([
      expect.objectContaining({ id: conversation.id, state: 'transcribed' }),
    ]);
    // The Speakers are numbered in the order they first speak.
    expect(await test.engine.readTranscript(conversation.id)).toEqual([
      { speaker: 1, startMs: 500, endMs: 1500, text: 'Shall we start?', language: 'en' },
      { speaker: 2, startMs: 2000, endMs: 3250, text: 'Oui, allons-y.', language: 'fr' },
      { speaker: 1, startMs: 3500, endMs: 4000, text: 'Good.', language: 'en' },
    ]);
    // The LinTO conversation stays known, so that the app can delete it later.
    expect(await test.database.all('SELECT linto_conversation FROM conversations')).toEqual([
      { linto_conversation: 'conversation-1' },
    ]);
  });

  it('keeps Conversations pending without a token, and transcribes them once the user enters one', async () => {
    const test = await transcribing();
    await converse(test, test.device);
    test.timers.advance(HOUR_MS);
    await test.catchUp();

    expect(test.linTo.calls).toEqual([]);
    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'pending' })]);

    expect(await test.engine.commands.setLinToToken(TOKEN)).toBe('accepted');
    await test.catchUp();
    test.linTo.finish(SEGMENTS);
    await nextPoll(test);

    expect(test.linTo.uploads).toHaveLength(1);
    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'transcribed' })]);
  });

  it('checks the token on entry, and keeps only one that LinTO accepts, in secure storage', async () => {
    const test = await transcribing();

    expect(await test.engine.commands.setLinToToken('not-a-token')).toBe('refused');
    test.linTo.dropNext(1);
    expect(await test.engine.commands.setLinToToken(TOKEN)).toBe('unreachable');
    // A Wi-Fi network that wants the user to sign in first answers in LinTO's place.
    test.linTo.answerNext('GET /api/users/self/', 200, '<html>Sign in to this network</html>');
    expect(await test.engine.commands.setLinToToken(TOKEN)).toBe('failed');
    expect(test.secureStorage.values.size).toBe(0);
    expect(test.engine.getState().transcription).toEqual({ token: 'none', quotaReached: false });

    expect(await test.engine.commands.setLinToToken(` ${TOKEN}\n`)).toBe('accepted');

    expect([...test.secureStorage.values.values()]).toEqual([TOKEN]);
    expect(test.engine.getState().transcription).toEqual({ token: 'kept', quotaReached: false });
  });

  it('never writes the token to the database or the logs', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.dropNext(1);
    await converse(test, test.device);
    test.timers.advance(RETRY_MS);
    await test.catchUp();
    test.linTo.finish(SEGMENTS);
    await nextPoll(test);
    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'transcribed' })]);

    const tables = await test.database.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
    for (const { name } of tables) {
      const rows = await test.database.all(`SELECT * FROM ${name}`);
      expect(JSON.stringify(rows)).not.toContain(TOKEN);
    }
    expect(test.logs.events()).toContain('transcription.failed');
    expect(JSON.stringify(test.logs.entries)).not.toContain(TOKEN);
  });

  it('goes on with a transcription after the app restarts, without sending the audio again', async () => {
    const first = await transcribing();
    await first.engine.commands.setLinToToken(TOKEN);
    await converse(first, first.device);
    expect(first.linTo.uploads).toHaveLength(1);

    const second = await first.restart();
    first.linTo.finish(SEGMENTS);
    await nextPoll(second);

    expect(second.engine.getState().transcription.token).toBe('kept');
    expect(second.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'transcribed' })]);
    expect(first.linTo.uploads).toHaveLength(1);
  });

  it('waits while the phone is offline, across a restart, and sends the audio once the phone is back online', async () => {
    const first = await transcribing();
    await first.engine.commands.setLinToToken(TOKEN);
    first.connectivity.goOffline();
    await converse(first, first.device);
    first.timers.advance(HOUR_MS);
    await first.catchUp();
    const second = await first.restart();
    second.timers.advance(HOUR_MS);
    await second.catchUp();

    expect(first.linTo.calls).toEqual(['GET /api/users/self/']);

    second.connectivity.goOnline();
    await second.catchUp();

    expect(first.linTo.uploads).toHaveLength(1);
  });

  it('tries again after network errors, waiting twice as long after each', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.dropNext(2);

    await converse(test, test.device);
    expect(test.linTo.calls).toHaveLength(2);
    test.timers.advance(RETRY_MS);
    await test.catchUp();
    expect(test.linTo.calls).toHaveLength(3);
    test.timers.advance(2 * RETRY_MS - 1);
    await test.catchUp();
    expect(test.linTo.calls).toHaveLength(3);
    test.timers.advance(1);
    await test.catchUp();

    expect(test.linTo.uploads).toHaveLength(1);
  });

  it('stops keeping the phone awake for a job after seven failures in a row, and tries it again once a Conversation closes', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.dropNext(TIMED_TRIES + 1);
    await converse(test, test.device);
    await waitThroughTimedTries(test);
    const calls = test.linTo.calls.length;
    expect(calls).toBe(1 + TIMED_TRIES + 1);

    test.timers.advance(2 * DAY_MS);
    await test.catchUp();
    expect(test.linTo.calls).toHaveLength(calls);

    await converse(test, test.device);

    expect(test.linTo.uploads).toHaveLength(2);
  });

  it('tries every job again at once when the user enters a token', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.dropNext(TIMED_TRIES + 1);
    await converse(test, test.device);
    await waitThroughTimedTries(test);
    expect(test.linTo.uploads).toHaveLength(0);

    await test.engine.commands.setLinToToken(TOKEN);
    await test.catchUp();

    expect(test.linTo.uploads).toHaveLength(1);
  });

  it('goes on capturing Conversations while LinTO cannot be reached', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.dropNext(Number.MAX_SAFE_INTEGER);

    await converse(test, test.device);
    await converse(test, test.device);

    expect(test.engine.getState().conversations).toEqual([
      expect.objectContaining({ state: 'pending', audioUri: expect.any(String) }),
      expect.objectContaining({ state: 'pending', audioUri: expect.any(String) }),
    ]);
    expect(test.logs.events()).toContain('transcription.failed');
  });

  it('stops sending once LinTO refuses the token, until the user enters another', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.revoke(TOKEN);

    await converse(test, test.device);
    const calls = test.linTo.calls.length;
    test.timers.advance(HOUR_MS);
    await test.catchUp();

    expect(test.engine.getState().transcription.token).toBe('refused');
    expect(test.linTo.calls).toHaveLength(calls);

    test.linTo.accept('another-token');
    expect(await test.engine.commands.setLinToToken('another-token')).toBe('accepted');
    await test.catchUp();

    expect(test.linTo.uploads).toEqual([expect.objectContaining({ token: 'another-token' })]);
  });

  it('stops sending audio once LinTO refuses it for the quota, until the user enters the token again', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.quotaReached = true;

    await converse(test, test.device);
    const calls = test.linTo.calls.length;
    test.timers.advance(HOUR_MS);
    await test.catchUp();

    expect(test.engine.getState().transcription.quotaReached).toBe(true);
    expect(test.linTo.calls).toHaveLength(calls);

    test.linTo.quotaReached = false;
    await test.engine.commands.setLinToToken(TOKEN);
    await test.catchUp();

    expect(test.linTo.uploads).toHaveLength(1);
    expect(test.engine.getState().transcription.quotaReached).toBe(false);
  });

  it('asks again later, not at once, when LinTO answers a question about a transcription with a quota error', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    await converse(test, test.device);
    const quota = { message: 'Feature locked', code: 'SAAS_FEATURE_LOCKED', capability: 'conversation.read' };
    test.linTo.answerNext(POLL, 403, quota, 2);

    await nextPoll(test);
    expect(test.linTo.calls.filter((call) => call === POLL)).toHaveLength(1);

    test.linTo.finish(SEGMENTS);
    test.timers.advance(RETRY_MS);
    await test.catchUp();
    test.timers.advance(2 * RETRY_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'transcribed' })]);
  });

  it('asks again for a transcription that LinTO refused, without sending the audio again, when LinTO cannot say why', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    await converse(test, test.device);

    test.linTo.revoke(TOKEN);
    test.linTo.dropNext(1, 'GET /api/users/self/');
    await nextPoll(test);
    test.linTo.accept(TOKEN);
    test.linTo.finish(SEGMENTS);
    test.timers.advance(RETRY_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'transcribed' })]);
    expect(test.linTo.uploads).toHaveLength(1);
  });

  it('sends the audio again when LinTO no longer has the transcription but accepts the token', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    await converse(test, test.device);

    test.linTo.forget();
    await nextPoll(test);
    test.timers.advance(RETRY_MS);
    await test.catchUp();
    test.linTo.finish(SEGMENTS);
    await nextPoll(test);

    expect(test.linTo.uploads).toHaveLength(2);
    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'transcribed' })]);
  });

  it('asks LinTO again for a Transcript that it sends in a form the app cannot read', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    await converse(test, test.device);
    const [conversation] = test.engine.getState().conversations;
    if (!conversation) throw new Error('No Conversation');

    test.linTo.answerNext(POLL, 200, { _id: 'conversation-1', jobs: { transcription: { state: 'done' } } });
    await nextPoll(test);
    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'pending' })]);

    test.linTo.finish(SEGMENTS);
    test.timers.advance(RETRY_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'transcribed' })]);
    expect(await test.engine.readTranscript(conversation.id)).toHaveLength(SEGMENTS.length);
  });

  it('asks less and less often about a transcription that LinTO goes on with for over an hour, then waits for a sign of life', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    await converse(test, test.device);
    const polls = () => test.linTo.calls.filter((call) => call === POLL).length;

    test.timers.advance(POLL_FOR_MS);
    await test.catchUp();
    await waitThroughTimedTries(test);
    expect(polls()).toBe(1 + TIMED_TRIES);
    test.timers.advance(2 * DAY_MS);
    await test.catchUp();
    expect(polls()).toBe(1 + TIMED_TRIES);

    test.linTo.finish(SEGMENTS);
    await converse(test, test.device);

    expect(test.engine.getState().conversations).toEqual([
      expect.objectContaining({ state: 'pending' }),
      expect.objectContaining({ state: 'transcribed' }),
    ]);
  });

  it('marks a Conversation failed when LinTO cannot transcribe it, without sending its audio again', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    await converse(test, test.device);

    test.linTo.fail();
    await nextPoll(test);
    test.timers.advance(HOUR_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'failed' })]);
    expect(test.linTo.uploads).toHaveLength(1);
  });

  it('marks a Conversation failed when LinTO refuses its audio for good, without sending it again', async () => {
    const test = await transcribing();
    await test.engine.commands.setLinToToken(TOKEN);
    test.linTo.answerNext(UPLOAD, 400, { message: 'Invalid audio file' });

    await converse(test, test.device);
    test.timers.advance(DAY_MS);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'failed' })]);
    expect(test.linTo.calls.filter((call) => call === UPLOAD)).toHaveLength(1);
  });

  it('marks a Conversation failed when its audio file is gone, without calling LinTO for it', async () => {
    const test = await transcribing();
    await converse(test, test.device);
    const [conversation] = test.engine.getState().conversations;
    if (!conversation) throw new Error('No Conversation');
    await test.files.delete(`audio/${conversation.id}.m4a`);

    await test.engine.commands.setLinToToken(TOKEN);
    await test.catchUp();

    expect(test.engine.getState().conversations).toEqual([expect.objectContaining({ state: 'failed' })]);
    expect(test.linTo.calls).toEqual(['GET /api/users/self/']);
  });
});
