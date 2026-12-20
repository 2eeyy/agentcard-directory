// Minimal browser runtime for the Worldwide Agentic Web MVP profile (0.3).
//
// What it does, per docs/worldwide_agentic_web_mvp_spec.md:
//  - Loads agent-manifest.json, resolves the named network, fetches its
//    resolved .network.json definition (spec 3.2 steps 5-6, 3.3).
//  - Validates the network before any model call: duplicate agent names,
//    missing references and an invalid front agent are rejected (3.1).
//  - Runs the front agent in the browser: model loop, tool calls and
//    agent-to-agent delegation with bounded depth/steps/time (3.1).
//  - Offers registered site actions to the model as website_* tools,
//    validates arguments, and asks the visitor to confirm before a
//    write/irreversible action, showing destination and arguments (3.1).
//  - BYOK: the visitor's key lives in sessionStorage only and is sent
//    only to the selected OpenAI-compatible router, never to a peer
//    site, never in a URL or prompt (section 4). This site declares no
//    peers (peer_policy closed), so no third-party origin is contacted
//    except the visitor's own router.
//  - Without a key, an explicitly labelled offline demo runs the same
//    site actions deterministically. It makes no model call and does
//    not pretend to be the agent network thinking.
//
// It is intentionally small: no streaming UI, no MCP client, no peer
// loading (none are declared). Swap in the reference nsDeploy runtime
// for those; the published files already follow the same shapes.

const LIMITS = { maxDepth: 3, maxSteps: 12, timeoutMs: 90000 };
const KEY_STORAGE = "agentcard.byok"; // sessionStorage: gone when the tab closes

export function loadByok() {
  try { return JSON.parse(sessionStorage.getItem(KEY_STORAGE) || "null"); } catch { return null; }
}
export function saveByok(cfg) {
  if (cfg) sessionStorage.setItem(KEY_STORAGE, JSON.stringify(cfg));
  else sessionStorage.removeItem(KEY_STORAGE);
}

export function validateNetwork(network, frontMan) {
  const errors = [];
  if (!network || !Array.isArray(network.tools) || !network.tools.length) {
    return ["network.tools must be a non-empty array of agent definitions"];
  }
  const names = new Set();
  for (const agent of network.tools) {
    if (!agent.name) errors.push("an agent is missing its name");
    else if (names.has(agent.name)) errors.push(`duplicate agent name: ${agent.name}`);
    else names.add(agent.name);
    if (!agent.function?.description) errors.push(`${agent.name}: missing function.description`);
    if (!agent.instructions) errors.push(`${agent.name}: missing instructions`);
    if (!Array.isArray(agent.tools)) errors.push(`${agent.name}: tools must be an array`);
  }
  if (!names.has(frontMan)) errors.push(`front_man '${frontMan}' is not an agent in the network`);
  for (const agent of network.tools) {
    for (const ref of agent.tools || []) {
      if (typeof ref === "string" && !/^https?:\/\//.test(ref) && !names.has(ref)) {
        errors.push(`${agent.name}: references unknown agent '${ref}'`);
      }
    }
  }
  // Private context is deny-by-default: no sly_data field may pass unless named.
  for (const agent of network.tools) {
    const allow = agent.allow || {};
    for (const dir of ["to_downstream", "to_upstream"]) {
      const fields = allow[dir]?.sly_data;
      if (fields !== undefined && !Array.isArray(fields)) {
        errors.push(`${agent.name}: allow.${dir}.sly_data must be an array`);
      }
    }
  }
  return errors;
}

function checkArgs(schema, args) {
  const errors = [];
  for (const field of schema?.required || []) {
    if (args[field] === undefined || args[field] === "") errors.push(`missing required argument: ${field}`);
  }
  for (const [field, spec] of Object.entries(schema?.properties || {})) {
    if (args[field] === undefined) continue;
    if (spec.type === "string" && typeof args[field] !== "string") errors.push(`${field} must be a string`);
    if (spec.type === "number" && typeof args[field] !== "number") errors.push(`${field} must be a number`);
    if (spec.enum && !spec.enum.includes(args[field])) errors.push(`${field} must be one of ${spec.enum.join(", ")}`);
  }
  return errors;
}

export class Runtime {
  constructor({ manifest, network, actions, confirmAction, onEvent }) {
    this.manifest = manifest;
    this.network = network;
    this.actions = actions;
    this.confirmAction = confirmAction; // async ({name, effect, args}) -> boolean
    this.onEvent = onEvent || (() => {});
    this.agents = new Map(network.tools.map((a) => [a.name, a]));
    this.steps = 0;
    this.deadline = 0;
  }

  static async load({ actions, confirmAction, onEvent }) {
    const manifest = await (await fetch("./agent-manifest.json")).json();
    const entry = manifest.networks?.[0];
    if (!entry) throw new Error("agent-manifest.json declares no networks");
    const network = await (await fetch(new URL(entry.hocon, location.href))).json();
    const errors = validateNetwork(network, entry.front_man);
    if (errors.length) throw new Error(`Invalid network definition:\n- ${errors.join("\n- ")}`);
    const rt = new Runtime({ manifest, network, actions, confirmAction, onEvent });
    rt.entry = entry;
    return rt;
  }

