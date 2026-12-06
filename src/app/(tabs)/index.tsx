import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Conversation, EngineCommands } from '@/engine';
import { Body, Button, Card, Heading, Screen } from '@/ui/components';
import { durationAndState, startedAt as startedAtText } from '@/ui/duration-and-state';
import { useEngine, useEngineState } from '@/ui/engine';
import { PauseCard } from '@/ui/pause-card';
import { useDateTimeFormatter, useStrings, type Strings } from '@/ui/strings';
import { usePalette } from '@/ui/theme';

export default function ConversationsScreen() {
  const conversations = useEngineState((state) => state.conversations);
  const paused = useEngineState((state) => state.paused);
  const { commands } = useEngine();
  const strings = useStrings();
  const formatDateTime = useDateTimeFormatter();
  const tools = useMemo(() => ({ commands, strings, formatDateTime }), [commands, strings, formatDateTime]);
  if (conversations.length === 0) {
    return (
      <Screen>
        {paused && <PauseCard />}
        <Heading>{strings.conversations.empty}</Heading>
        <Body muted>{strings.conversations.emptyHint}</Body>
      </Screen>
    );
  }
  // The duration of the Conversation in progress changes each second, the others seldom: its card renders apart from
  // the cards before and after it, wherever it stands in the list.
  const index = conversations.findIndex((conversation) => conversation.state === 'inProgress');
  const inProgress = conversations[index];
  return (
    <Screen>
      {paused && <PauseCard />}
      <ConversationCards conversations={conversations.slice(0, Math.max(index, 0))} tools={tools} />
      {inProgress && <ConversationCard key={inProgress.id} conversation={inProgress} tools={tools} />}
      <ConversationCards conversations={conversations.slice(index + 1)} tools={tools} />
    </Screen>
  );
}

/**
 * What every card takes from the screen besides its Conversation, in one object that stays as it is: a card then renders
 * again only when its Conversation changes.
 */
interface CardTools {
  readonly commands: EngineCommands;
  readonly strings: Strings;
  readonly formatDateTime: (ms: number) => string;
}

interface CardProps {
  readonly conversation: Conversation;
  readonly tools: CardTools;
}

/**
 * One Conversation: when it started, how long it lasts and where it stands. Tapping it opens its screen; the one in
 * progress can also be closed. A card renders again only when its Conversation changes, such as the duration of the
 * one in progress each second: the engine keeps the others as they were, and the list holds hundreds.
 */
const ConversationCard = memo(function ConversationCard({ conversation, tools }: CardProps) {
  const { commands, strings, formatDateTime } = tools;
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

interface CardsProps {
  readonly conversations: readonly Conversation[];
  readonly tools: CardTools;
}

/** Whether two groups of cards show the same: the same Conversations one by one, and every other prop as it was. */
function sameCards(previous: CardsProps, next: CardsProps): boolean {
  return (Object.keys(next) as (keyof CardsProps)[]).every((key) =>
    key === 'conversations'
      ? previous.conversations.length === next.conversations.length &&
        previous.conversations.every((conversation, index) => conversation === next.conversations[index])
      : previous[key] === next[key],
  );
}

/**
 * The cards of the Conversations before or after the one in progress, rendered again only when one of them changes:
 * the list holds hundreds, and the engine keeps them as they were while the duration of the one in progress changes
 * each second. They have a view of their own, which a change to another card leaves as it was rather than attach each
 * of them again.
 */
const ConversationCards = memo(function ConversationCards({ conversations, tools }: CardsProps) {
  if (conversations.length === 0) return null;
  return (
    <View style={styles.cards}>
      {conversations.map((conversation) => (
        <ConversationCard key={conversation.id} conversation={conversation} tools={tools} />
      ))}
    </View>
  );
}, sameCards);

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
  // The gap the screen puts between its own children.
  cards: {
    gap: 16,
  },
});
