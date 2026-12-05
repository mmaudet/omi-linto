package io.github.mmaudet.omilinto.audio

/**
 * Decodes the Device's Opus frames one at a time with libopus, built into the app from xiph's release (CMakeLists.txt):
 * the version the tests decode with on Node, at the same 16 kHz, so that the phone gets the tests' samples.
 */
internal class OpusDecoder : AutoCloseable {
  /** libopus's decoder, as the address src/main/cpp/opus-decoder.c gives. */
  private var handle = opusDecoderCreate()

  /** The frame's samples at 16 kHz, as 32-bit floats in the phone's byte order, full scale at ±1. */
  fun decode(frame: ByteArray): ByteArray = opusDecodeFloat(handle, frame)

  override fun close() {
    opusDecoderDestroy(handle)
    handle = 0
  }

  // src/main/cpp/opus-decoder.c, which knows the Device's audio: mono at 16 kHz.
  private external fun opusDecoderCreate(): Long

  private external fun opusDecodeFloat(handle: Long, frame: ByteArray): ByteArray

  private external fun opusDecoderDestroy(handle: Long)

  private companion object {
    init {
      System.loadLibrary("omilinto-opus")
    }
  }
}
