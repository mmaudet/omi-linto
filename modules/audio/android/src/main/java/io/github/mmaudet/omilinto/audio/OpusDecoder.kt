package io.github.mmaudet.omilinto.audio

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaFormat
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** The Device's audio: Opus, mono, in frames of 20 ms, recorded at 16 kHz. */
private const val SAMPLE_RATE = 16_000
private const val FRAME_US = 20_000L
/** MediaCodec's Opus decoder (c2.android.opus.decoder) always works at 48 kHz. */
private const val DECODER_RATE = 48_000
/** Generous: on a Pixel 10 Pro Fold, a frame took 18.5 ms at worst from input to output (measured for issue #6). */
private const val TIMEOUT_US = 500_000L

/**
 * Decodes the Device's Opus frames one at a time with the phone's MediaCodec, and returns them at 16 kHz. libopus
 * makes 16 kHz audio from its 48 kHz output by keeping one sample in three, so this does the same, which keeps the
 * samples those that the tests' libopus decodes at 16 kHz: 68.6 dB apart, the 16-bit rounding of MediaCodec's output,
 * on the speech fixture decoded on a Pixel 10 Pro Fold (measured for issue #6).
 */
internal class OpusDecoder : AutoCloseable {
  private val codec = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
  private val info = MediaCodec.BufferInfo()
  /** How many output samples make one at 16 kHz. */
  private var decimation = DECODER_RATE / SAMPLE_RATE
  private var frames = 0L

  init {
    val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, DECODER_RATE, 1)
    format.setInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
    format.setByteBuffer("csd-0", identificationHeader())
    // The pre-skip and the seek pre-roll, in nanoseconds: nothing to skip, as on Node, and Opus's usual 80 ms,
    // which never applies since the stream is never sought.
    format.setByteBuffer("csd-1", nanoseconds(0))
    format.setByteBuffer("csd-2", nanoseconds(80_000_000))
    codec.configure(format, null, null, 0)
    codec.start()
  }

  /** The frame's samples at 16 kHz, as 32-bit floats between -1 and 1 in the phone's byte order. */
  fun decode(frame: ByteArray): ByteArray {
    val input = codec.dequeueInputBuffer(TIMEOUT_US)
    check(input >= 0) { "MediaCodec has no input buffer free" }
    codec.getInputBuffer(input)!!.apply {
      clear()
      put(frame)
    }
    val time = frames++ * FRAME_US
    codec.queueInputBuffer(input, 0, frame.size, time, 0)
    val samples = ByteArrayOutputStream()
    while (true) {
      val output = codec.dequeueOutputBuffer(info, TIMEOUT_US)
      when {
        output == MediaCodec.INFO_TRY_AGAIN_LATER -> error("MediaCodec decoded nothing in ${TIMEOUT_US / 1000} ms")
        output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> decimation = decimationOf(codec.outputFormat)
        output >= 0 -> {
          samples.write(decimate(codec.getOutputBuffer(output)!!))
          codec.releaseOutputBuffer(output, false)
          if (info.presentationTimeUs >= time) return samples.toByteArray()
        }
      }
    }
  }

  override fun close() {
    codec.release()
  }

  /** The 16-bit samples of an output buffer, one in `decimation`, as 32-bit floats. */
  private fun decimate(pcm: ByteBuffer): ByteArray {
    pcm.position(info.offset)
    pcm.limit(info.offset + info.size)
    val shorts = pcm.order(ByteOrder.nativeOrder()).asShortBuffer()
    val kept = (shorts.remaining() + decimation - 1) / decimation
    val floats = ByteBuffer.allocate(kept * Float.SIZE_BYTES).order(ByteOrder.nativeOrder())
    for (n in 0 until kept) floats.putFloat(shorts.get(n * decimation) / 32_768f)
    return floats.array()
  }
}

/** How many output samples make one at 16 kHz, from the format MediaCodec announces. */
private fun decimationOf(format: MediaFormat): Int {
  val rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
  val channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
  check(rate % SAMPLE_RATE == 0 && channels == 1) { "MediaCodec decodes to $channels channels at $rate Hz" }
  if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
    val encoding = format.getInteger(MediaFormat.KEY_PCM_ENCODING)
    check(encoding == AudioFormat.ENCODING_PCM_16BIT) { "MediaCodec decodes to PCM encoding $encoding" }
  }
  return rate / SAMPLE_RATE
}

/** Opus's identification header (RFC 7845, section 5.1) for the Device's stream. */
private fun identificationHeader(): ByteBuffer =
  ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN).apply {
    put("OpusHead".toByteArray(Charsets.US_ASCII))
    put(1.toByte()) // version
    put(1.toByte()) // channels
    putShort(0.toShort()) // pre-skip
    putInt(SAMPLE_RATE) // the rate the Device recorded at
    putShort(0.toShort()) // output gain
    put(0.toByte()) // channel mapping family: mono
    flip()
  }

private fun nanoseconds(value: Long): ByteBuffer =
  ByteBuffer.allocate(Long.SIZE_BYTES).order(ByteOrder.nativeOrder()).apply {
    putLong(value)
    flip()
  }
