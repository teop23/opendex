# Claims programs: pool layouts, LP locks, vesting

Probes 2026-12-13 via https://api.mainnet-beta.solana.com. Test token: 9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump, pools from https://api.dexscreener.com/latest/dex/tokens/9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump
"Verified" below = I decoded a real mainnet account this session and the bytes matched. Offsets count from byte 0 of raw account data (Anchor 8-byte discriminator included where the program uses one). Every pubkey is 32 bytes.

## A. Pool layouts (fungible LP mint)

| Program | Program id | Pool size | LP mint | mint 1 | mint 2 | Status |
|---|---|---|---|---|---|---|
| Raydium AMM v4 | 675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8 | 752 | 464 | base(coin) 400 | quote(pc) 432 | verified |
| Raydium CPMM | CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C | 637 | 136 | token_0 168 | token_1 200 | verified |
| PumpSwap AMM | pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA | 300 | 107 | base 43 | quote 75 | verified |
| Meteora DAMM v1 | Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB | 1387 | 8 | token_a 40 | token_b 72 | verified |

Evidence per row:
- AMM v4: pool Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw, owner 675kPX..., size 752. Offset 400 = So111...112 (SOL), 432 = 9BB6... (the test token), 464 = 6JDPHdZEgQ5YtercMxNiSvVtVTkvWADvxA2x6xR3XHC8 which getAccountInfo jsonParsed shows is an spl-token mint (9 decimals) whose mintAuthority 5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1 is the same key that owns the pool's SOL vault. Not Anchor: no discriminator. No primary-source struct file found: verified by decoding only.
- CPMM: pool Ao6UJogY2YdP56LGZoPdgsHDGmbGvQ35edT8VxhB4xc5, size 637. 168 = SOL, 200 = test token. 136 = AuK2esMQ... = spl-token mint, 9 decimals. Pool 8r981XWe...: 136 = GhZKB3Ajz19gQDdB9VQH5D71SiUtEFY1tuTr9bRdsfjy, the LP mint seen in a real lock tx (section B). Token_0/token_1 are sorted by key, not base/quote: SOL can be either side.
- PumpSwap: pool AmmpSnW5xVeKHTAU9fMjyKEMPgrzmUj3ah5vgvHhAB5J, size 300. 43 = test token (base), 75 = SOL (quote), 107 = 7YESXRnyCVAAQ8RWRxqoFCeJWmCGURSR5WSnCx2G4R75, a mint (9 decimals) whose mintAuthority is the pool account itself. LP mint is owned by Token-2022 (TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb), not classic Token. A reader that only looks for the classic token program will miss it.
- DAMM v1: pool 32D4zRxNc1EssbJieVHfPhZM3rH6CzfUPrWUuWxD9prG (USDC/USDT stable pool found by id, not via the test token), size 1387, owner Eo7Wj.... 40 = USDC, 72 = USDT, 8 = a classic spl-token mint (6 decimals). IDL: https://raw.githubusercontent.com/MeteoraAg/dynamic-amm-sdk/master/ts-client/src/amm/idl.ts , pool disc [241,154,109,4,17,177,109,188].

Match rule: pool owner = program id, M equals mint 1 or 2, claimed LP mint equals the LP field of the same account.

### Pool types with NO fungible LP mint (position NFT or position account)
Mint offsets verified; liquidity is a position, not an LP token:
- Raydium CLMM, program CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK. Pool FdjBRWXzieV1Qtn8FLDWWk2HK1HSQWYduo8y4F1e8GWu size 1544: mint_0 @73, mint_1 @105 (verified). Liquidity = position NFT (personal position account). Lock = the NFT goes to the lock program (section B).
- Orca Whirlpool, whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc. Pool Tuy6gMupGQN7wCZ8rVP1EuLRYB132VSo9Smy4AJvQgn size 653: mint_a @101, mint_b @181 (verified). Position NFT.
- Meteora DLMM, LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo. Pool GYqytuXSiX3GaPuCkLMY4jeRR3mAtyAuQqhD32d45g5y size 904: token_x_mint @88, token_y_mint @120 (verified). Liquidity = position accounts (not fungible).
- Meteora DAMM v2, cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG. Pool 9x7WTWq66KbMC1w7AUX72khNg31nQmWRE4N4cDvJY7JT size 1112: token_a_mint @168, token_b_mint @200 (verified). Liquidity = position NFT. How its lock/permanent-lock instructions appear: unconfirmed (not read).
Consequence: an "lpBurn" or "lpLock" claim naming an LP mint cannot apply to these pools; the lock would be an NFT or position account instead.

## B. LP lock programs

