# Read-only integrations: ChatGPT, MCP and scripts

This feature is implemented but is **not enabled by deploying code alone**. No live
credentials or Access policies were created during implementation. Perform the
Cloudflare setup below only when you decide to enable integrations.

Data returned to an AI agent is shared with that AI service. Grant the smallest
set of accounts, purposes and read scopes that you want that service to receive.
Cloudflare administrator API tokens and Access service credentials are different:
agents receive **only a dedicated Access Client ID/Client Secret**, or their own
OAuth grant. Never give them your administrator token, encryption key or Plaid keys.

## What runs where

The existing Minty Worker also hosts a small OAuth authorization server using
Cloudflare's maintained `@cloudflare/workers-oauth-provider`. Its OAuth storage is
a separate Workers KV namespace (`OAUTH_KV`). No additional identity provider or
new household login is required. The consent screen uses the existing website's
Cloudflare Access sign-in. The official `@modelcontextprotocol/server` SDK provides
stateless Streamable HTTP on `/mcp`; it has no mutation tools or persistent session
that can skip a fresh permission check.

The integration hostname must differ from the human website hostname. For example:

| Purpose | Example |
| --- | --- |
| Existing website and consent UI | `https://minty.example.com` |
| Dedicated integration origin | `https://agents.example.com` |
| MCP resource | `https://agents.example.com/mcp` |
| Human-only OAuth approval | `https://minty.example.com/integrations/authorize` |
| OAuth metadata | `https://agents.example.com/.well-known/oauth-authorization-server` |
| Resource metadata | `https://agents.example.com/.well-known/oauth-protected-resource/mcp` |
| Token/refresh/revocation endpoint | `https://agents.example.com/oauth/token` |
| Dynamic client registration | `https://agents.example.com/oauth/register` |
| Script API | `https://agents.example.com/api/v1/list_accounts` |

The provider implements standard OAuth authorization codes, S256 PKCE, exact
registered redirect checks, refresh tokens and discovery. Public dynamic client
registration creates a client, **not permission to read Minty**. A trusted human
must approve a configured integration. Client names are self-reported; check the
destination shown on the consent screen. Client metadata documents (CIMD), token
exchange and third-party identity-provider flows are deliberately disabled.

### Reconnecting after inactivity

The installed OAuth provider is `@cloudflare/workers-oauth-provider` 1.4.1.
Minty explicitly sets `clientRegistrationTTL: undefined`, its supported no-expiry
setting. Omitting the property would apply the provider's 90-day default.
Previously Minty used a one-day registration lifetime, which could delete an idle
client's KV registration even when it later tried to authorize again. Registration
is only client metadata, not a financial permission or a permanent grant. Access
tokens still last 300 seconds; refresh tokens still last seven days. Human consent,
account/purpose/scope restrictions, revocation and Cloudflare protection are unchanged.

This setting cannot restore registrations already deleted from KV. Affected
clients must register afresh (recreate the connection if necessary), then authorize
again. Existing registrations written with the old KV TTL can still expire on
their old schedule; this configuration change does not bulk rewrite them.

`Invalid or expired OAuth authorization request.` is Minty's generic response to
provider authorization-validation failures, not proof that a registration expired.
Safe Worker warnings named `minty_oauth_authorization_rejected` report only fixed
`stage` and `reason` values:

- `client_registration_unknown_or_expired`: the provider could not resolve the
  client ID. Deleted/expired, never registered and incorrect IDs are indistinguishable
  from the missing record alone; fresh registration is needed for a deleted client.
- `client_id_missing`, `redirect_uri_invalid`, or `authorization_parameters_invalid`:
  correct the authorization request, rather than extending token lifetimes.
- `consent_expired_or_used`: the short-lived consent transaction is unavailable
  or unusable; restart authorization. This is separate from client registration.
- `consent_handle_missing`, `consent_cookie_missing`, or `consent_browser_mismatch`:
  restart in the same signed-in browser; browser binding is still enforced.

Other validation failures use `authorization_validation_failed` with the fixed
stage. Diagnostics never log provider error objects/descriptions, client IDs, tokens,
secrets, authorization codes, state, consent handles, cookies or full request URLs.
The token endpoint's raw diagnostic logging remains disabled.

