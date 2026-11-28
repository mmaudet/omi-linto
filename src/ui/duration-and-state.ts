import type { Conversation } from '@/engine';

import type { Strings } from './strings';

/** How long a Conversation lasts and where it stands: as the screen shows it, and as the screen reader says it. */
export function durationAndState(conversation: Conversation, strings: Strings): { text: string; label: string } {
  const state = strings.conversations.state[conversation.state];
  return {
    text: strings.conversations.durationAndState(strings.duration.short(conversation.durationMs), state),
    label: strings.conversations.durationAndStateLabel(strings.duration.long(conversation.durationMs), state),
  };
}
