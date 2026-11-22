# Provider connection research and owner input

Status: **INPUT_TEMPLATE_PREPARED / ACCOUNT_ROUTES_UNQUALIFIED / NO_NATIVE_CALLS**.

Bobby selected OpenAI, Anthropic and DeepSeek, requesting official API-key
connections and account-bound subscription connections on the server. He will
fill keys later. No model, numerical qualification budget, connection owner,
billing owner or exact permitted egress cell has been chosen yet.

## Official sources reviewed on 2026-11-04

| Provider | API-key path | Account/subscription finding |
|---|---|---|
| OpenAI | Server-side bearer key; Responses API with typed streaming events. [API overview](https://developers.openai.com/api/reference/overview), [streaming](https://developers.openai.com/api/docs/guides/streaming-responses) | SIWC documents eligible ChatGPT-plan use for open-source/locally hosted apps, including self-hosted hosts. Paid/remotely hosted apps have a separate interest path. Eligibility for this Portal deployment is not established. [Overview](https://developers.openai.com/siwc/token-sharing-open-source) |
| Anthropic | Server-side API key for Messages. [Authentication](https://platform.claude.com/docs/en/manage-claude/authentication), [streaming](https://platform.claude.com/docs/en/build-with-claude/streaming) | The documented product-integration route uses API keys or supported cloud providers. Shared Claude.ai login/session-token proxying is not that route. Hosting an unmodified Claude Code with each user's own authentication is separately described and needs a gateway/tool-boundary feasibility review. [Credential and hosting rules](https://code.claude.com/docs/en/legal-and-compliance) |
| DeepSeek | API key with OpenAI/Anthropic-compatible formats. Protocol compatibility does not establish equal features or event/usage semantics. [First call](https://api-docs.deepseek.com/) | The reviewed official API documentation establishes API-key access; an official subscription-quota connector has not been established. Keep it unavailable until a supported route is identified. |

The OpenAI account route has its own limitations: streaming with `store:false`,
explicit client-owned history and a restricted request shape. The app-server
example uses stdio and checks the actual completed turn status. An account
catalog is not an entitlement check. Tokens belong to this application's
authorized connection; existing CLI credentials are not an implicit source.
[App-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server),
[preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

These findings select no account route for activation. A generic proxy cannot
be advertised as an official account connection merely because it accepts an
account identifier or returns HTTP 200/202. Unsupported routes remain typed
unavailable; there is no automatic fallthrough to a different provider, key,
account or metered billing path.

## Prepared configuration

Versioned, empty template:
`deploy/ai-native/provider-connections.env.example`.
Private owner input copy: `.env.ai-native-provider.local`, ignored by Git,
created exclusively with mode 0600. It is not loaded into Compose, a running
service, the test harness or an SDK. The adapter/resolver is not implemented
by this template. Existing feature flags stay false; no secret was supplied,
read or sent. Do not paste filled values into reports or source control.

## P1 sequencing after B_BASE

1. Record accept/amend/refuse of the existing proposed bridge contract. Retain
   per-connection capabilities, scoped resolver and gateway-only domain tools.
2. Implement the official API-key transports as distinct adapters behind the
   same eight-method port. Sequence qualification one connection at a time.
   Provider-specific request, stream, usage, cancellation and fault mappings
   need their own offline contract tests before any real request.
3. Treat account connectors as a separate P1 sub-slice: establish the exact
   official route and deployment eligibility, account/host custody, expiry,
   renewal, revoke and scoped thread ownership. No API-key emulation from
   borrowed CLI tokens; no arbitrary shared account pool.
4. Bobby fills the intended key in the private file and declares model,
   qualification budget and permitted connection/cell. Only then run one
   bounded native text turn and retain sanitized source/model/config receipts.

I3 and the API-key/account sub-slices remain independently reported. Preparing
environment inputs is not B_BASE qualification, installed connection evidence,
accepted contract revision, or native provider PASS.