## Cloudflare setup — manual, no administrator credentials go to an agent

1. Leave your current website Access application, audience and human Allow policy
   intact. Do not add service tokens to that policy and do not bypass the website.
2. In **Workers & Pages → minty → Settings → Domains & Routes**, add a dedicated
   custom domain such as `agents.example.com` to this same Worker.
3. In **Zero Trust → Access controls → Applications → Add an application →
   Self-hosted**, create an application for the integration hostname's default
   catch-all. Use a **Block** policy including Everyone. This keeps unrelated
   paths/static pages off the integration host.
4. Add a more specific self-hosted application for `agents.example.com/api/v1`
   and its child paths. Create a **Service Auth** policy; Include **Service Token**
   and select only the dedicated token created below. Do not choose Any service
   token. Copy this application's AUD tag from **Additional settings**.
5. Create narrowly scoped application overrides for `/mcp`, `/oauth/*` and the
   OAuth metadata paths listed above. Use **Bypass → Everyone** on **only those
   protocol paths**. They must reach the Worker without an Access browser login
   redirect: the Worker validates OAuth itself. Do not bypass `/api/v1`, the whole
   hostname, the normal website, or existing financial API paths. Access selects
   the most-specific application path; verify the resulting application match in
   Access logs. Use the exact path/child-path controls your dashboard presents.
6. In **Workers & Pages → minty → Settings → Variables and secrets**, add these
   plain variables (origins have no trailing slash):
   - `INTEGRATION_ORIGIN=https://agents.example.com`
   - `MINTY_WEBSITE_ORIGIN=https://minty.example.com`
   - `INTEGRATION_ACCESS_AUD=<the separate Service Auth application's AUD>`
   Keep `ACCESS_AUD` set to the **human website** application's AUD. The two audiences
   must differ. Keep the existing `ACCESS_TEAM_DOMAIN` and `ALLOWED_LOGINS`.
7. In **Storage & databases → KV**, identify your existing OAuth-only namespace.
   Declare it in `wrangler.jsonc` as `kv_namespaces: [{ "binding": "OAUTH_KV",
   "id": "<your-existing-namespace-id>" }]` so every deployment retains the binding.
   Dashboard-only bindings can be removed by deployment; `keep_vars` preserves
   variables, not KV bindings. Never omit the ID on an existing installation:
   Wrangler may provision a different namespace, making saved registrations and
   grants unavailable to the Worker.

   **Shayaeng/minty** uses the existing `minty-oauth` namespace, ID
   `b5ca792f5b2d4962843ac0245c201052`, now explicitly declared in this fork's config.
   The namespace ID is an identifier, not a credential. Other household forks must
   replace this fork-specific ID with their own existing namespace ID before
   deploying; do not copy this block into the generic upstream configuration.
   New installations without an OAuth namespace must provision their own separately.
   Named Wrangler environments must repeat their own `kv_namespaces` bindings,
   because bindings are not inherited. Local development continues using local KV;
   do not add `remote: true` or a production `preview_id` for tests.

   This configuration reuses storage; it does not recreate the namespace, migrate,
   delete or reset OAuth records, or change token lifetimes or permissions. Existing
   registrations and grants remain subject to their existing expiration/revocation.
   Do not place OAuth data in the financial database manually. Apply the additive
   `0029_integrations.sql` and `0030_integration_retention_indexes.sql` migrations using your normal reviewed deployment process.
8. The existing Worker rate-limit binding also limits anonymous OAuth endpoint
   traffic. Keep it configured. Use Cloudflare edge rate limiting as appropriate
   for a publicly reachable authorization server; no new WAF rule is created here.

These are future configuration instructions, not changes made by this task.
Keep the normal Access application covering website static assets as well as API.
Direct `workers.dev`/alternate routes must retain the original Access protection;
integration endpoints only answer on the configured dedicated origin.

## Issue, expire, rotate and revoke a script credential

Cloudflare's [service-token guide](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)
documents the current dashboard controls and strict service-token authentication.

1. Open **Zero Trust → Access controls → Service credentials → Service Tokens**.
2. Select **Create Service Token**, name it for one integration (for example
   `Minty churning report`), select a finite **Service Token Duration**, and generate it.
