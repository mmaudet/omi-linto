import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Slider from '@react-native-community/slider';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Body } from './components';
import { useStrings } from './strings';
import { usePalette } from './theme';

/** How far the back and forward buttons move playback, in seconds. */
const SKIP_SECONDS = 10;

/**
 * Plays an audio file with the usual controls: the position, back and forward, play and pause. Each control is
 * labelled for the screen reader, which can also move the position a step at a time.
 */
export function AudioPlayer({ uri }: { uri: string }) {
  const strings = useStrings();
  const player = useAudioPlayer(uri, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  /** Whether a finger holds the position bar: playback moves only once it lets go. */
  const dragging = useRef(false);
  /** Where the finger holds the position bar, in seconds, until playback has moved there. */
  const [held, setHeld] = useState<number | null>(null);

  // At the end, back to the start, ready to play again.
  useEffect(() => {
    if (!status.didJustFinish) return;
    player.pause();
    void player.seekTo(0);
  }, [player, status.didJustFinish]);

  const ready = status.isLoaded && status.duration > 0;
  const duration = status.duration;
  const position = Math.min(held ?? status.currentTime, duration);
  const seek = (seconds: number) => player.seekTo(Math.min(Math.max(seconds, 0), duration));
  const elapsedMs = position * 1000;
  const totalMs = duration * 1000;
  const timeLabel = strings.player.timeLabel(strings.duration.long(elapsedMs), strings.duration.long(totalMs));

  return (
    <View style={styles.player}>
      <PositionBar
        label={strings.player.position}
        valueLabel={timeLabel}
        disabled={!ready}
        duration={ready ? duration : 1}
        position={ready ? position : 0}
        onDragStart={(seconds) => {
          dragging.current = true;
          setHeld(seconds);
        }}
        onChange={(seconds) => {
          // A finger only moves the thumb; the screen reader's steps move playback at once.
          if (dragging.current) setHeld(seconds);
          else void seek(seconds);
        }}
        onDragEnd={(seconds) => {
          dragging.current = false;
          void seek(seconds).finally(() => setHeld(null));
        }}
      />
      <Body muted accessibilityLabel={timeLabel}>
        {strings.player.time(strings.duration.clock(elapsedMs), strings.duration.clock(totalMs))}
      </Body>
      <View style={styles.controls}>
        <IconButton
          icon="replay-10"
          label={strings.player.back}
          disabled={!ready}
          onPress={() => void seek(position - SKIP_SECONDS)}
        />
        <IconButton
          icon={status.playing ? 'pause' : 'play-arrow'}
          label={status.playing ? strings.player.pause : strings.player.play}
          disabled={!ready}
          main
          onPress={() => (status.playing ? player.pause() : player.play())}
        />
        <IconButton
          icon="forward-10"
          label={strings.player.forward}
          disabled={!ready}
          onPress={() => void seek(position + SKIP_SECONDS)}
        />
      </View>
    </View>
  );
}

interface PositionBarProps {
  readonly label: string;
  /** Where playback is, as the screen reader says it. */
  readonly valueLabel: string;
  readonly disabled: boolean;
  /** In seconds, as the three callbacks' values. */
  readonly duration: number;
  readonly position: number;
  readonly onDragStart: (seconds: number) => void;
  /** The position moved: by a finger, or a step at a time by the screen reader. */
  readonly onChange: (seconds: number) => void;
  readonly onDragEnd: (seconds: number) => void;
}

function PositionBar({
  label,
  valueLabel,
  disabled,
  duration,
  position,
  onDragStart,
  onChange,
  onDragEnd,
}: PositionBarProps) {
  const palette = usePalette();
  return (
    <Slider
      accessibilityLabel={label}
      accessibilityValue={{ text: valueLabel }}
      disabled={disabled}
      minimumValue={0}
      maximumValue={duration}
      value={position}
      minimumTrackTintColor={palette.primary}
      maximumTrackTintColor={palette.mutedText}
      thumbTintColor={palette.primary}
      onSlidingStart={onDragStart}
      onValueChange={onChange}
      onSlidingComplete={onDragEnd}
      style={styles.positionBar}
    />
  );
}

interface IconButtonProps {
  readonly icon: keyof typeof MaterialIcons.glyphMap;
  /** What the screen reader says. */
  readonly label: string;
  readonly disabled: boolean;
  /** The main control, larger and filled. */
  readonly main?: boolean;
  readonly onPress: () => void;
}

function IconButton({ icon, label, disabled, main = false, onPress }: IconButtonProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        main ? styles.mainButton : styles.iconButton,
        main && { backgroundColor: palette.primary },
        { opacity: disabled ? 0.6 : pressed ? 0.8 : 1 },
      ]}
    >
      <MaterialIcons name={icon} size={main ? 36 : 32} color={main ? palette.onPrimary : palette.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  player: {
    gap: 8,
  },
  positionBar: {
    width: '100%',
    height: 48,
  },
  controls: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 24,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
