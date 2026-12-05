package io.github.mmaudet.omilinto.audio

/** The Device's audio: Opus, mono, recorded at 16 kHz. */
private const val SAMPLE_RATE = 16_000

/**
 * Decodes the Device's Opus frames one at a time with libopus, built into the app from xiph's release (CMakeLists.txt):
 * the version the tests decode with on Node, at the same 16 kHz, so that the phone gets the tests' samples.
 */
internal class OpusDecoder : AutoCloseable {
  private var decoder = opusDecoderCreate(SAMPLE_RATE)

  /** The frame's samples at 16 kHz, as 32-bit floats in the phone's byte order, full scale at ±1. */
  fun decode(frame: ByteArray): ByteArray = opusDecodeFloat(decoder, frame)

  override fun close() {
    opusDecoderDestroy(decoder)
    decoder = 0
  }

  // src/main/cpp/opus-decoder.c
  private external fun opusDecoderCreate(rate: Int): Long

  private external fun opusDecodeFloat(decoder: Long, frame: ByteArray): ByteArray

  private external fun opusDecoderDestroy(decoder: Long)

  private companion object {
    init {
      System.loadLibrary("omilinto-opus")
    }
  }
}
