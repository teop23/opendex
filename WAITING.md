# WAITING: opendex

## What should "verified on-chain" mean for lpLock and vesting claims?
Today an lpLock claim passes for any confirmed transaction and a vesting claim for any existing account, and lpBurn for a burn of any mint. The verdict then reads "CREATOR SIGNED, 2/2 claims verified on-chain" and the page says "All check out". The tests lock this weak behaviour in on purpose, so changing it changes what the product promises. Details: docs/review-2026-12-11.md, finding 11.
Options:
1. Count only claims tied to this token as verified: a burn of this pool's LP mint, a lock program owning this token's LP account, a vesting account holding this mint. The rest show as "exists, not tied to this token" and stay out of the count. About half a day; needs the lock and vesting program ids researched.
2. Keep the checks, change the words: lpLock and vesting say "transaction exists" / "account exists", never "verified", and the verdict counts only lpBurn. About an hour.
3. Leave it as it is.
Recommended: 2 now, 1 later. The current wording overstates what was checked, and changing the words fixes that at once.
