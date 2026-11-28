/**
 * Where the app stands with one of Android's runtime permissions. After two refusals Android stops asking and
 * answers for the user.
 */
export type FakeAccess = 'granted' | 'notAsked' | 'denied' | 'blocked';

/** One of Android's runtime permissions, as the user allows or refuses it in the system's dialog or settings. */
export class FakePermission {
  private access: FakeAccess;
  private answer: 'allow' | 'deny' = 'allow';

  constructor(access: FakeAccess) {
    this.access = access;
  }

  get granted(): boolean {
    return this.access === 'granted';
  }

  /** What the user will tap in the system's permission dialog. */
  userWillAnswer(answer: 'allow' | 'deny'): void {
    this.answer = answer;
  }

  /** The user allows it for the app in the phone's settings, away from the app. */
  allowInSettings(): void {
    this.access = 'granted';
  }

  /** The user takes it back from the app in the phone's settings; Android will ask again. */
  revokeInSettings(): void {
    this.access = 'denied';
  }

  /** Android only tells whether the permission is granted, not whether it would still ask the user. */
  async check(): Promise<'granted' | 'notGranted'> {
    await Promise.resolve();
    return this.granted ? 'granted' : 'notGranted';
  }

  /** Shows the system's permission dialog, unless Android has stopped asking and answers alone. */
  async request(): Promise<'granted' | 'notGranted' | 'blocked'> {
    await Promise.resolve();
    if (this.access === 'granted' || this.access === 'blocked') return this.access;
    if (this.answer === 'allow') {
      this.access = 'granted';
      return 'granted';
    }
    this.access = this.access === 'denied' ? 'blocked' : 'denied';
    return this.access === 'blocked' ? 'blocked' : 'notGranted';
  }
}
