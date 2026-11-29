import { concat } from './bytes';
import { setDeviceClock, type DeviceClock } from './device-clock';
import type { LinkConnection, Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import type { LostAudioCounter } from './lost-audio';
import {
  advanceCommand,
  infoCommand,
  readCommand,
  readStorageNotice,
  RECORD_BYTES,
  stopCommand,
  STORAGE_CONTROL,
  STORAGE_NOT_READY,
  STORAGE_OK,
  STORAGE_OUT_OF_RANGE,
  STORAGE_SERVICE,
  type StorageInfo,
  type StorageNotice,
} from './omi';
import type { RetrievedAudio } from './retrieved-audio';
import type { RetrievalState } from './state';
import type { Store } from './store';
import type { Timers } from './timers';

/** The records one READ asks for, as many as the official app asks for at a time: 1.2 MB, some 4 minutes of speech. */
const WINDOW_RECORDS = 2_700;
/**
 * The records one READ asks for from a Device that frees records as it sends them: what a disconnection in the middle
 * of a window loses, some 20 seconds of speech at most.
 */
const SELF_FREEING_WINDOW_RECORDS = 270;
/** How long the Retrieval waits for each answer of the Device before it fails. */
const REPLY_TIMEOUT_MS = 10_000;
/**
 * How long the Retrieval waits before it tries again after a failure, and how long it goes on trying while the Device
 * stays connected without keeping a window. The Audio timeline holds Capture's audio until the Retrieval settles, and a
 * Device that stops answering as the wearer walks away is often still connected when the phone gives up waiting for
 * it: the disconnection then comes before the Retrieval settles. Each wait keeps the phone awake.
 */
const RETRY_MS = 5_000;
const RETRY_FOR_MS = 60_000;
/**
 * How long the Retrieval waits before it asks again a Device that is not ready, and how long it goes on asking: each
 * wait keeps the phone awake, and at each question the firmware first waits up to 5 s for its SD card
 * (STORAGE_SD_READY_TIMEOUT_MS in storage.c). The UI asks the user to restart a Device not ready for longer, as one
 * needed after a disconnection in the middle of a transfer (#41).
 */
const NOT_READY_RETRY_MS = 5_000;
const NOT_READY_FOR_MS = 60_000;

/**
 * Retrieval: at each connection, the phone retrieves what the Device kept while they were apart, one window of
 * records after the other. The Device frees a window only once the phone has kept it durably and told it so: a
 * disconnection, or the app's end, makes the next Retrieval start again from the first record not freed. A Device
 * whose firmware predates this custody frees records as it sends them: a disconnection loses the window under way.
 * After a failure, the Retrieval tries again while the Device stays connected, unless it has been failing for
 * RETRY_FOR_MS without keeping a window. Unless the Device disconnects first, the Retrieval settles: `settled` learns
 * when the Retrieval that caught up started, or null if it could not catch up.
 * At each connection, the phone first reads the Device's clock, then sets it to the phone's time, as the official app
 * does, even should it retrieve nothing: the records the Device wrote before keep the time of the clock it had, which
 * the phone corrects by how far behind it found it (device-clock.ts). Each answer to INFO tells `lostAudio` how many
 * records the Device overwrote, and the end of the Retrieval, that it may tell the user.
 */
export function createRetrieval(
  ports: EnginePorts,
  store: Store<RetrievalState>,
  {
    retrievedAudio,
    lostAudio,
    settled,
  }: {
    retrievedAudio: Pick<RetrievedAudio, 'frontier' | 'keep'>;
    lostAudio: Pick<LostAudioCounter, 'revealed' | 'retrievalEnded'>;
    settled: (retrievedAt: number | null) => Promise<void>;
  },
) {
  const { timers, clock, logger } = ports;
  return {
    /** Retrieves the Offline recordings of the Device just connected; the returned function stops when it disconnects. */
    start(connection: LinkConnection): Unsubscribe {
      // The Device recorded until the phone came back: the records it dated by its time since it started are dated from
      // here, however long it then takes to be ready.
      const retrievedAt = clock.now();
      const clockSet = setDeviceClock(ports, connection);
      let replies = createReplies(timers);
      let stopped = false;
      let unsubscribe: Unsubscribe;
      try {
        unsubscribe = connection.subscribe(STORAGE_SERVICE, STORAGE_CONTROL, (value) => replies.push(value));
      } catch (error) {
        logger.write({ level: 'warn', event: 'retrieval.failed', details: { reason: reasonOf(error), retrying: false } });
        void settled(null);
        return () => undefined;
      }

      /**
       * Retrieves once the phone has set the Device's clock, and after a failure tries again every RETRY_MS, for
       * RETRY_FOR_MS at most without keeping a window.
       */
      async function retrieveAgainAfterFailures(): Promise<number | null> {
        const deviceClock: ConnectionClock = { ...(await clockSet) };
        if (stopped) throw new Error('The Device disconnected');
        let failingSince: number | null = null;
        function windowKept() {
          failingSince = null;
        }
        for (;;) {
          try {
            return await retrieve(connection, replies, retrievedAt, deviceClock, windowKept);
          } catch (error) {
            if (stopped) throw error;
            failingSince ??= clock.now();
            const retrying = clock.now() - failingSince < RETRY_FOR_MS;
            store.update(() => null);
            logger.write({ level: 'warn', event: 'retrieval.failed', details: { reason: reasonOf(error), retrying } });
            // The Device may still be sending a window the phone no longer waits for: until the next try, what it sends
            // is no answer to anything.
            replies.close(new Error('The Retrieval failed'));
            connection.write(STORAGE_SERVICE, STORAGE_CONTROL, stopCommand()).catch(() => undefined);
            if (!retrying) throw error;
            await new Promise<void>((resolve) => timers.after(RETRY_MS, resolve));
            if (stopped) throw error;
            replies = createReplies(timers);
          }
        }
      }

      retrieveAgainAfterFailures()
        // Records kept by a Retrieval that caught up as the Device disconnected wait for the next to settle.
        .then(
          (caughtUpFrom) => (stopped ? undefined : settled(caughtUpFrom)),
          () => (stopped ? undefined : settled(null)),
        )
        .finally(() => {
          // Until the next connection, what the Device sends is no answer to anything.
          replies.close(new Error('The Retrieval has ended'));
          return lostAudio.retrievalEnded(retrievedAt);
        });
      return () => {
        stopped = true;
        unsubscribe();
        replies.close(new Error('The Device disconnected'));
        store.update(() => null);
      };
    },
  };

  /**
   * Retrieves the Offline recordings, as the Retrieval that started at `retrievedAt`, and returns when it started if
   * it caught up, or null. `deviceClock` learns where the records written once the phone set the clock start, and
   * `windowKept` of each window kept on the phone's storage.
   */
  async function retrieve(
    connection: LinkConnection,
    replies: Replies,
    retrievedAt: number,
    deviceClock: ConnectionClock,
    windowKept: () => void,
  ): Promise<number | null> {
    async function ask(command: Uint8Array): Promise<StorageNotice> {
      await connection.write(STORAGE_SERVICE, STORAGE_CONTROL, command);
      return replies.next();
    }

    /**
     * Learns from the Device's answer to INFO where the records written once the phone set its clock start, the first
     * time, and how many records it overwrote.
     */
    async function infoReceived(info: StorageInfo): Promise<StorageInfo> {
      // The Device wrote the records from the first INFO's on once the phone had set its clock.
      if (deviceClock.set && deviceClock.clock.setFrom === null) {
        deviceClock.clock = { ...deviceClock.clock, setFrom: info.writeSeq };
      }
      // A firmware whose records the phone cannot read says nothing it can trust.
      if (info.recordBytes !== RECORD_BYTES) return info;
      // The Retrieval goes on without the loss, should the phone fail to keep it.
      await lostAudio.revealed(info.ringId, info.droppedRecords, retrievedAt).catch((error: unknown) => {
        logger.write({ level: 'error', event: 'retrieval.lossNotKept', details: { reason: reasonOf(error) } });
      });
      return info;
    }

    async function askInfo(): Promise<StorageInfo> {
      const reply = await ask(infoCommand());
      if (reply.kind !== 'info') throw unexpected(reply);
      return infoReceived(reply.info);
    }

    /**
     * Asks INFO until the Device is ready to answer it, while the state says that it is not, for NOT_READY_FOR_MS at
     * most: then null, and the state goes on saying so until the Device disconnects.
     */
    async function askInfoWhenReady(): Promise<StorageInfo | null> {
      let notReadySince: number | null = null;
      for (;;) {
        const reply = await ask(infoCommand());
        if (reply.kind === 'info') {
          if (notReadySince !== null) store.update(() => null);
          return infoReceived(reply.info);
        }
        if (!acknowledged(reply, STORAGE_NOT_READY)) throw unexpected(reply);
        if (notReadySince === null) {
          notReadySince = clock.now();
          store.update(() => ({ status: 'notReady' }));
          logger.write({ level: 'warn', event: 'retrieval.notReady' });
        } else if (clock.now() - notReadySince >= NOT_READY_FOR_MS) {
          logger.write({ level: 'warn', event: 'retrieval.stillNotReady' });
          return null;
        }
        await replies.expectNone(NOT_READY_RETRY_MS);
      }
    }

    const info = await askInfoWhenReady();
    if (!info) return null;
    if (info.recordBytes !== RECORD_BYTES) {
      logger.write({ level: 'info', event: 'retrieval.unsupported', details: { recordBytes: info.recordBytes } });
      return null;
    }
    const { ringId } = info;
    const ring = ringId ?? `unnamed-${retrievedAt}`;
    const windowRecords = ringId === null ? SELF_FREEING_WINDOW_RECORDS : WINDOW_RECORDS;

    /** Tells the Device the phone has kept the records before `next`, so that it frees them. */
    async function advance(next: number) {
      const reply = await ask(advanceCommand(ringId, next));
      if (acknowledged(reply, STORAGE_OK)) return;
      // A Device that frees records as it sends them refuses to free them again: it has done so if it keeps none.
      if (acknowledged(reply, STORAGE_OUT_OF_RANGE)) {
        const latest = await askInfo();
        if (latest.ringId === ringId && next <= latest.readSeq) return;
      }
      throw unexpected(reply);
    }

    let next = info.readSeq;
    // Windows kept before the app stopped, or whose acknowledgement the disconnection lost, are the phone's already.
    // Without a ring's name, they could be of a ring erased since, whose numbers start again: the phone never says so.
    const frontier = ringId === null ? null : await retrievedAudio.frontier(ringId);
    if (frontier !== null && frontier > next && frontier <= info.writeSeq) {
      await advance(frontier);
      next = frontier;
    }
    const first = next;
    let last = info.writeSeq;
    logger.write({ level: 'info', event: 'retrieval.started', details: { records: last - first } });
    let percent: number | null = null;
    /** Shows how much the phone has received, `records` from the first, when the percentage changes. */
    function showProgress(records: number) {
      const reached = Math.floor((100 * records) / (last - first));
      if (reached === percent) return;
      percent = reached;
      store.update(() => ({ status: 'retrieving', percent: reached }));
    }

    /** Retrieves and keeps the `count` records from `start`, then has the Device free them. Returns where it stopped. */
    async function retrieveWindow(start: number, count: number): Promise<number> {
      const begin = await ask(readCommand(start, count));
      if (begin.kind !== 'readBegin' || begin.start !== start || begin.count === 0) throw unexpected(begin);
      const parts: Uint8Array[] = [];
      let received = 0;
      for (;;) {
        const reply = await replies.next();
        if (reply.kind === 'data') {
          parts.push(reply.bytes);
          received += reply.bytes.length;
          showProgress(start - first + received / RECORD_BYTES);
          continue;
        }
        const end = start + begin.count;
        if (reply.kind !== 'done' || reply.status !== STORAGE_OK || reply.next !== end) throw unexpected(reply);
        if (received !== begin.count * RECORD_BYTES) throw new Error(`The Device sent ${received} bytes`);
        const window = { ring, start, records: begin.count, retrievedAt, clock: deviceClock.clock };
        await retrievedAudio.keep(window, concat(parts));
        windowKept();
        await advance(end);
        return end;
      }
    }

    for (;;) {
      while (next < last) next = await retrieveWindow(next, Math.min(windowRecords, last - next));
      // The Device writes the record it was filling a second after its last frame: maybe after it was asked.
      const latest = await askInfo();
      if (latest.ringId !== ringId || latest.writeSeq <= next) break;
      last = latest.writeSeq;
    }
    store.update(() => ({ status: 'caughtUp' }));
    logger.write({ level: 'info', event: 'retrieval.caughtUp', details: { records: next - first } });
    return retrievedAt;
  }
}

/**
 * The Device's clock at a connection, as the phone found it, and whether the phone set it: the Retrieval learns from
 * which record on.
 */
interface ConnectionClock {
  clock: DeviceClock;
  readonly set: boolean;
}

/** Whether the Device answered a command with `status`. */
function acknowledged(reply: StorageNotice, status: number): boolean {
  return reply.kind === 'ack' && reply.status === status;
}

/** An answer that is not the one the command calls for. */
function unexpected(reply: StorageNotice): Error {
  const status = 'status' in reply ? ` with status ${reply.status}` : '';
  return new Error(`The Device answered ${reply.kind}${status}`);
}

/** The Device's answers, in the order they come, for the Retrieval to take one at a time. */
function createReplies(timers: Timers) {
  const received: StorageNotice[] = [];
  let waiting: { resolve(reply: StorageNotice | null): void; reject(error: Error): void; cancel(): void } | null = null;
  let closed: Error | null = null;

  /** The next answer, or null if none comes within `ms`; fails once the Device has disconnected. */
  function nextWithin(ms: number): Promise<StorageNotice | null> {
    if (closed) return Promise.reject(closed);
    const reply = received.shift();
    if (reply) return Promise.resolve(reply);
    return new Promise((resolve, reject) => {
      const cancel = timers.after(ms, () => {
        waiting = null;
        resolve(null);
      });
      waiting = { resolve, reject, cancel };
    });
  }

  return {
    push(value: Uint8Array) {
      const reply = readStorageNotice(value);
      if (!reply || closed) return;
      const waiter = waiting;
      if (!waiter) {
        received.push(reply);
        return;
      }
      waiting = null;
      waiter.cancel();
      waiter.resolve(reply);
    },

    /** The next answer, which fails if none comes in time, or once the Device has disconnected. */
    async next(): Promise<StorageNotice> {
      const reply = await nextWithin(REPLY_TIMEOUT_MS);
      if (!reply) throw new Error('The Device did not answer');
      return reply;
    },

    /** Lets `ms` pass, in which the Device, asked nothing, sends nothing; fails if it does, or once it disconnects. */
    async expectNone(ms: number): Promise<void> {
      const reply = await nextWithin(ms);
      if (reply) throw unexpected(reply);
    },

    close(reason: Error) {
      closed = reason;
      received.length = 0;
      const waiter = waiting;
      waiting = null;
      waiter?.cancel();
      waiter?.reject(reason);
    },
  };
}

type Replies = ReturnType<typeof createReplies>;
