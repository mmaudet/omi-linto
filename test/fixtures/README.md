# Test audio

The fake Device sends these Opus frames in the engine tests (`test/fakes/audio.ts`). The repository is public, so test audio holds test speech only, never anyone's own voice.

## speech.opus

About 9 seconds of speech from the LibriVox recording of _The Declaration of Independence_, read by Jim Cadwell (archive.org item `declaration_of_independence_librivox`, file `declaration_of_independence_usa_64kb.mp3`). LibriVox recordings are in the public domain.

The excerpt runs from 0.39 s to 8.34 s of the recording, with 10 ms fades and half a second of digital silence before and after it. Measured on the decoded audio, its speech runs from 0.51 s to 8.44 s.

## silence.opus

One second of digital silence.

## How they were made

Both are encoded the way the Device's firmware encodes its audio (BasedHardware/omi at 799aa28, `omi/firmware/omi/src/lib/core/codec.c` and `config.h`): Opus in its low-delay mode (CELT only), mono, 16 kHz, in frames of 20 ms, with an unconstrained variable bitrate and complexity 3. The bitrate is 30 kbps instead of the firmware's 32 kbps, which keeps every frame within the 160 bytes the firmware allows (`CODEC_OUTPUT_MAX_BYTES`).

```sh
ENC=(-c:a libopus -b:a 30k -vbr on -compression_level 3 -application lowdelay -frame_duration 20 -ar 16000 -ac 1 -map_metadata -1)
ffmpeg -i declaration_of_independence_usa_64kb.mp3 \
  -af "atrim=start=0.39:end=8.34,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=7.94:d=0.01,adelay=500:all=1,apad=pad_dur=0.5" \
  "${ENC[@]}" speech.opus
ffmpeg -f lavfi -i anullsrc=r=16000:cl=mono -t 1 "${ENC[@]}" silence.opus
```
