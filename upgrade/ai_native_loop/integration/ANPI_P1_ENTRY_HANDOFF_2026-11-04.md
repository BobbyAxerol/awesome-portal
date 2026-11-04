# ANPI-P1 entry handoff

Status: **PREPARED / ENTRY_GATES_OPEN / NO_NATIVE_CALLS**.

Read root rules, Unified §15, the A4 integration guide, I3 history-join receipt,
`implementation/PROVIDER_INTEGRATION_KIT.md`, the v1 port and the separately
proposed v1.1.0 contract before implementation. A proposed revision is not an
accepted runtime contract.

## Remaining input

Bobby selected OpenAI, Anthropic and DeepSeek with API-key and account-bound
subscription connection goals. Empty environment inputs are prepared; keys
will be filled privately later. See
[official connection research](./ANPI_PROVIDER_CONNECTION_RESEARCH_2026-11-04.md)
for provider-specific account-route limits. Model, exact permitted connection,
credential custody/billing owner and numerical qualification budget remain
unset. Do not extract a local CLI login, select an account implicitly, accept
an arbitrary `default` handle or send credentials through chat/docs.

I3 needs the real normal source-merge gate and source-QA disposition. Its
migration prerequisite is implemented and focused-qualified on B; its result
is separate from T-CLOSE, provider acceptance and Research promotion.
The exact 22-case Account candidate is now owner-approved and applied;
unchanged equivalence/HTTP-schema/bundle checks pass 200/200. This baseline
decision supplies no provider credential or native success evidence.

## Bounded implementation once entry is satisfied

1. Accept/amend/refuse the actual bridge revision and record the compatibility
   decision. Qualify one declared provider/connection at a time, server-side
   only; API-key and account transports retain separate capabilities/evidence.
2. Implement the eight `AgentBridgePort` methods under
   `apps/control-api/src/ai-native/bridge/provider/`: capabilities, start,
   stream, tool results, interaction results, cancel, status and resume.
   Unsupported operations return typed refusals, never advertised support.
3. Use the existing two additive adapter-registration hunks in
   `ai-native.module.ts`, the existing connection resolver, materializer and
   `ValidatingBridge`. Gateway remains the only domain/tool orchestrator;
   exchange loop stays `STEPWISE_CONTINUATION`.
4. Pull content through the owner-bound materializer with workspace/actor,
   digest, egress and consent checks. Pull refusal precedes any provider send.
5. Prove text streaming, sequence/terminal handling, typed errors, model-only
   cancellation and genuine usage provenance. Unknown usage stays unknown.
   Tools/continuations and full workflow qualification retain P2–P7 ownership.

## Required P1 evidence

Contract/adapter tests plus the existing conformance host checks; missing,
revoked and cross-scope connection negatives; denied egress; safe errors;
capability/usage mappings; one short real native turn within the explicit
budget. Fixture/test-adapter results are labelled and cannot count as native
PASS. Persist exact source/config/model revisions and sanitized receipt refs.
Provider flags remain OFF outside the explicitly declared qualification cell.

No provider SDK, live connection record, credential resolver, native adapter,
production activation or external model call is introduced by this handoff.
