import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Conversation, EngineCommands } from '@/engine';
import { Body, Button, Card, Heading, Screen } from '@/ui/components';
import { durationAndState, startedAt as startedAtText } from '@/ui/duration-and-state';
import { useEngine, useEngineState } from '@/ui/engine';
import { useDateTimeFormatter, useStrings, type Strings } from '@/ui/strings';
import { usePalette } from '@/ui/theme';

export default function ConversationsScreen() {
  const { conversations } = useEngineState();
  const { commands } = useEngine();
  const strings = useStrings();
  const formatDateTime = useDateTimeFormatter();
  return (
    <Screen>
      {conversations.length === 0 ? (
        <>
          <Heading>{strings.conversations.empty}</Heading>
          <Body muted>{strings.conversations.emptyHint}</Body>
        </>
      ) : (
        conversations.map((conversation) => (
          <ConversationCard
            key={conversation.id}
            conversation={conversation}
            commands={commands}
            strings={strings}
            formatDateTime={formatDateTime}
          />
        ))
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
 * progress can also be closed.
 */
function ConversationCard({ conversation, commands, strings, formatDateTime }: Props) {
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
}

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
});
