package io.github.mmaudet.omilinto.audio

import android.os.Trace
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The phone's audio for the engine: the Device's Opus frames decoded by libopus, and speech found by Silero VAD
 * through ONNX Runtime. Samples cross to JavaScript as the bytes of 32-bit floats, in the phone's byte order.
 */
class AudioModule : Module() {
  // A lock each, which keeps a release from freeing the native object in the middle of a call: decoding runs on the
  // JavaScript thread and speech detection on the modules' thread, and neither waits for the other (#49).
  private val decoding = Any()
  private val detecting = Any()
  private var decoder: OpusDecoder? = null
  private var vad: SileroVad? = null

  override fun definition() = ModuleDefinition {
    Name("OmiLintoAudio")

    // Synchronous, on the JavaScript thread: no trip to the modules' shared thread and back for each frame (#49).
    Function("decodeOpus") { frame: ByteArray -> decode(frame) }

    AsyncFunction("predictVoiceActivity") { input: ByteArray, state: ByteArray -> predict(input, state) }

    OnDestroy { release() }
  }

  private fun decode(frame: ByteArray): ByteArray = synchronized(decoding) {
    val current = decoder ?: OpusDecoder().also { decoder = it }
    // A section per frame, which a system trace counts and times (Perfetto, with the app in atrace_apps).
    Trace.beginSection("decodeOpus")
    try {
      current.decode(frame)
    } catch (error: Exception) {
      // The next frame starts from a new decoder.
      current.close()
      decoder = null
      throw error
    } finally {
      Trace.endSection()
    }
  }

  private fun predict(input: ByteArray, state: ByteArray): ByteArray = synchronized(detecting) {
    val model = vad ?: SileroVad(readModel()).also { vad = it }
    model.predict(input, state)
  }

  private fun readModel(): ByteArray {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    return context.assets.open(SileroVad.MODEL_ASSET).use { it.readBytes() }
  }

  private fun release() {
    synchronized(decoding) {
      decoder?.close()
      decoder = null
    }
    synchronized(detecting) {
      vad?.close()
      vad = null
    }
  }
}
