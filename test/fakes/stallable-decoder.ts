import type { OpusDecoder } from '../../src/engine';

/**
 * The phone's Opus decoding, which a test can stall: the decodes asked meanwhile wait, in order, until it resumes, as
 * a phone that catches up with a night's audio takes long to decode it. The stalled decodes are not pending work: the
 * harness waits for everything else.
 */
export class StallableDecoder implements OpusDecoder {
  private stall: { readonly over: Promise<void>; readonly end: () => void } | null = null;

  constructor(private readonly decoder: OpusDecoder) {}

  async decode(frame: Uint8Array): Promise<Float32Array> {
    while (this.stall) await this.stall.over;
    return this.decoder.decode(frame);
  }

  stallDecoding(): void {
    if (this.stall) return;
    let end = () => {};
    const over = new Promise<void>((resolve) => {
      end = resolve;
    });
    this.stall = { over, end };
  }

  resumeDecoding(): void {
    this.stall?.end();
    this.stall = null;
  }
}
