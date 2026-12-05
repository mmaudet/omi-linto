import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Conversation, Segment } from '@/engine';

import { Body, Heading, Problem } from './components';
import { useEngine, useEngineState } from './engine';
import { useStrings, type Strings } from './strings';

/**
 * The Transcript of a closed Conversation with audio, Segment by Segment with its Speaker and when it starts and ends
 * in the audio, or where its transcription stands. Nothing for a Conversation that LinTO never gets.
 */
export function Transcript({ conversation }: { conversation: Conversation }) {
  const engine = useEngine();
  const transcription = useEngineState((state) => state.transcription);
  const strings = useStrings();
  const [segments, setSegments] = useState<readonly Segment[] | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const transcribed = conversation.state === 'transcribed';

  useEffect(() => {
    if (!transcribed) return;
    let shown = true;
    async function readSegments() {
      try {
        const transcript = await engine.readTranscript(conversation.id);
        if (shown) setSegments(transcript);
      } catch {
        if (shown) setUnreadable(true);
      }
    }
    void readSegments();
    return () => {
      shown = false;
    };
  }, [engine, conversation.id, transcribed]);

  if (conversation.state === 'inProgress' || conversation.audioUri === null) return null;
  const text = strings.conversation;
  let content;
  if (conversation.state === 'pending') {
    content = (
      <Body muted>{transcription.token === 'kept' ? text.transcriptPending : text.transcriptNeedsToken}</Body>
    );
  } else if (conversation.state === 'failed') {
    content = <Body muted>{text.transcriptFailed}</Body>;
  } else if (unreadable) {
    content = <Problem>{text.transcriptUnreadable}</Problem>;
  } else if (segments?.length === 0) {
    content = <Body muted>{text.transcriptEmpty}</Body>;
  } else {
    content = segments?.map((segment, index) => (
      <SegmentView key={index} segment={segment} strings={strings} />
    ));
  }
  return (
    <>
      <Heading>{text.transcript}</Heading>
      {content}
    </>
  );
}

/** A Segment: its Speaker, start and end, then its text, read by the screen reader as one sentence. */
function SegmentView({ segment, strings }: { segment: Segment; strings: Strings }) {
  const { conversation, duration } = strings;
  const speaker = conversation.speaker(segment.speaker);
  return (
    <View
      accessible
      accessibilityLabel={conversation.segmentLabel(
        speaker,
        duration.long(segment.startMs),
        duration.long(segment.endMs),
        segment.text,
      )}
      style={styles.segment}
    >
      <Body muted>
        {conversation.segment(speaker, duration.clock(segment.startMs), duration.clock(segment.endMs))}
      </Body>
      <Body>{segment.text}</Body>
    </View>
  );
}

const styles = StyleSheet.create({
  segment: {
    gap: 2,
  },
});
