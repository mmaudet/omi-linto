import { Body, Heading, Screen } from '@/ui/components';
import { useStrings } from '@/ui/strings';

export default function ConversationsScreen() {
  const { conversations } = useStrings();
  return (
    <Screen>
      <Heading>{conversations.empty}</Heading>
      <Body muted>{conversations.emptyHint}</Body>
    </Screen>
  );
}
