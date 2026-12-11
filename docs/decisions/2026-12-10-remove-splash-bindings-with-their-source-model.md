# Remove Splash bindings with their source model

Atomic Chat confirms source model removal in the same dialog in Settings,
Model Hub, and Downloads. Before confirmation, the desktop requests the affected
bindings from the core, which knows which files are shared across registries
and aliases. The core confirms that exact revision and stops affected readers
before recording the removal decision. Detaching a Splash binding on its own
still leaves its source files installed.

Desktop saves the operation and permit before requesting confirmation. After
the core records commit, desktop moves the owner directory to a sibling of the
models registry on the same volume. The core verifies that the registry entry
is gone and removes the confirmed bindings before desktop reclaims the moved
directory. Recovery replays a recorded commit or rolls back an authorization
that had no commit decision. Reclamation uses only the moved directory, so it
cannot touch a replacement installation or follow links to external weights.
Shared drafts remain subject to the existing draft ownership checks.