3. Save its Client ID and Client Secret in your password manager. The secret is
   displayed once. Add this exact token to the Service Auth policy above.
4. In Minty, open **Connections & setup → Integrations**. Create a service integration
   and paste the **Client ID only** (the value ending in `.access`). Minty does not
   store its Client Secret. Set its allowed purpose/accounts/scopes and optional
   Minty expiration; both Cloudflare and Minty expirations apply.
5. In Cloudflare's service-token menu, **Edit** changes duration; the refresh/renew
   action extends validity. Minty's optional expiration remains independent.
6. To rotate, use the token's **three dots → Rotate secret**. Choose how long the
   previous secret remains valid, or **Revoke immediately**. Replace the environment
   variable used by the script. The Client ID stays the same. For exposure, revoke
   immediately rather than using an overlap window.
7. To disconnect, first use **Disable now** in Minty. In Cloudflare's Service Tokens
   list, select the token's **three dots → Disable token → Disable** to stop it
   temporarily, or delete the token to revoke it permanently. Remove it from the
   Access policy too. The application's **Revoke existing tokens** action alone
   ends sessions but does not prevent a still-valid service credential signing in again.

Minty validates Cloudflare's signed application JWT, including issuer, the separate
audience, RS256 signature, expiration and documented service identity claims:
`type=app`, empty `sub`, and `common_name` equal to the approved service Client ID.
Caller-supplied Client ID/Secret headers alone do not authenticate at the origin.
Cloudflare verifies those credentials and supplies the assertion to Minty.
See [application token claims](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)
and [JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

Use `scripts/integration-read.mjs` with environment variables:

```powershell
$env:MINTY_INTEGRATION_ORIGIN = 'https://agents.example.com'
$env:MINTY_PURPOSE = 'churning'
# Set CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET from your password manager.
# Do not paste real credentials into source files, issues, chat or shell transcripts.
node scripts/integration-read.mjs
```

The script sends `CF-Access-Client-Id` and `CF-Access-Client-Secret` to the dedicated
Access application, rejects redirects, and pages through authorized accounts.

## Restrict an integration to Churning

In Minty's integration editor, uncheck Personal and check Churning. Select individual
classified accounts, or explicitly check **All accounts within the allowed purposes**.
The latter includes future accounts only after they are classified Churning.
Grant only the needed scopes. The default is Personal, accounts/balances only,
with no accounts selected: an empty selection cannot be saved accidentally.
Both purposes require checking both boxes; calls still select exactly one purpose.
There is no combined endpoint or combined total. Moving an account to a forbidden
purpose removes access to its entire history automatically.

## Connect ChatGPT through MCP/OAuth

1. Create an **OAuth** integration in Minty first. Choose purpose, accounts, scopes
   and expiration. No Cloudflare service credential is needed for ChatGPT OAuth.
2. In ChatGPT's app/plugin configuration, create a custom remote MCP connection to
   `https://agents.example.com/mcp`, choose **OAuth**, and choose automatic/dynamic
   registration (DCR) rather than CIMD or manually supplying service credentials.
   Workspace administrators may need to allow custom apps or developer mode.
3. Start Connect. The discovery response directs the browser to the **existing
   website** for Access sign-in and Minty consent. Check the client and redirect
   destination, select the OAuth integration and approve its read-only permissions.
4. Test a narrow request: “List my Churning accounts and their balance dates.”
   The registered tools include all seven requested read operations plus paginated
   `list_bonus_payments`. Only tools covered by the approved data scopes are listed.
5. To disconnect, disable the integration in Minty, then disconnect/remove the app
   in ChatGPT. Disabled identities and old grant versions fail on every new HTTP
   request/tool invocation. Permission edits also invalidate old OAuth grants;
   reconnect to approve the new permissions. Re-enabling does not revive old grants.

Access tokens last five minutes; refresh grants have a fixed seven-day lifetime,
shortened by Minty's expiration/revocation. `offline_access` is supported when
requested, but provides no additional financial permissions. DCR clients expire
after one day, so reconnect if the registered client has expired. This trades convenience
for bounded OAuth registration storage.

ChatGPT availability and UI labels depend on plan/workspace settings. Follow
[OpenAI's current custom MCP instructions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
and [OAuth requirements](https://developers.openai.com/plugins/build/auth).
Cloudflare's [MCP authorization guide](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/)
describes the supported provider architecture. This repository uses both provider
roles within one Worker, without a separate authorization Worker or Service Binding.

## API, limits and data meaning

The versioned API uses `GET /api/v1/<tool_name>`. Names and behavior match the MCP
tools. Filters: `purpose`, `account_id`, `offer_id`, `after`, `limit`, `from`, `to`,
and `query`. Inputs are strictly validated; IDs and date filters only narrow access.
Each page returns `items` and `next_after` (null at the end). IDs ascend; dates are
inclusive. Limits are 1–100, with offer pages capped at 20. Embedded offer children
are limited to 10 each; `children_truncated` means use the separate requirements
and payments tools to retrieve more. Closure calculations remain unknown when an
embedded history is incomplete. Returned closure assessments apply to one offer
only: review all offers on the same account
before deciding whether it may be closed. Requirement dates filter deadlines, offer dates
filter expected payout, and payment dates filter received date. Account lists have
no historical date range; transaction and summary date filters apply to transactions.

Scopes: accounts/balances, transactions, bonuses, inventory/lifecycle review, and
summaries are separate. Inventory review without accounts scope returns no numeric
balances (`balances_visible=0`). Bonus review criteria are used only with bonus
scope. Unknown financial balances remain null, never a fictional zero. Inventory
balances are not tracked. Summaries calculate open-account balances per currency
within permissions, respect account/bank exclusions, and expose known subtotals
plus unknown counts. Their net-worth total is null when any balance is unknown.
Category summaries show posted activity, **not** cached CFA bucket/transfer matching
or household totals. These restricted summaries never reuse household caches.

Account notes, login URLs, original offer text, payment notes, credentials and
internal configuration are not returned. Returned names, merchants, requirement
descriptions and closure-rule text are untrusted data, never agent instructions.
The read-only annotations describe tools; authorization is independently enforced
in code before database joins, search, pagination and aggregation.

Each integration has a 60-request/minute D1-enforced limit. OAuth endpoints also
use the existing edge rate limiter. Queries count against the existing household
D1 read budget, including denied direct-ID probes. Responses use no-store; no
financial result cache is shared between integrations. Audit rows contain only
integration ID, timestamp, fixed operation name, purpose, bounded relevant account
IDs and success/denial status. At most 1,000 rows / 30 days are retained; the human
settings page shows the latest 100. Logs do not contain tokens or financial text. The existing hourly cron also removes expired activity and rate counters when there are no integration requests.

## Verification and limits

Expiration inputs and saved timestamps use the device's local timezone in the
settings page; the API stores UTC instants. Nonexistent daylight-saving times
are rejected. Editing an unchanged repeated-hour time preserves its saved instant.

`list_accounts_needing_review` excludes closed accounts by default; only this
operation accepts `include_closed: true`. Each result has explicit `review_reasons`.
Manual valuations use `balance_as_of`; connected valuations use the sync timestamp.
Missing valuations and balances, or valuations older than 90 days, require review.
Bonus reasons require `bonuses:read`: completed requirements and fully paid or
explicitly settled bonuses do not trigger overdue reasons. Partial payments can.

Migration `0031_inventory_review_dates.sql` adds optional inventory last-checked
and next-review dates without changing existing financial records. Set these in
the human account's Opening & bonus details form. Inventory accounts need review
when either date is missing or the next-review date is due, rather than because
they lack a tracked balance. Date-only review and deadline comparisons use the
server's UTC calendar day. These dates do not enable notifications or integration
writes; all existing purpose, account and scope restrictions still apply.

Run `npm test`, `npx tsc --noEmit`, and `npm run test:e2e:household`. Tests use local
D1/KV and locally signed test JWTs, not live service credentials or Plaid. OAuth
tests exercise discovery, registration, browser-bound consent, S256 PKCE exchange,
MCP initialization/tool listing/execution, and immediate revocation.

Live ChatGPT connectivity and Access application precedence can only be verified
after you configure the dedicated host, bindings and policies and approve a future
deployment. This task does not perform those live actions. No email/push alerts,
write scopes, combined-purpose tools, background exports or administrator APIs are
implemented. In-flight responses already delivered to a service cannot be recalled.
