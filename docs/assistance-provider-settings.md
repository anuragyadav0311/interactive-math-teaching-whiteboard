# Private AI tools and provider settings

The optional admitted-owner AI inspector now has **Tools** and **AI settings**
tabs. Tools group the existing Solve & graph and Practice actions together,
with image/ink under Read & refine. Switching tabs preserves the current
private mathematical draft and its lifetime; it does not start a job, change a
classroom object, or grant a permission.

The settings view intentionally separates authority and preference:

* Only the server deployment operator can install an approved real adapter
  and configure `ASSISTANCE_PROVIDER_CONFIG_JSON`. Existing strict parsing,
  fixed endpoint and address pins, approval state and redacted capability
  decoding are unchanged. Hosted API and local private inference are supported
  declarations, not active transports. No arbitrary URL, model name,
  credential, API key, or secret-reference editor is offered to teachers.
* Teacher preference can be disabled, use operator preference, local, or hosted.
  A teacher's preference never overrides the operator-selected approved mode.
  Both declarations still mean **not connected**; no DNS, API, local inference,
  paid usage, or fallback occurs.
* Per-feature preference (word problems, private image reading, handwriting
  recognition and practice authoring) is “do not offer” or “ask each time (when
  connected).” Neither is consent to send anything. Every eventual model
  operation still needs explicit consent for exact data and destination, current
  authorization, a real transport, and independent verification. The current
  preference domain has no sending capability and cannot enable one.
* Preferences are non-secret React state in the open workspace. They are never
  transmitted, placed on the board, persisted to account or browser storage,
  or retained after the workspace closes. Closing, signing out, and room
  retirement retain existing protections. This avoids a false durable account
  setting before live-provider consent and storage are designed.

To complete a real connection, select an actual provider protocol and
verified model revision; approve its service/endpoint and secret reference
server-side; implement bounded and verified adapter transport, isolated
resource use, metering and privacy/cancellation rules; compare accuracy and
latency on authorized synthetic fixtures before a separate activation review.
No provider is selected, connected or billed here.

Verification: frontend provider preference tests and existing client, intent
and toolbar tests (35/35); actual compiled Chrome teacher/participant test
with inert approved hosted and local declarations (17/17), including
redacted status, teacher inability to override operator mode, no request
or storage side-effect, close/reopen reset, keyboard/role preservation and
390px controls. Local, synthetic, not deployment or real provider acceptance.
