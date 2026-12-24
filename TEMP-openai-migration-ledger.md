# Weavie daily reading model migration

## Decision and scope

The maintainer approved replacing GPT-4.1 in the daily publisher and testing the next local edition. A separate approval is required to merge and deploy. The change covers generation and independent review together. The weekly editor and the website's per-user model choices stay as configured.

| Invocation | Model and transport | Change and validation |
| --- | --- | --- |
| Scheduled, manual and recovery jobs | OpenAI Chat Completions over HTTPS | The workflow migrates old 4.1 pins. The access check looks up both selected models before paid work. No new secret, tier, scheduler or endpoint. |
| Source drafting, translation, editing, lexical forms and revisions | `gpt-6-luna` with reasoning effort `none` | `DailyModel.request` uses the daily generator. The trial used licensed sources. Original article drafting shares the adapter and did not need a live request. |
| Independent review, policy recheck and review of repaired text | `gpt-6.1-terra` with effort `low` | The publisher uses `DailyModel.review`. Receipts record the actual returned model. A content change requires a matching review. |
| Single-model overrides and weekly selection | Existing overrides, weekly `gpt-5.4-mini` | Other custom generators retain the prior single-model default unless the reviewer is set. Weekly selection keeps its own limits and journal. Offline tests cover both paths. |
| Optional Wednesday style review | `gpt-6.3-astra` via Chat Completions | One pre-reserved request per Berlin Wednesday after scheduled selection. The application budgets USD 5 per calendar month for this path only. Daily models cannot route to Astra. Offline tests cover reservations, sampling, cache validation and Luna prompt isolation. No live Astra trial. |

## Capability assessment

| Area | Applicability and decision |
| --- | --- |
| Model choice and instructions | The two [generator](https://developers.openai.com/api/docs/models/gpt-6-luna) and [reviewer](https://developers.openai.com/api/docs/models/gpt-6.1-terra) model IDs were available on the trial account. Current instruction filenames remain unchanged. |
| Responses, HTTP, streaming and WebSockets | Retain direct fetch to the existing Chat Completions endpoint. These independent tasks need complete validated documents, with no tool orchestration, incremental UI or conversation state. No provider or framework migration needed. |
| Privacy, retention and residency | Organization-level residency and zero data retention settings are unknown and unchanged. Keep current routing and private journal boundaries. Only use the existing server secret. |
| Processing tiers and caching | No tier override or extended retention. No application cache keys or explicit breakpoints. Actual reads and writes come from prompt usage details. Charge each input token once using its applicable [price](https://developers.openai.com/api/docs/pricing). Missing detail on older receipts is unknown. |
| State and instruction persistence | Every request contains its instructions. One date-specific journal preserves validated outputs, attempts and limits across both roles. Existing approved text stays intact. No model-side threads or compaction are required. |
| Reasoning and output | Both daily roles omit temperature for the new models. The 12,000-token completion cap includes reasoning. No extra verbosity setting, encrypted reasoning, reasoning replay, summaries, preambles or assistant phases are needed for single-turn JSON. |
| Structured output | Existing JSON mode and local Zod parsing preserve schema, refusal, truncation, citation, structure, three-level separation and independent review checks. No change to public content formats. |
| Tools | No model tools. Tool choice, search, parallel and programmatic calls and model-specific tool interfaces do not apply. |

## Validation and release

- Local trial using the same two source hashes as the earlier comparison. Both articles passed after local edits, translator notes and fresh independent review. An unchanged approved article survived the append. A completed rerun used no network. First-pass stability remains unproven.
- The general-interest article cleared required separation but missed preferred medium and high word bands. The timing and quality of future automatic runs still need observation. No publication or deployment in this trial.
- The offline suite covers model routing, access failure, request shape, usage accounting, source validation, retries and publication safeguards. See [daily publishing](docs/daily-publishing.md) for variable names, the local command and activation order.
- `npm test` with an isolated PostgreSQL instance passed all 830 tests. The final focused run of `vitest run tests/daily*.test.ts` passed 159 tests after the last layout and revision adjustments. `npm run typecheck`, `npm run lint` and 17 Python weekly tests passed. Replaying the Actions summary locally matched the trial totals. The follow-up revision prompt has offline coverage only.
