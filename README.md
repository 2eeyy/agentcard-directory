# AgentCard Directory — an open agentic website

A public directory where humans browse agent cards and AI agents read
capabilities, pricing, trust inputs and handoff endpoints **as data** — and
which itself publishes an agent network that runs in the visitor's browser.

Built for the **Open Agentic Web Challenge** (Cognizant, Devpost) against the
**Worldwide Agentic Web MVP profile 0.3**
(`docs/worldwide_agentic_web_mvp_spec.md` in
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web)).

> **Honest limits.** All 8 listed agents are **sample data** with
> `example.com` endpoints; trust inputs are illustrative, not measured.
> Submitting a handoff request records it in the visitor's browser only —
> nothing is sent or executed. This copy is **local only**: not deployed,
> not published, not submitted.

## Run it locally

```bash
node serve.mjs 8080          # static server with CORS on the public agent files
# open http://127.0.0.1:8080/
```

No build step, no dependencies, no backend. In **⚙ AI model settings**, paste
your own key for an OpenAI-compatible router (default: hosted Otari,
`https://api.otari.ai/api/v1`, model `alibaba/qwen3.8-flash`) and choose
**Save and start**. The key is kept in `sessionStorage` only and sent only to
that router; the site host pays nothing. Without a key, a clearly labelled
offline demo runs the same site actions deterministically (no model call).

Try: *"Which agent can analyse a CSV spreadsheet, and what does it cost?"* ·
*"Find me a research agent with trust above 90 and show how its trust score is
computed."* · *"Submit a handoff request to the best matching agent for
summarising a contract."* (asks you to confirm first).

## How it conforms (MVP profile 0.3)

| Requirement | Where |
|---|---|
| Public `.json` describing the agent network (§2, §3.3) | `agentcard_directory.network.json` — resolved, data-only Neuro SAN model: `directory_concierge` (front) → `trust_auditor`, `handoff_router`; each agent has `function.description`, JSON-Schema `parameters`, `instructions`, `tools`, and deny-by-default `allow.sly_data` (empty) |
| Manifest indexing networks (§3.3) | `agent-manifest.json` — `name`, `front_man`, `hocon`, `llm_router`, `allowed_peers`, `peer_policy` (closed: no peers), `actions.agentTools`, linking/deployment metadata |
| Runtime that runs the network in the browser (§3.1) | `runtime/runtime.js` — loads manifest + network, validates before any model call (duplicates, missing refs, invalid front agent), runs the agent loop with delegation, bounded depth/steps/time |
| User ↔ agent interface | `index.html` chat + sample queries + activity trace; directory UI updates from the same actions |
| LLM/key configuration, BYOK (§4) | Settings panel; key in `sessionStorage` only, attached only to router requests, deletable; missing key stops model calls with a clear offline-demo path |
| Site actions with effects + confirmation (§3.1) | `site-actions.js` — `search_agents`, `get_agent_card`, `route_task` (read), `submit_handoff_request` (irreversible; runtime shows destination + arguments and requires explicit confirmation); arguments validated against schemas; offered to the model as `website_*` tools |
| Peer-link metadata (§3.3) | `links.json` (empty — no peers), `.well-known/nsdeploy.json`, `agent-mcp.json` (honestly `available: false` for a static bundle), `bridge/action-bridge.html`, `.nojekyll` for GitHub Pages |
| CORS on public files (§3.3/3.4) | `serve.mjs` sends `Access-Control-Allow-Origin: *` on manifest/network/links/directory files; production hosting must do the same over HTTPS |

The agent network interacts with the website through the site actions: answers
are grounded in `agents.json` tool results, and the visible directory
re-renders to show exactly what the agent found or routed.

**Trust score** = `round(100 × (0.15·identityVerified + 0.45·successRate +
0.30·reliability + 0.10·transparentPricing))`. Inputs are published on every
card, so anyone — human or agent — can recompute it; `trust_auditor` does
exactly that. **Routing score** = trust − 2 × price among agents clearing the
visitor's minimum trust.

## Check it

```bash
node check_conformance.mjs                      # files only
node serve.mjs 8080 & node check_conformance.mjs http://127.0.0.1:8080
```

This self-check mirrors the published spec requirements (28 checks served).
It is **not** the official Stage 1 checker
(`conformance/check_site.mjs` in the official repo), which judges run on the
deployed site: it also opens the page in Chrome, runs the network on a real
model with a supplied key, verifies a grounded capability call, the
confirmation before an irreversible action, and that the key goes only to the
router. Run that against the public URL before submitting.

## Files

```
index.html / style.css / site.js   page, chat UI, BYOK settings, directory
agent-manifest.json                network index, router, peer policy, actions
agentcard_directory.network.json   resolved agent network (data only)
runtime/runtime.js                 browser runtime (validation, loop, BYOK)
site-actions.js                    website operations + effect classifications
agents.json / llms.txt             the directory as data
links.json, agent-mcp.json,
.well-known/nsdeploy.json,
bridge/action-bridge.html          linking/discovery metadata
serve.mjs                          local server with CORS headers
check_conformance.mjs              spec self-check
LICENSE                            MIT
```

## Still to do before submission (needs the owner's approval)

1. Deploy publicly over HTTPS with `Access-Control-Allow-Origin: *` on the
   public agent files (e.g. GitHub Pages — `.nojekyll` is included).
2. Publish the source in a public GitHub repository (open-source requirement);
   confirm the LICENSE copyright holder.
3. Run the official `conformance/check_site.mjs` against the deployed URL
   with a real (low-limit) model key; fix anything it flags.
4. Record the <2-minute English demo video and submit on Devpost
   (deadline 2027-01-11 16:00 UTC).

Known simplifications vs the reference runtime: no streaming UI, no MCP
client, no peer-network loading (none are declared; peer policy is closed).
The published files follow the same shapes, so the reference nsDeploy runtime
can be swapped in.