  toolsFor(agent) {
    const tools = [];
    for (const ref of agent.tools || []) {
      const sub = this.agents.get(ref);
      if (sub) {
        tools.push({
          type: "function",
          function: { name: sub.name, description: sub.function.description, parameters: sub.function.parameters || { type: "object", properties: { request: { type: "string" } }, required: ["request"] } },
        });
      }
    }
    for (const action of this.actions) {
      tools.push({
        type: "function",
        function: { name: `website_${action.name}`, description: action.description, parameters: action.parameters },
      });
    }
    return tools;
  }

  async dispatch(agent, call, depth) {
    const name = call.function.name;
    let args = {};
    try { args = JSON.parse(call.function.arguments || "{}"); } catch { return { error: "arguments were not valid JSON" }; }

    if (this.agents.has(name)) {
      if (depth >= LIMITS.maxDepth) return { error: `delegation depth limit (${LIMITS.maxDepth}) reached` };
      this.onEvent({ type: "delegate", from: agent.name, to: name, args });
      const answer = await this.runAgent(name, args.request || JSON.stringify(args), depth + 1);
      return { agent: name, answer };
    }

    const action = this.actions.find((a) => `website_${a.name}` === name);
    if (!action) return { error: `unknown tool: ${name}` };
    const argErrors = checkArgs(action.parameters, args);
    if (argErrors.length) return { error: argErrors.join("; ") };
    if (action.effect !== "read") {
      const ok = await this.confirmAction({ name: action.name, effect: action.effect, args });
      if (!ok) return { error: "The visitor declined to confirm this action. It was not run." };
    }
    this.onEvent({ type: "action", agent: agent.name, name: action.name, args });
    return action.handler(args);
  }

  async runAgent(agentName, request, depth = 0) {
    const agent = this.agents.get(agentName);
    const byok = loadByok();
    const messages = [
      { role: "system", content: agent.instructions },
      { role: "user", content: request },
    ];
    while (true) {
      if (++this.steps > LIMITS.maxSteps) throw new Error(`step limit (${LIMITS.maxSteps}) reached`);
      if (Date.now() > this.deadline) throw new Error("execution time limit reached");
      const res = await fetch(`${byok.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${byok.apiKey}` },
        body: JSON.stringify({ model: byok.model, messages, tools: this.toolsFor(agent), tool_choice: "auto" }),
      });
      if (!res.ok) throw new Error(`model router returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const data = await res.json();
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new Error("model router returned no message");
      messages.push(msg);
      if (!msg.tool_calls?.length) return msg.content || "";
      for (const call of msg.tool_calls) {
        const result = await this.dispatch(agent, call, depth);
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
  }

  async chat(request) {
    const byok = loadByok();
    if (!byok?.apiKey) return { mode: "offline-demo", text: await this.offlineDemo(request) };
    this.steps = 0;
    this.deadline = Date.now() + LIMITS.timeoutMs;
    const text = await this.runAgent(this.entry.front_man, request);
    return { mode: "model", text };
  }

  // No key: run the same grounded site actions deterministically and say so.
  // This keeps the page useful for judges without a key, without faking a model.
  async offlineDemo(request) {
    const text = request.toLowerCase();
    const byName = Object.fromEntries(this.actions.map((a) => [a.name, a]));
    const minTrust = Number(text.match(/trust (?:above|over|>=?)\s*(\d+)/)?.[1] || 0);
    this.onEvent({ type: "offline", request });

    if (/\b(submit|send|hand ?off)\b/.test(text)) {
      const routed = await byName.route_task.handler({ task: request, minTrust });
      if (!routed.selected) return `[Offline demo — no model call] ${routed.note}`;
      const ok = await this.confirmAction({
        name: "submit_handoff_request", effect: "irreversible",
        args: { agentId: routed.selected.id, task: request },
      });
      if (!ok) return "[Offline demo — no model call] You declined, so nothing was submitted.";
      const rec = await byName.submit_handoff_request.handler({ agentId: routed.selected.id, task: request });
      return `[Offline demo — no model call] Handoff request ${rec.id} recorded locally for ${rec.agentName}. ${rec.note}`;
    }
    if (/\b(route|match|best agent|who can|find me)\b/.test(text)) {
      const routed = await byName.route_task.handler({ task: request, minTrust });
      if (!routed.selected) return `[Offline demo — no model call] ${routed.note}`;
      const s = routed.selected;
      return `[Offline demo — no model call] Best match: ${s.name} (trust ${s.trust.score}, $${s.priceUsdPerTask}/task, routing score ${s.routingScore}). ${routed.note} Add your own API key in AI model settings to chat with the agent network itself.`;
    }
    const found = await byName.search_agents.handler({ q: request, sort: "trust" });
    if (!found.count) return "[Offline demo — no model call] No listed agent matched. Try a capability like 'csv', 'research' or 'code review', or add your own API key to chat with the agent network.";
    const top = found.agents.slice(0, 3).map((a) => `${a.name} — ${a.capabilities.join(", ")} — $${a.priceUsdPerTask}/task, trust ${a.trust.score}`).join("\n");
    return `[Offline demo — no model call] Matching sample agents:\n${top}\nAdd your own API key in AI model settings to chat with the agent network itself.`;
  }
}
