# M9 follow-up: operator-owned provider declarations (not a live connection)

This isolated follow-up adds a strict provider-neutral backend declaration and **still does not connect an AI**. The server can declare both hosted and local modes, pin each exact transport/model/revision plus endpoint/address/credential-reference boundary, and record an operator-approved preferred mode. Status in the admitted owner's existing AI tools capabilities is redacted to declared/approved mode names and `not_connected`. Neither a JSON declaration, setting `ASSISTANCE_HOSTED=1`, nor choosing a preferred mode installs a real adapter. The existing synthetic fixture is still the only language transport runnable through explicitly trusted in-process testing. The ordinary frontend and all production flags remain default-off.

## Configuration ownership and shape

The deployment operator may set the optional `ASSISTANCE_PROVIDER_CONFIG_JSON` to a bounded JSON document (default empty). No changes can be made by a classroom participant or teacher using the room. The operator may register one hosted and one local declaration; `mode` is `disabled`, `hosted`, or `local`, default `disabled`. A non-disabled mode must name an explicitly approved declaration. This is a server-owned preference, not runtime activation. Change approval and transport deployment later require separate review; switching modes does not cause fallback or automatic inference. No host key editor, endpoint editor, model chooser connected to real providers, or API key in emitted assets.

Example **inert local declaration** (illustrative model/transport/path only, not a selected model or service):

```json
{
  "mode": "disabled",
  "declarations": [{
    "mode": "local",
    "identity": {
      "transport_id": "example-local-transport",
      "model_id": "example-unselected-model",
      "revision": "example-artifact-1"
    },
    "endpoint": "http://127.0.0.1:11434/v1/interpret",
    "pinned_addresses": ["127.0.0.1"],
    "secret_ref": null,
    "operator_approved": false
  }]
}
```

Hosted declarations require a canonical HTTPS public DNS host and approved exact routable address pins, fixed path and server credential **reference name**. Local HTTP is permitted only on explicit canonical loopback `127.0.0.1` or `::1` with explicit port and exact address pin. A real separate machine or container-host private endpoint requires HTTPS, explicit port, exact approved private IPv4/ULA IPv6 addresses, and server credential reference. No link-local metadata, shared address space, multicast/unspecified, IPv4-mapped, IPv6 embedded translation destinations, public local paths, arbitrary user endpoint URL, URL userinfo/query/fragment/backslashes/encoded traversal, wildcard host, DNS discovery or implicit fallback. DNS/IP observations must match the validated pin subset and operator approval before future connection. A real transport must use those exact addresses, verify TLS name and certificate against the declared host, refuse redirects, and enforce outbound network policy; this foundation does not perform DNS or any actual connection and cannot prove live vendor revision or network pinning.

`secret_ref` is an identifier such as `MY_PROVIDER_SECRET_REF`, never a key/value. No credential is retrieved or resolved in this stage. Before a real transport, select the actual provider API or a local compatible endpoint with its exact published model/artifact and privacy terms, authenticate by server-owned secret manager, and integrate durable bounded metering and spending/resource policy across workers. The real transport must match the strict existing `LanguageInput`/`ProviderProposal` contract, timeouts, retries, cancellation, use only explicitly minimized reviewed sources, and return proposals for teacher review and independent math checking. No automatic OCR, handwriting recognition, natural language interpretation or actual provider responses are claimed. The AI hub's deterministic math, graph, visual/manual and smoothing/copy, practice and PDF workflows are separate. Practice supports linear/quadratic equations and bounded derivative families, not the whole calculus curriculum.

## Test boundaries

- Strict parser: duplicate/unknown/nonfinite/oversized config, immutable model revision, duplicate mode, operator approval, canonical endpoint/host/port/path, nonpublic or embedded address denial, local loopback/private TLS, invalid address pin subset, no config field/secret/endpoint leak.
- Offline mock binding: exact complete declaration fingerprint, both configurable modes, no alternate/fallback, wrong endpoint/model/approval rejection, forged object rejection, immutable trusted registry snapshot; unchanged S5 executor budget admission, bounded synthetic proposal, teacher confirmation and independent checked boundaries. Production startup never invokes this binding or installs any transport.
- Real owner-only capability status route: authenticated admitted teacher only; writer/viewer/outsider denied, private no-store response, no raw identifiers/address/ref, `language:false`; real word-problem route still fails closed even when old `ASSISTANCE_HOSTED` flag and declaration set. UI decoder rejects extra or falsely connected fields. No internet or model credentials used by tests.
- After operator chooses real provider/model/protocol, explicitly review live adapter transport, DNS-rebinding/redirect/certificate/egress proof, usage and privacy policy, signed/pinned model artifact/availability, synthetic accuracy and latency; only then separate approval to enable. This is not a provider integration acceptance.

## Safe deterministic local preview profile

For an explicitly requested isolated local preview, set frontend `VITE_INKPLOT_ASSISTANCE_UI=1` and backend `ASSISTANCE_CORE/EXACT/CHECKED/PLOT/RECHECK/PLACE/IMAGE/INK/TIDY/PRACTICE=1`, `ASSISTANCE_HOSTED=0`, no provider JSON, use a disposable synthetic SQLite database and new loopback-only ports. No production/main default changes, no Tailscale/public exposure, credentials or actual model call; terminate exact owned processes on expiry/stop. The separate preview launcher must remain dormant until the reviewed hub runtime and asset gates pass and the owner requests its bounded session.
