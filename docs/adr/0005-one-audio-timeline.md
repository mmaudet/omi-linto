# One Audio timeline for Capture and Retrieval

Audio received through Capture and audio brought back by Retrieval go through the same segmentation, in chronological order: Conversations are cut from a single Audio timeline. A disconnection does not close the current Conversation; it stays open until the Retrieval of the missing period. Walking away from the phone for ten minutes in the middle of a discussion therefore yields one Conversation, not two. The segmentation runs on the phone because the official Omi app segments on its servers, and we have none (ADR 0002).

## Consequences

- A Conversation can stay open for hours while the Device is out of reach. It is transcribed only after the Retrieval.
- After a reconnection, audio received through Capture waits for the Retrieval of the gap to complete, because segmentation runs in chronological order.
