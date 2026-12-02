# LOOP

One full run of `runner/demo.ts`, 2026-12-01T11:04:23.552Z.

## Contracts

| Contract | Chain | Address |
| --- | --- | --- |
| registry | Base Sepolia | `0x0a36356d793cb77647890ab43e94e19d49f85c77` |
| venue | Unichain Sepolia | `0x0a36356d793cb77647890ab43e94e19d49f85c77` |
| guard | Unichain Sepolia | `0x36fcdb1f36be4c7f010c62397480f0fde2f067e3` |
| reactive | Reactive Lasna | `0x33004cfeba63bd467531a360f5ffb995ea250d92` |

## Scenario

Guard state read from `books(market)` after each step.

| Step | Action | Limit | Filled | Open | Remaining | Order tx |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | Deployed, no limit yet | 0 | 0 | 0 | 0 |  |
| 1 | Agentic asks 10 before a limit exists: `Rejected` | 0 | 0 | 0 | 0 | [`0x546ae5a9…`](https://sepolia.uniscan.xyz/tx/0x546ae5a93ba40956e5def104a009b0ed00a884d1a3832609422a897d5851990d) |
| 2 | `setLimit(100)`, wait for `LimitApplied` | 100 | 0 | 0 | 100 |  |
| 3 | Agentic places 70, taker fills 70 | 100 | 70 | 0 | 30 | [`0x79353cbb…`](https://sepolia.uniscan.xyz/tx/0x79353cbb998db58b58e82c13611d0858fd6feba169b463cd56c8aad0ee1f914d) |
| 4 | Market maker places 20 | 100 | 70 | 20 | 10 | [`0xf503b313…`](https://sepolia.uniscan.xyz/tx/0xf503b31343841dfbb63a7dfc4ccb58c3f8ef0ef6a6ccc2ac1a9173ac579106fb) |
| 5 | TWAP asks 25, gets 10: `Reserved(requested=25, accepted=10)` | 100 | 70 | 30 | 0 | [`0x721414dd…`](https://sepolia.uniscan.xyz/tx/0x721414ddceff64115c00116b991b5c18abe9a90cf6d4322aef4c976c172259c6) |
| 6 | Taker fills the market maker bid 20 | 100 | 90 | 10 | 0 |  |
| 7 | Runner off, `setLimit(80)`: the callback cancels the TWAP bid, `Released(reason=2)` | 80 | 90 | 0 | 0 |  |
| 8 | `setLimit(120)`, market maker places 20, venue admin `venueCancel`: `Released(reason=3)` | 120 | 90 | 0 | 30 | [`0x836b29f4…`](https://sepolia.uniscan.xyz/tx/0x836b29f47d87f3b86248e736daf54a9138659b7e23cc998d7310a0a3b9224819) |

Step 7 ends with filled above the limit on purpose: Guard never sells filled size, it only rejects new orders.

## Loops

Origin event, reactive transaction, callback. Latency is the guard event timestamp minus the origin
event timestamp, both on-chain, at one second resolution.

| Step | Path | Origin tx | Reactive tx (Lasna) | Callback tx (Unichain Sepolia) | Latency | Wall clock |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | limit | [`0xaee3f2cf…`](https://sepolia.basescan.org/tx/0xaee3f2cfc07a6fa20ec82283b1921e100428846e5586905853e1020481e41f31) | [`0x84c57ba0…`](https://lasna.reactscan.net/tx/0x84c57ba0d4807d221d60bfc97ae863561074f571afc8bd35a177f322b3b04ede) | [`0xd52c4580…`](https://sepolia.uniscan.xyz/tx/0xd52c45809ee3ee4be57420d83ffb83b52b5b39455862d8e3883658d432fd704c) | about 2 s | 3.5 s |
| 3 | fill | [`0xe580fc90…`](https://sepolia.uniscan.xyz/tx/0xe580fc90ffa3758bbd23231e8b0bb17646b5072afb01ee82c35d778a94089480) | [`0x9f3be449…`](https://lasna.reactscan.net/tx/0x9f3be449648f76910f76a89eb8392b0c01d12c0139ad95eb1fb41be3c38bbdb2) | [`0x0df0a723…`](https://sepolia.uniscan.xyz/tx/0x0df0a723bec3b0105c29ff8d8c532772f8a454dab2bc20da75f9689ce81c7bb5) | about 2 s | 3.9 s |
| 6 | fill | [`0xe3e4bb9f…`](https://sepolia.uniscan.xyz/tx/0xe3e4bb9f4910af02c13a243c317b5aab20620d92aa789fc1f72000328bf78100) | [`0xbb8e5a17…`](https://lasna.reactscan.net/tx/0xbb8e5a1710c8def8da832c0419856c603baeef7059cd779db52bc3f8469fff86) | [`0x939b4abf…`](https://sepolia.uniscan.xyz/tx/0x939b4abf06d7250816a8f3ef60d815a65972ed33bb1a92ca463ea6c3637fa782) | about 2 s | 3.6 s |
| 7 | limit | [`0xb80545d5…`](https://sepolia.basescan.org/tx/0xb80545d5d511e2250e49862b91cc002b53996667cbfd243177ef3fbe8d51a9b7) | [`0x534073db…`](https://lasna.reactscan.net/tx/0x534073db81d653c46eea2483ff3c43767b0c8bac9ab71b3ca2d00fc9ce3b836f) | [`0x347155c2…`](https://sepolia.uniscan.xyz/tx/0x347155c2011d82ea5dbba2c9ae5b9aa84d50dc2b69a7bfc64b27494f32e459d0) | about 2 s | 3.4 s |
| 8 | limit | [`0x4fd2cfeb…`](https://sepolia.basescan.org/tx/0x4fd2cfeba461d6d62e14c358be08b5ec353e3a10a6c3d1a5b98fe3f14516c80f) | [`0x269e7a61…`](https://lasna.reactscan.net/tx/0x269e7a6143c2b9ead1237fd4f6d98b410ee8d45ff460450a3bb812f455a6c9c2) | [`0x658a8a3a…`](https://sepolia.uniscan.xyz/tx/0x658a8a3a714c8ea9a178ed38dd04133893528f8190671547ae6865debc64a6dc) | about 2 s | 2.9 s |
| 8 | cancel | [`0x03827f54…`](https://sepolia.uniscan.xyz/tx/0x03827f540fd394759d3f65e673846666835663cbda5d6f06e695aa603584d243) | [`0x51fead2c…`](https://lasna.reactscan.net/tx/0x51fead2c99ec0d398332e0696754098b651315e1491e30e198713253fc059205) | [`0x5d6e1773…`](https://sepolia.uniscan.xyz/tx/0x5d6e1773c49239bd379898836cbecfca8a7d73df14b291d8297ecf737a07689c) | about 2 s | 3.4 s |
