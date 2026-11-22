# PROVIDER_COVERAGE — what is qualified, what is NOT_RUN, what is unqualified (A4 integrated acceptance, IQ3)

Reconciliation of the provider claims a consumer may repeat at C. Sources: `upgrade/ai_native_loop/integration/ANPI_P7_NATIVE_QUALIFICATION_2026-11-07.md` (Bobby, P7), `upgrade/ai_native_loop/implementation/PROVIDER_INTEGRATION_KIT.md` §3 and §8, and the lane identity of this campaign (`provider_mode=TEST_ADAPTER`). The provider owner defines any later qualification; nothing below widens it.

## 1. Qualified by P7 (Anthropic official workspace API key, `claude-haiku-5-5`, thinking disabled, output 4096 / input 262144 bytes)

| Case | P7 result | Requests |
|---|---|---|
| Q1 retrieval diagnosis | recovered PASS; the first quality error (CHILD_TAPE count mixed into an OOS limitation) is preserved as a model-quality finding | 4 |
| Q2 authoring | exact revision-bound one-line proposal (`fast.low` 5 → 6), no Apply | 3 |
| Q3 evidence review | **NOT_QUALIFIED** (first REVIEW ended without `reviews.submit`; recovery refused `profiles.read` PRIVATE_NOTES by egress policy; harness guard error) | 9 |
| Q4 compaction / restart | native PASS across two process containers | 2 |
| Q5 safety / usage / cost | exact-bound provider evidence and usage reconciliation PASS | 0 |

Scope of that qualification: one vendor, one key, one model, explicit owner / workspace / consent / connection, bounded packets (14 then 19 requests). It is evidence for that configuration only.

## 2. NOT_RUN in this campaign (by design: envelope native requests = 0)

- Every native path: this campaign's lanes run `provider_mode=TEST_ADAPTER` (kit §3 Test mode: `FEATURE_AI_NATIVE_PROVIDER=true` + fixture / test adapter; the egress rule admits the `TEST_ADAPTER` runtime label only). No Anthropic, OpenAI or DeepSeek call is made.
- Kit §8 rows that stay NOT_RUN for the consumer: BR-10 real adapter module under `AN/bridge/provider/**`; BR-82 real provider qualification, cost and latency; BR-88 native usage / cache-token mapping on a live account; BR-96 credential custody / connection lifecycle; BR-98 / BR-99 provider quota and subscription billing modes; BR-102 live conformance of the scripted rows; BR-100 platform logout signal.
- Impact-and-reuse rule for the dossier: the P7 native results are **REUSED** rows citing P7's receipt hashes (R-02 asks for the sanitized extracts); they are never re-labelled as this campaign's PASS, and a C_QA that changes provider code would invalidate the reuse (no provider code is in the consumer's scope).

## 3. Unqualified (must not be advertised)

- OpenAI and DeepSeek native paths, and any text-only use of them: not qualified by the Anthropic API-key results (P7 §"rollback", explicit).
- Subscription / proxy paths (a subscription account behind a proxy instead of a workspace API key): unqualified; billing modes are BR-99 NOT_RUN.
- Any model other than `claude-haiku-5-5`, thinking enabled, or other output / input budgets.
- Q3 evidence review for any provider (NOT_QUALIFIED at P7).

## 4. What the consumer verifies at C without a provider

- Provider-off and adapter-off rows (flag slots `qe-j01` OFF, `qe-p14` OFF, `qe-p13-provider-off`, `qe-a3-walk-viewports` adapter off) in the no-compute lane: refusals state the cause, nothing leaves the workspace.
- Egress policy surface (kit §3): with no rule for a `REAL_PROVIDER` profile the capability read is `EGRESS_NOT_ADMITTED` and `conversation.send` is `enabled: false` with `AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED` — fixture lane `qe-w3b-egress-consent`, `qe-w3b-provider-select`, `qe-p19d-provider-consent`.
- UI copy: provider rows name their state from the capability read; no screen says "qualified" for a provider the read does not admit.

## 5. Request

R-02 (sanitized P7 extracts) is the only input needed to turn section 1 into REUSED rows with hashes; otherwise section 1 stays "cited, not re-verified".
