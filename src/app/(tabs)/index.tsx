import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Conversation, EngineCommands } from '@/engine';
import { Body, Button, Card, Heading, Screen } from '@/ui/components';
import { durationAndState, startedAt as startedAtText } from '@/ui/duration-and-state';
import { useEngine, useEngineState } from '@/ui/engine';
import { useDateTimeFormatter, useStrings, type Strings } from '@/ui/strings';
import { usePalette } from '@/ui/theme';

export default function ConversationsScreen() {
  const conversations = useEngineState((state) => state.conversations);
  const { commands } = useEngine();
  const strings = useStrings();
  const formatDateTime = useDateTimeFormatter();
  // Newest first: the Conversation in progress, whose duration changes each second, is the latest.
  const [latest, ...earlier] = conversations;
  return (
    <Screen>
      {latest ? (
        <>
          <ConversationCard
            key={latest.id}
            conversation={latest}
            commands={commands}
            strings={strings}
            formatDateTime={formatDateTime}
          />
          <EarlierConversations
            conversations={earlier}
            commands={commands}
            strings={strings}
            formatDateTime={formatDateTime}
          />
        </>
      ) : (
        <>
          <Heading>{strings.conversations.empty}</Heading>
          <Body muted>{strings.conversations.emptyHint}</Body>
        </>
      )}
    </Screen>
  );
}

interface Props {
  readonly conversation: Conversation;
  readonly commands: EngineCommands;
  readonly strings: Strings;
  readonly formatDateTime: (ms: number) => string;
}

/**
 * One Conversation: when it started, how long it lasts and where it stands. Tapping it opens its screen; the one in
 * progress can also be closed. A card renders again only when its Conversation changes, such as the duration of the
 * one in progress each second: the engine keeps the others as they were, and the list holds hundreds.
 */
const ConversationCard = memo(function ConversationCard({ conversation, commands, strings, formatDateTime }: Props) {
  const router = useRouter();
  const palette = usePalette();
  const startedAt = startedAtText(conversation, formatDateTime(conversation.startedAt), strings);
  const details = durationAndState(conversation, strings);
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={strings.conversations.openLabel(startedAt, details.label)}
        accessibilityHint={strings.conversations.openHint}
        onPress={() => router.push(`/conversation/${conversation.id}`)}
        style={({ pressed }) => [styles.open, { opacity: pressed ? 0.8 : 1 }]}
      >
        <View style={styles.openText}>
          <Body>{startedAt}</Body>
          <Body muted>{details.text}</Body>
        </View>
        <Ionicons name="chevron-forward" size={24} color={palette.mutedText} />
      </Pressable>
      {conversation.state === 'inProgress' && (
        <Button
          label={strings.conversations.close}
          accessibilityLabel={strings.conversations.closeLabel}
          onPress={() => void commands.closeConversation()}
        />
      )}
    </Card>
  );
});

interface EarlierProps extends Omit<Props, 'conversation'> {
  readonly conversations: readonly Conversation[];
}

/**
 * The cards of the Conversations before the latest, rendered again only when one of them changes: the list holds
 * hundreds, and the engine keeps them as they were while the duration of the latest changes each second. They have a
 * view of their own, which a change to the latest card leaves as it was rather than attach each card again.
 */
const EarlierConversations = memo(
  function EarlierConversations({ conversations, commands, strings, formatDateTime }: EarlierProps) {
    return (
      <View style={styles.earlier}>
        {conversations.map((conversation) => (
          <ConversationCard
            key={conversation.id}
            conversation={conversation}
            commands={commands}
            strings={strings}
            formatDateTime={formatDateTime}
          />
        ))}
      </View>
    );
  },
  (previous, next) =>
    previous.commands === next.commands &&
    previous.strings === next.strings &&
    previous.formatDateTime === next.formatDateTime &&
    previous.conversations.length === next.conversations.length &&
    previous.conversations.every((conversation, index) => conversation === next.conversations[index]),
);

const styles = StyleSheet.create({
  open: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  openText: {
    flex: 1,
    gap: 8,
  },
  earlier: {
    gap: 16,
  },
});
