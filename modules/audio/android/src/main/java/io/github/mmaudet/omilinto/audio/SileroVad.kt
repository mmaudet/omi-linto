package io.github.mmaudet.omilinto.audio

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/**
 * One step of Silero VAD through ONNX Runtime: the probability that a window holds speech, and the model's next
 * state. The engine keeps the state between steps; this keeps only the session.
 */
internal class SileroVad(model: ByteArray) : AutoCloseable {
  private val environment = OrtEnvironment.getEnvironment()
  // One thread, as in the tests: the model is tiny, and with the defaults ONNX Runtime's thread pool kept about two
  // cores busy while the Device sent audio (#46).
  private val session = OrtSession.SessionOptions().use { options ->
    options.setIntraOpNumThreads(1)
    options.setInterOpNumThreads(1)
    environment.createSession(model, options)
  }
  private val sampleRate = OnnxTensor.createTensor(environment, 16_000L)

  /**
   * Takes the window (with the previous window's last samples first) and the state, as 32-bit floats in the phone's
   * byte order. Returns the probability followed by the next state, in the same form.
   */
  fun predict(input: ByteArray, state: ByteArray): ByteArray {
    val window = floats(input)
    OnnxTensor.createTensor(environment, window, longArrayOf(1, window.remaining().toLong())).use { inputTensor ->
      OnnxTensor.createTensor(environment, floats(state), STATE_SHAPE).use { stateTensor ->
        val inputs = mapOf("input" to inputTensor, "state" to stateTensor, "sr" to sampleRate)
        session.run(inputs).use { outputs ->
          val probability = (outputs.get("output").get() as OnnxTensor).floatBuffer.get(0)
          val next = (outputs.get("stateN").get() as OnnxTensor).floatBuffer
          val result = ByteBuffer.allocate((1 + next.remaining()) * Float.SIZE_BYTES).order(ByteOrder.nativeOrder())
          result.putFloat(probability)
          while (next.hasRemaining()) result.putFloat(next.get())
          return result.array()
        }
      }
    }
  }

  override fun close() {
    sampleRate.close()
    session.close()
  }

  companion object {
    /** The model file, bundled from modules/audio/models (see its README). */
    const val MODEL_ASSET = "silero_vad.onnx"
    private val STATE_SHAPE = longArrayOf(2, 1, 128)

    private fun floats(bytes: ByteArray): FloatBuffer =
      ByteBuffer.wrap(bytes).order(ByteOrder.nativeOrder()).asFloatBuffer()
  }
}
