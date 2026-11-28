import type { Conversation, EngineCommands } from '@/engine';
import { Body, Button, Card, Heading, Screen } from '@/ui/components';
import { useEngine, useEngineState } from '@/ui/engine';
import { useDateTimeFormatter, useStrings, type Strings } from '@/ui/strings';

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

/** One Conversation: when it started, how long it lasts, and where it stands. The one in progress can be closed. */
function ConversationCard({ conversation, commands, strings, formatDateTime }: Props) {
  const state = strings.conversations.state[conversation.state];
  return (
    <Card>
      <Body>{formatDateTime(conversation.startedAt)}</Body>
      <Body
        muted
        accessibilityLabel={strings.conversations.summaryLabel(strings.duration.long(conversation.durationMs), state)}
      >
        {strings.conversations.summary(strings.duration.short(conversation.durationMs), state)}
      </Body>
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
