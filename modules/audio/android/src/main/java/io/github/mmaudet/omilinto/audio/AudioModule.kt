package io.github.mmaudet.omilinto.audio

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The phone's audio for the engine: the Device's Opus frames decoded by MediaCodec, and speech found by Silero VAD
 * through ONNX Runtime. Samples cross to JavaScript as the bytes of 32-bit floats, in the phone's byte order.
 */
class AudioModule : Module() {
  private var decoder: OpusDecoder? = null
  private var vad: SileroVad? = null

  override fun definition() = ModuleDefinition {
    Name("OmiLintoAudio")

    AsyncFunction("decodeOpus") { frame: ByteArray -> decode(frame) }

    AsyncFunction("predictVoiceActivity") { input: ByteArray, state: ByteArray -> predict(input, state) }

    OnDestroy { release() }
  }

  @Synchronized
  private fun decode(frame: ByteArray): ByteArray {
    val current = decoder ?: OpusDecoder().also { decoder = it }
    try {
      return current.decode(frame)
    } catch (error: Exception) {
      // A codec that failed may stay in error: the next frame gets a new one.
      current.close()
      decoder = null
      throw error
    }
  }

  @Synchronized
  private fun predict(input: ByteArray, state: ByteArray): ByteArray {
    val model = vad ?: SileroVad(readModel()).also { vad = it }
    return model.predict(input, state)
  }

  private fun readModel(): ByteArray {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    return context.assets.open(SileroVad.MODEL_ASSET).use { it.readBytes() }
  }

  @Synchronized
  private fun release() {
    decoder?.close()
    decoder = null
    vad?.close()
    vad = null
  }
}
