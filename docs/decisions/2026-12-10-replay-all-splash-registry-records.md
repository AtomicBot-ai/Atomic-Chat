# Replay all Splash registry records from one decision

- Date: 2026-12-10
- Status: Accepted

One Splash source can be referenced by several managed registry records. Publishing the first record and releasing the maintenance guard would let a reader open a mixture of generations.

Tauri saves the exact bytes and previous digest for each secondary record before it requests a decision. Core derives the affected records from its bindings, validates their old and new sources, and keeps readers and writers behind the guard until every record matches the decision. Before a commit the records still contain their previous bytes. After a commit Tauri replays the saved writes, and core publishes the new bindings together. The secondary records keep their own names and metadata.

Secondary records can represent a shared weight and optional projector through the existing model record fields. External records and layouts that cannot be represented by these fields are refused before publication.
