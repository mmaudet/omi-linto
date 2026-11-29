import type { LinkConnection } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { clockTimeValue, decodeClockTime, TIME_READ, TIME_SERVICE, TIME_WRITE } from './omi';

/**
 * The Device's clock: the phone sets it at every connection, and dates by it the records the Device wrote while they
 * were apart. Its firmware keeps the time the phone last set, and starts its clock from it again when it restarts
 * (init_rtc in its rtc.c): after a restart, its clock runs behind by the time between that setting and the restart.
 * The phone learns by how much when it reads the clock at the next connection, before it sets it.
 */

/** The Device's clock as the phone found it and set it at a connection. */
export interface DeviceClock {
  /**
   * How far it ran behind the phone's clock, in milliseconds, negative if it ran ahead: null if the phone could not
   * read it, or it was not set.
   */
  readonly behindMs: number | null;
  /** The first record the Device wrote once the phone had set it, as a sequence number: null if the phone could not. */
  readonly setFrom: number | null;
  /**
   * When the phone had set it last, at an earlier connection, in milliseconds since the Unix epoch: null if it never
   * had. A Device that restarts sets its clock back to that time.
   */
  readonly previousSetAt: number | null;
}

/** What the phone did with the Device's clock at a connection. */
export interface ClockSetting {
  /** The clock as the phone found it. The Retrieval learns `setFrom` from the Device's first answer to INFO. */
  readonly clock: DeviceClock;
  /** Whether the phone set it. */
  readonly set: boolean;
}

/** Where the phone keeps when it last set the Device's clock, in the settings table. */
const CLOCK_SET_KEY = 'deviceClockSetAt';

/**
 * Reads how far the Device's clock runs behind the phone's, then sets it to the phone's time, and keeps when. A Device
 * whose firmware has no time service keeps its clock as it is.
 */
export async function setDeviceClock(
  { database, clock, logger }: EnginePorts,
  connection: LinkConnection,
): Promise<ClockSetting> {
  let behindMs: number | null = null;
  let previousSetAt: number | null = null;
  let set = false;
  try {
    const [row] = await database.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', [CLOCK_SET_KEY]);
    const value = row ? (JSON.parse(row.value) as unknown) : null;
    previousSetAt = typeof value === 'number' ? value : null;
    const time = decodeClockTime(await connection.read(TIME_SERVICE, TIME_READ));
    behindMs = time === null ? null : clock.now() - time;
  } catch (error) {
    logger.write({ level: 'warn', event: 'retrieval.clockUnread', details: { reason: reasonOf(error) } });
  }
  try {
    const setAt = clock.now();
    await connection.write(TIME_SERVICE, TIME_WRITE, clockTimeValue(setAt));
    set = true;
    await database.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
      CLOCK_SET_KEY,
      JSON.stringify(setAt),
    ]);
  } catch (error) {
    logger.write({ level: 'warn', event: 'retrieval.clockNotSet', details: { reason: reasonOf(error) } });
  }
  logger.write({ level: 'info', event: 'retrieval.clock', details: { behindMs, set } });
  return { clock: { behindMs, setFrom: null, previousSetAt }, set };
}

/** A time in whole seconds lies somewhere in its second: its middle errs least. */
const HALF_SECOND_MS = 500;
/**
 * How far the Device's clock may be off before the phone corrects the times it gave, and how far a record's time may
 * be ahead of the Retrieval before the phone doubts it. The Device's clock drifts by seconds a day.
 */
const DRIFT_TOLERANCE_MS = 60_000;
/** The Device takes its clock's time for a record only from this time on (OMI_TS_MIN_UTC in its custody.h). */
const EARLIEST_CLOCK_TIME = 1_700_000_000_000;
/**
 * How far a record may run into the next before the phone doubts its time: the Audio feed counts through audio whose
 * time is off by up to its MAX_DRIFT_MS.
 */
const OVERLAP_TOLERANCE_MS = 2_000;

/** A record's time as the Device wrote it, with what dating it takes. */
export interface Stamp {
  /** The clock as the phone found it at the connection of the Retrieval that brought the record. */
  readonly clock: DeviceClock;
  /** When that Retrieval started, in milliseconds since the Unix epoch. */
  readonly retrievedAt: number;
  /** The record's sequence number. */
  readonly seq: number;
  /** In milliseconds since the Unix epoch, or since the Device started (`sinceStart`), in whole seconds. */
  readonly writtenAt: number;
  readonly sinceStart: boolean;
  /** How long its audio lasts. */
  readonly durationMs: number;
}

/** About when a record's last frame ended, in milliseconds since the Unix epoch, and whether that is an estimate. */
export interface RecordDate {
  readonly end: number;
  readonly approximate: boolean;
}

/** A time the phone takes for a record, and whether it is an estimate. */
interface KnownTime {
  readonly time: number;
  readonly approximate: boolean;
}

/**
 * When the records of `stamps`, in the order the Device wrote them, ended, by the times it wrote. Each record ends
 * before the next starts: the phone doubts a time that does not. It estimates the times it cannot trust or correct:
 * the Device recorded those records just before the audio that comes next, or, for the last ones, before the phone came
 * back for them; as far apart as their times, while they are of one clock, or else one after the other. Silences in
 * between and before make the estimates late.
 */