### Raydium Burn & Earn lock, program LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE
- Same id is listed as both LOCK_CPMM_PROGRAM and CLMM_LOCK_PROGRAM_ID. Lock authority for CPMM: 3f7GcQFG397GAaEnv51zR6tsTVihYRydnydDD1cXekxH; for CLMM: kN1kEznaF5Xbd8LYuqtEFcxzWSBk5Fv6ygX6SqEGJVy. Source: raydium-sdk-V2 src/common/programId.ts (raw.githubusercontent.com/raydium-io/raydium-sdk-V2/master/).
- Docs say it is a lock, not a burn, LP tokens / position NFT go to a program-controlled account and a Fee Key NFT is minted to the caller: https://docs.raydium.io/raydium/burn-and-earn . CPMM and CLMM only, not AMM v4. Raydium's liquidity FAQ calls it "burn" and conflicts with the main docs.
- CPMM lock instruction (SDK source, makeCpmmLockInstruction, https://raw.githubusercontent.com/raydium-io/raydium-sdk-V2/master/src/raydium/cpmm/instruction.ts): anchor discriminator [216,157,29,78,38,51,31,26] ("lockCpLiquidity"), data = u64 lp amount + bool withMetadata. Destination of the LP tokens = the associated token account of the lock authority 3f7Gc... for the LP mint (not a per-lock account). A per-lock state account (PDA, seeds [LOCK_LIQUIDITY_SEED, nftMint] under the lock program) is created, and a 1-supply Fee Key NFT mint is created.
- Verified on chain: token account CW5CmJriYbYs2ew6zGFqMDLAmtgpg4QqJJxipng6udVJ holds LP mint GhZKB3... with token-account owner = 3f7GcQFG... (seen in postTokenBalances of tx 4NmtJHRp4LVVjzwcKT9AYWsPfjykRMf7ZXCPUcUmvnicZodPri3uEG9HtJRkhZ8LhqXzCAtHCt6Uzpg6KQc41Yg3, a fee harvest call into the lock program). That LP mint is the lp_mint of CPMM pool 8r981XWe... at offset 136. getAccountInfo on 3f7Gc... returns owner 11111111111111111111111111111111 (System), 0 data bytes: it is a signer-only PDA, so "owner account is owned by the program" does NOT work for CPMM. Check instead: token account owner == 3f7GcQFG... (hard-coded constant), then map LP mint -> pool.
- Lock state account example 8UtFd8bqmcFG7WzZKB7kanrt7m1c28nzKF7H5TMxBxNA: owner = lock program, size 256. Pool id at offset 64, Fee Key NFT mint at offset 96 (verified by decoding; other fields not mapped, unconfirmed).
- I did not find a real "lock" (discriminator 216,157,...) transaction: scanned the latest 120 transactions on the lock program, only 2 other instruction types seen (harvest style). A reader can find the lock tx by matching instruction data first 8 bytes. Unconfirmed: a captured lock tx.
- CLMM lock (SDK, https://raw.githubusercontent.com/raydium-io/raydium-sdk-V2/master/src/raydium/clmm/instrument.ts lockPositionInstructionV2; layout in .../clmm/layout.ts LockClPositionLayoutV2): state = 8-byte disc, bump u8 @8, lockOwner @9, poolId @41, positionId @73, nftAccount @105, lockNftMint @137 (computed from the struct, not decoded from a real account: unconfirmed). Position NFT goes to the lock program side.

### Meteora lock for DAMM v1, same program Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB
- IDL instructions createLockEscrow (disc [54,87,165,19,69,227,218,224]) and lock (disc [21,19,208,43,237,62,255,87]); lock accounts include pool, lpMint, lockEscrow, owner, sourceTokens (user LP account), escrowVault. Source: https://raw.githubusercontent.com/MeteoraAg/dynamic-amm-sdk/master/ts-client/src/amm/idl.ts
- LockEscrow account (disc [190,106,121,6,200,182,21,75], size 160): pool @8, owner @40, escrow_vault @72, then bump, total_locked_amount, etc.
- Verified: escrow 12mDfxqfiEtEgLESenb5kFB4kno6iugy4EtFra8tASE: owner = Eo7Wj..., size 160, pool @8 = EvNYZwZTT7uB8rC3DKwGeXkvKjx1kBYU365PLC1XqX6J (owned by Eo7Wj..., size 952, a DAMM v1 pool), escrow_vault @72 = 9nMSFqfYo29vKi7kXFH1zoqCwz6nAk5odWKFdAZv86zx, an spl-token account whose token-account owner = the lockEscrow account itself, mint C4zvEb... .
- Reader test from a parsed tx: find the destination token account in postTokenBalances; its `owner` is the lockEscrow PDA; getAccountInfo(owner) shows owner program Eo7Wj... and first 8 bytes = lockEscrow disc; pool @8 gives the pool; then the pool's LP mint @8 must equal the token account's mint. Works from parsed tx plus one getAccountInfo (two for the pool).

### Others
- Jupiter Lock (LocpQg..., section C) can lock any SPL token including an LP mint; destination = ATA of the escrow account (owner = escrow account owned by the program); token_mint @40 of the escrow equals the LP mint.
- Streamflow (section C) likewise can hold an LP mint (escrow_tokens account, mint @177).
- UNCX Solana, Team Finance, GUACamole: program ids NOT confirmed. Web search found no official page listing a UNCX Solana program id (DefiLlama lists "UNCX Network Solana" with low TVL, https://defillama.com/protocol/uncx-network-solana, no ids). Unconfirmed.

## C. Vesting / token lock programs

| Program | Program id | Account size | Mint held | Vault token account | Status |
|---|---|---|---|---|---|
| Jupiter Lock | LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn | 296 (VestingEscrow, disc [244,119,183,4,73,116,135,195]) | token_mint @40 | ATA of escrow account (not stored in struct) | verified |
| Streamflow | strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m | 1104, no discriminator | mint @177 | escrow_tokens @209 | verified (mint, escrow_tokens) |
| Bonfida token-vesting | CChTq6PthWU82YZkbveA3WDf7s97BWhBK4Vx9bmsT743 | 65 + 16 per schedule | mint_address @32 | token account whose owner == vesting account | verified (mint) |

- Jupiter Lock: IDL from https://github.com/jup-ag/jup-lock-starter (idl/idl.json, address LocpQg... matches). VestingEscrow fields: recipient @8, token_mint @40, creator @72, base @104, escrow_bump @136, update_recipient_mode @137, cancel_mode @138, cliff_time @144, total_claimed_amount @184, cancelled_at @200 (offsets computed from IDL, spot-checked on real escrow 112K9cMGmn9y1wSErZ89PJdG31awbYFeRqUGYpQydGJ: owner = program, size 296, @8 recipient, @40 = BW42myQBmQb9ey3pVJh6hGuvjk1PW7BBfuArpcDApump, @104 base; getTokenAccountsByOwner on the escrow returned one token account 4DH1e9VC... of that mint, token owner = the escrow). So vault token account owner == vesting account address, program owner of that address == Locpq.... Also exists: RootEscrow (disc [253,209,220,107,206,191,71,158]).
- Streamflow: struct in https://raw.githubusercontent.com/streamflow-finance/rust-sdk/master/programs/streamflow-sdk/src/state.rs (Contract, no discriminator, METADATA_LEN 1104). Offsets assuming tight packing: sender @49, recipient @113, mint @177, escrow_tokens @209. Verified: getProgramAccounts memcmp at 177 with the test token returned 8 streams (so @177 = mint); stream 23x4GeG6bKSBixYNbiGoC568Sga4cE4vYanqd33t6WsC decoded sender/recipient @49/@113. Stream 8LAdZrskfTAA2owPwDBGXuLiZfviTSDqNmMEQ3LSUeAj: escrow_tokens @209 = EsfPNWusbbqvTsu1e33LpR1hB17yAeV7aTJbacsk6Tjg, a token account of the test token (1.0019) whose token owner is itself. 7 other streams had escrow_tokens closed (null): mint field remains, no balance.
- Bonfida: https://github.com/Bonfida/token-vesting (program/src/state.rs): VestingScheduleHeader = destination_address @0, mint_address @32, is_initialized @64, total 65 bytes; schedules follow at 16 bytes each (release_time u64, amount u64). Mainnet id in README: CChTq6Pth... (devnet DLxB9dSQtA4WJ49hWFhxqiQkD9v6m67Yfk9voxpxrBs4). Verified by getProgramAccounts memcmp offset 32 with mint EchesyfXePKdLtoiZSL8pBe8Myagyy8ZRqsACNCFGnvp: matches returned sizes 641 and 97 (65 + 36*16, 65 + 2*16). Source processor.rs checks vesting token account owner == vesting account key (line 115).
- UNCX vesting, Team Finance, others: not investigated.

## Unconfirmed list
1. A real Raydium CPMM lock transaction (lockCpLiquidity instruction) was not captured; lock-state offsets beyond pool@64 and nft mint@96 not mapped.
2. Raydium CLMM lock-state offsets are computed from the SDK struct only; no real account decoded.
3. Raydium AMM v4 offsets verified by decoding, not by a primary-source struct file.
4. DAMM v2 lock/permanent-lock mechanics not read.
5. UNCX Solana, Team Finance, GUACamole program ids and layouts.
6. Streamflow offsets rest on tight packing; only mint @177, sender/recipient and escrow_tokens @209 matched real data.
7. Whether Streamflow/Jupiter Lock hold LP mints in practice for memecoins.
