cmake_minimum_required(VERSION 3.22.1)
project(OmiLintoAudio C)

include(FetchContent)

# libopus 1.5.2, the version the tests decode with on Node (opus-decoder 0.7.12 builds xiph's v1.5.2), from xiph's
# release. The hash is the one xiph publishes in https://downloads.xiph.org/releases/opus/SHA256SUMS.txt; GitHub serves
# the same file, should xiph's server be down.
FetchContent_Declare(
  opus
  URL https://downloads.xiph.org/releases/opus/opus-1.5.2.tar.gz
      https://github.com/xiph/opus/releases/download/v1.5.2/opus-1.5.2.tar.gz
  URL_HASH SHA256=65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1
)
FetchContent_MakeAvailable(opus)
# The debug app's native code is built without optimization, yet every frame of the Device's audio goes through libopus.
# Release builds keep the optimization they come with.
target_compile_options(opus PRIVATE $<$<CONFIG:Debug>:-O2>)

# What OpusDecoder.kt calls.
add_library(omilinto-opus SHARED src/main/cpp/opus-decoder.c)
target_link_libraries(omilinto-opus PRIVATE opus)