export function datesOf(stamps: readonly Stamp[]): RecordDate[] {
  const known = byRetrieval(stamps).flatMap(knownTimesOfRetrieval);
  const dates: RecordDate[] = [];
  let next: { stamp: Stamp; date: RecordDate } | null = null;
  for (let index = stamps.length - 1; index >= 0; index--) {
    const stamp = stamps[index];
    if (!stamp) continue;
    const time = known[index];
    let date: RecordDate;
    if (time) {
      const end = time.time + HALF_SECOND_MS;
      const latest = next ? next.date.end - next.stamp.durationMs : end;
      date = end > latest + OVERLAP_TOLERANCE_MS ? { end: latest, approximate: true } : { ...time, end };
    } else {
      let end = stamp.retrievedAt;
      if (next) {
        const oneClock =
          next.date.approximate &&
          next.stamp.sinceStart === stamp.sinceStart &&
          next.stamp.writtenAt >= stamp.writtenAt;
        end = Math.min(end, next.date.end - (oneClock ? next.stamp.writtenAt - stamp.writtenAt : next.stamp.durationMs));
      }
      date = { end, approximate: true };
    }
    dates[index] = date;
    next = { stamp, date };
  }
  return dates;
}

/** The stamps of each Retrieval, which come together, in the order the Retrievals started. */
function byRetrieval(stamps: readonly Stamp[]): Stamp[][] {
  const retrievals: Stamp[][] = [];
  for (const stamp of stamps) {
    const last = retrievals.at(-1);
    if (last?.[0]?.retrievedAt === stamp.retrievedAt) last.push(stamp);
    else retrievals.push([stamp]);
  }
  return retrievals;
}

/**
 * The times the phone takes for the records of one Retrieval, or undefined where it takes none. The Device wrote each
 * time as its clock then said, which may be wrong:
 * - Its clock was not set: it wrote its time since it started.
 * - It restarted since the phone last set its clock: its clock went back to that time, and ran behind since. The times
 *   written since the restart are moved forward by how far behind the phone found the clock. The restart shows where
 *   the times go back, which they do only then: the times written before are right, as are those from before the phone
 *   last set the clock, which no restart since took back. Should the phone never have set the clock, it cannot tell
 *   whether the Device restarted before the first of them too: their times are then estimates.
 * - It restarted, but the times do not go back, as when it recorded nothing before: the clock restarted at the time
 *   the phone last set plus how far behind it found the clock, so a time past that was written since. The phone moves
 *   the times before forward too, as estimates.
 * - It restarted more than once: the times between the restarts are behind by an unknown time.
 * - The phone could not read its clock, and its times are ahead of the phone's.
 * A restart before the first that shows, which the Device recorded nothing before, does not show: the times between
 * the two are then behind, though the phone takes them as written.
 */
function knownTimesOfRetrieval(stamps: readonly Stamp[]): (KnownTime | undefined)[] {
  const [first] = stamps;
  if (!first) return [];
  const { clock, retrievedAt } = first;
  const { behindMs, setFrom, previousSetAt } = clock;
  const afterSet = (stamp: Stamp) => setFrom !== null && stamp.seq >= setFrom;
  // The Device takes the whole seconds the phone sets, and goes back to them when it restarts.
  const previousSet = previousSetAt === null ? null : Math.floor(previousSetAt / 1000) * 1000;
  const beforePreviousSet = (stamp: Stamp) =>
    !stamp.sinceStart && previousSet !== null && stamp.writtenAt < previousSet;
  /** Whether the phone takes the record's time as the Device wrote it, whatever happened since. */
  const asWritten = (stamp: Stamp) => afterSet(stamp) || beforePreviousSet(stamp);
  const plausible = (time: number) =>
    time >= EARLIEST_CLOCK_TIME && time <= retrievedAt + DRIFT_TOLERANCE_MS ? time : undefined;
  const known = (time: number | undefined, approximate: boolean) =>
    time === undefined ? undefined : { time, approximate };
  /** How far the phone moves forward the times written since the clock went back, if it did. */
  const correctionMs = behindMs !== null && Math.abs(behindMs) > DRIFT_TOLERANCE_MS ? behindMs : 0;
  /** The time of a record written before the phone set the clock, by the clock the phone read. */
  function corrected(stamp: Stamp): number | undefined {
    const time = plausible(stamp.writtenAt + correctionMs);
    if (time !== undefined || correctionMs === 0) return time;
    // The record the Device was filling, which it wrote just after the phone set its clock, before the phone asked
    // what it keeps.
    return Math.abs(stamp.writtenAt - retrievedAt) <= DRIFT_TOLERANCE_MS ? stamp.writtenAt : undefined;
  }

  // Where the clock restarted among the records written between the phone's last two settings of the clock: it went
  // back, or changed kind.
  const restarts: number[] = [];
  let previous: Stamp | null = null;
  for (const [index, stamp] of stamps.entries()) {
    if (asWritten(stamp)) continue;
    if (previous && (previous.sinceStart !== stamp.sinceStart || stamp.writtenAt < previous.writtenAt)) {
      restarts.push(index);
    }
    previous = stamp;
  }
  const firstRestart = restarts[0] ?? stamps.length;
  const lastRestart = restarts.at(-1) ?? 0;
  // The clock's time when it last restarted, which no time written before reaches, give or take its drift.
  const restartedAt = previousSet === null ? null : previousSet + correctionMs + DRIFT_TOLERANCE_MS;

  return stamps.map((stamp, index) => {
    if (stamp.sinceStart) return undefined;
    if (asWritten(stamp)) return known(plausible(stamp.writtenAt), false);
    if (restarts.length === 0) {
      if (correctionMs === 0) return known(plausible(stamp.writtenAt), false);
      return known(corrected(stamp), restartedAt === null || stamp.writtenAt < restartedAt);
    }
    // Before the first restart, the clock the phone last set dated them.
    if (index < firstRestart) return known(plausible(stamp.writtenAt), previousSet === null);
    // Since the last restart, the clock the phone read; between restarts, a clock behind by an unknown time.
    if (index >= lastRestart && behindMs !== null) return known(corrected(stamp), false);
    return undefined;
  });
}
