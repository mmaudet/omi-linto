import { useLocalSearchParams } from 'expo-router';

import { AudioPlayer } from '@/ui/audio-player';
import { Body, Heading, Screen } from '@/ui/components';
import { durationAndState, startedAt } from '@/ui/duration-and-state';
import { useEngineState } from '@/ui/engine';
import { useDateTimeFormatter, useStrings } from '@/ui/strings';
import { Transcript } from '@/ui/transcript';

/**
 * A Conversation: when it started, how long it lasts, where it stands, and its audio and Transcript once it is closed.
 */
export default function ConversationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { conversations } = useEngineState();
  const strings = useStrings();
  const formatDateTime = useDateTimeFormatter();
  const conversation = conversations.find((candidate) => String(candidate.id) === id);
  if (!conversation) {
    return (
      <Screen>
        <Body>{strings.conversation.missing}</Body>
      </Screen>
    );
  }
  const details = durationAndState(conversation, strings);
  return (
    <Screen>
      <Heading>{startedAt(conversation, formatDateTime(conversation.startedAt), strings)}</Heading>
      <Body muted accessibilityLabel={details.label}>
        {details.text}
      </Body>
      {conversation.approximateDate && <Body muted>{strings.conversation.approximateExplanation}</Body>}
      {conversation.call && <Body muted>{strings.conversation.callExplanation}</Body>}
      {conversation.audioUri ? (
        <AudioPlayer uri={conversation.audioUri} />
      ) : (
        <Body muted>
          {conversation.state === 'inProgress' ? strings.conversation.audioOnceClosed : strings.conversation.noAudio}
        </Body>
      )}
      <Transcript conversation={conversation} />
    </Screen>
  );
}
