import type { Conversation } from '@/engine';

import type { Strings } from './strings';

/**
 * How long a Conversation lasts and where it stands, after "Call" for a Call: as the screen shows it, and as the screen
 * reader says it.
 */
export function durationAndState(conversation: Conversation, strings: Strings): { text: string; label: string } {
  const { conversations, duration } = strings;
  const state = conversations.state[conversation.state];
  const text = conversations.durationAndState(duration.short(conversation.durationMs), state);
  const label = conversations.durationAndStateLabel(duration.long(conversation.durationMs), state);
  if (!conversation.call) return { text, label };
  return { text: conversations.call(text), label: conversations.callLabel(label) };
}
