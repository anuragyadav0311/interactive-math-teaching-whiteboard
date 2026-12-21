# Pre-M9 hardening: deployment boundary, room navigation and test cleanup

Baseline reviewed: `e7202b74a4ce49f428aee70e546db7eee83ec3f5`, which fast-forwards the prior InkPlot main. Its 14 commits preserve Anurag's exact hashes. The aggregate change was the production Docker/Nginx recipe and theme reveal; it did not change join, auth, persistence or sync code. Baseline [hosted run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/50656852510) passed 7/7, including 416 dev-browser checks. That run did not exercise the new deployment topology.

## Repairs

- Nginx remains the edge, but only FastAPI serves the locked built frontend. Canonical response policies, asset paths, same-origin WebSockets and JSON errors are shared with the existing FastAPI production gate, without widening the Content-Security-Policy. The dedicated build copies only relevant source/assets/lockfiles. No change to existing dev Docker, local preview, theme or collaboration behavior.
- Proxy access records contain only a route category, status, duration and an edge-generated correlation ID. Credential-bearing URLs/referrers are not recorded, including on failed proxy requests. Nginx's free-form request error log is disabled for this server because it can include those values and has no redaction format; use status/correlation and the application's redacted diagnostics. The default binding is loopback; the operator must configure equivalent safeguards in a separate TLS terminator.
- Uvicorn trusts only one exact Nginx address on an isolated proxy link. Nginx replaces forwarding data with the socket address, or the verified client from an explicitly allowlisted external TLS terminator. It does not accept an incoming scheme header. See README for configuring the trusted hop and ensuring that a shared/Docker-mediated address cannot accidentally be treated as that hop.
- Both Create and Join ignore an old response after the user leaves the entry form. A legitimately committed action is not rolled back; a created room remains discoverable from Dashboard.
- The managed WebKit runner now enters the cleanup boundary before starting owned services. It closes the stack even if browser launch or browser close throws, and honors an explicitly selected Playwright browser path.

## Evidence

| Gate | Result |
| --- | --- |
| Frontend | TypeScript and production build passed; lint exited 0 with existing warnings; 1,899/1,899 tests across 78 files. |
| Scratch Mac / managed WebKit | 12/12 stock checks; separate three-account run covered ordinary sign-in, both delayed-response Cancel paths, retaining the created room, stable active invitation, two waiting guests admitted by the host, shared equation well formed in the persistent record, and one peer refresh. |
| Delayed 3D acknowledgement | Independent WebKit case passed: owner and peer converge, persisted 444px height/both constructions at revision 4, reconnect and Undo worked, and late acknowledgements did not revive deleted or cleared geometry. |
| Failed WebKit launch cleanup | Deliberately absent browser fixture produced the expected launcher error. Both disposable service ports were closed on exit (no listening child left behind). The successful stock suite was rerun separately. |
| Production Compose | Host-side Compose syntax/interpolation and both workflow/spec YAML verified with non-secret fixture configuration. Actual local Docker run not performed: no daemon was running, and no existing owner service was started. |
| New hosted proxy gate | Pending exact-SHA hosted run. Uses the real Compose file and a disposable Postgres with explicit migration; tests two distinct ordinary gateway clients, both Cancel outcomes, production response headers and deep links, authenticated WebSocket admission, MathLive, durable peer edit/reload and JSON 404. Keep the existing full FastAPI-browser and default Compose gates. |

## Verdict

**NO-GO for full pre-M9 acceptance until the candidate's hosted gates and actual owner Safari/trackpad and visual walkthrough are complete.** Managed WebKit is not actual Safari. Small manual walkthrough: reusable invite → log in → admission; real draw/pan/zoom and select/move a graph; equation keyboard and PDF; save/reload; review Home and workspace presentation. The included deployment smoke is not evidence for the user's external TLS/SMTP path, long device sleep/reconnect or a fresh 25-device class load. No M9, provider deployment, owner data or published-history rewrite.
