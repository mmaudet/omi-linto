// The native side of OpusDecoder.kt: a libopus decoder per instance, which decodes one frame per call.
#include <jni.h>
#include <stdint.h>
#include <stdio.h>

#include <opus.h>

// The Device's audio: Opus, mono, recorded at 16 kHz.
#define SAMPLE_RATE 16000
// The longest frame Opus allows, 120 ms, at that rate.
#define MAX_SAMPLES (SAMPLE_RATE * 120 / 1000)

static void throw_opus_error(JNIEnv *env, const char *what, int error) {
  char message[128];
  snprintf(message, sizeof message, "libopus could not %s: %s", what, opus_strerror(error));
  jclass type = (*env)->FindClass(env, "java/lang/IllegalStateException");
  if (type != NULL) (*env)->ThrowNew(env, type, message);
}

JNIEXPORT jlong JNICALL
Java_io_github_mmaudet_omilinto_audio_OpusDecoder_opusDecoderCreate(JNIEnv *env, jobject self) {
  int error;
  OpusDecoder *decoder = opus_decoder_create(SAMPLE_RATE, 1, &error);
  if (error != OPUS_OK) {
    throw_opus_error(env, "create a decoder", error);
    return 0;
  }
  return (jlong)(intptr_t)decoder;
}

// The frame's samples, as the bytes of 32-bit floats in the phone's byte order.
JNIEXPORT jbyteArray JNICALL
Java_io_github_mmaudet_omilinto_audio_OpusDecoder_opusDecodeFloat(JNIEnv *env, jobject self, jlong decoder,
                                                                 jbyteArray frame) {
  float samples[MAX_SAMPLES];
  jsize length = (*env)->GetArrayLength(env, frame);
  jbyte *bytes = (*env)->GetByteArrayElements(env, frame, NULL);
  if (bytes == NULL) return NULL;
  int count = opus_decode_float((OpusDecoder *)(intptr_t)decoder, (const unsigned char *)bytes, length, samples,
                                MAX_SAMPLES, 0);
  (*env)->ReleaseByteArrayElements(env, frame, bytes, JNI_ABORT);
  if (count < 0) {
    throw_opus_error(env, "decode the frame", count);
    return NULL;
  }
  jsize size = count * (jsize)sizeof(float);
  jbyteArray result = (*env)->NewByteArray(env, size);
  if (result != NULL) (*env)->SetByteArrayRegion(env, result, 0, size, (const jbyte *)samples);
  return result;
}

JNIEXPORT void JNICALL
Java_io_github_mmaudet_omilinto_audio_OpusDecoder_opusDecoderDestroy(JNIEnv *env, jobject self, jlong decoder) {
  opus_decoder_destroy((OpusDecoder *)(intptr_t)decoder);
}
