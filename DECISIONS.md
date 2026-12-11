# DECISIONS: opendex

Older decisions moved out of STATE.md. Newest first.

- 2026-12-10: feed mints and claim-form wallets must decode to 32 bytes (isAddress, exported); sign check counts bytes. Why: a fake 44-char string passed. Revert: `git revert 5fb8cc0`.
- 2026-12-10: page hides an unknown market cap; extension says "on curve, no LP yet" instead of rugcheck's LP locked % on bonding-curve tokens. Revert: `git revert 53c8f69`.
