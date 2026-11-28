# Batch transcription by default, Live mode on demand

Every Conversation gets a Batch transcription once it closes. Live mode is switched on by the user and stops when the user switches it off or when a Conversation closes after silence or by the user's action. The reason is cost: on LinTO Studio Cloud, live transcription is prepaid by the minute (€8 to €9 per hour in packs, per linto.ai/pricing on 2026-11-28), while the Premium plan includes 30 hours of file transcription per month, and file transcription separates Speakers. Live transcription of a Device worn all day would cost tens of euros a day.

A phone call does not stop Live mode. When call detection closes a Conversation at a call's start and at its end, Live mode carries on through the Call and the Conversation that follows, so that taking a call never interrupts the transcription the user asked for. The V1 spec derived this rule from that requirement, and the owner confirmed it on 2026-11-28.

## Considered Options

- Permanent live transcription: rejected for cost.
- A free live preview from the phone's own speech recognition, with LinTO only for the final Transcript: not prototyped. It remains the fallback if Live mode proves too expensive for users.
