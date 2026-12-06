# onnxruntime's native code creates its Java objects (TensorInfo, OnnxTensor, the session's results) through JNI, which
# R8 does not see: without this rule, a release build ends the app at the first voice detection. onnxruntime's own
# rules keep only its telemetry.
-keep class ai.onnxruntime.** { *; }
