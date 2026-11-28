# No backend: users bring their own LinTO token and LLM endpoint

The app has no server of its own. Each user brings a LinTO token from their own LinTO Studio subscription, an LLM endpoint (any OpenAI-compatible API with a bearer token) and, optionally, a Twake account for Drive backup. The phone calls these services directly and keeps Conversations on the phone. Since every paid service belongs to the user, nothing needs to run on our side, however many users there are.

## Consequences

- Credentials live only on the phone, in the platform's secure storage.
- Transcriptions land in the user's own LinTO Studio organization, as LinTO conversations.
- Without a Twake account, the only copy outside the phone is the platform's backup (Google, iCloud). It holds the texts but not the audio, and Android stops backing up an app whose data passes 25 MB.
- Anything that needs a server (web access, server push, processing shared between users) means superseding this ADR.
