// Site actions for AgentCard Directory.
// The page buttons, the directory UI and the agent runtime all call these
// same handlers. The runtime offers them to the model as website_* tools.
// Each action declares its effect: "read", "write" or "irreversible".
// The runtime validates arguments against the schema and asks the visitor
// to confirm before any irreversible action runs.

let directoryPromise = null;

export function loadDirectory() {
  if (!directoryPromise) {
    directoryPromise = fetch("./agents.json").then((r) => {
      if (!r.ok) throw new Error(`agents.json: HTTP ${r.status}`);
      return r.json();
    });
  }
  return directoryPromise;
}

export function trustScore(trust) {
  return Math.round(
    100 *
      (0.15 * (trust.identityVerified ? 1 : 0) +
        0.45 * trust.successRate +
        0.3 * trust.reliability +
        0.1 * (trust.transparentPricing ? 1 : 0)),
  );
}

function publicCard(a) {
  return {
    id: a.id,
    name: a.name,
    category: a.category,
    summary: a.summary,
    capabilities: a.capabilities,
    priceUsdPerTask: a.priceUsdPerTask,
    avgResponseSec: a.avgResponseSec,
    trust: { ...a.trust, recomputedScore: trustScore(a.trust) },
    handoff: a.handoff,
    languages: a.languages,
    sampleData: true,
  };
}

export const actions = [
  {
    name: "search_agents",
    effect: "read",
    description:
      "Search the AgentCard directory by capability keyword and/or category. Returns matching agent cards with capabilities, price, response time and trust inputs. All listed agents are sample data.",
    parameters: {
      type: "object",
      properties: {
        q: { type: "string", description: "Capability keyword, e.g. 'csv analysis' or 'research'." },
        category: { type: "string", description: "Optional category filter, e.g. 'Data'." },
        sort: { type: "string", enum: ["trust", "price", "speed"], description: "Sort order." },
      },
    },
    async handler({ q = "", category = "", sort = "trust" }) {
      const dir = await loadDirectory();
      const needle = q.toLowerCase();
      let hits = dir.agents.filter((a) => {
        const hay = [a.name, a.category, a.summary, ...a.capabilities].join(" ").toLowerCase();
        return (!needle || needle.split(/\s+/).some((w) => w.length > 2 && hay.includes(w))) &&
          (!category || a.category.toLowerCase() === category.toLowerCase());
      });
      const key = { trust: (a) => -a.trust.score, price: (a) => a.priceUsdPerTask, speed: (a) => a.avgResponseSec }[sort] || ((a) => -a.trust.score);
      hits = hits.sort((x, y) => key(x) - key(y));
      window.__agentcardUI?.showAgents(hits.map((a) => a.id), `Search: ${q || category || "all"}`);
      return { count: hits.length, agents: hits.map(publicCard), sampleData: true };
    },
  },
  {
    name: "get_agent_card",
    effect: "read",
    description:
      "Return one agent's full card by id, including the published trust inputs and the trust score recomputed from them with the public formula.",
    parameters: {
      type: "object",
      properties: { id: { type: "string", description: "Agent id, e.g. 'research-scout'." } },
      required: ["id"],
    },
    async handler({ id }) {
      const dir = await loadDirectory();
      const a = dir.agents.find((x) => x.id === id);
      if (!a) return { error: `No agent with id '${id}'. Known ids: ${dir.agents.map((x) => x.id).join(", ")}` };
      window.__agentcardUI?.showAgents([a.id], `Card: ${a.name}`);
      return { agent: publicCard(a), trustFormula: dir.trustScoreFormula, sampleData: true };
    },
  },
  {
    name: "route_task",
    effect: "read",
    description:
      "Match a task description to candidate agents. Candidates must match the task's keywords and clear the minimum trust score; they are ranked by routing score = trust - 2 * priceUsdPerTask. Returns the selected handoff target and runners-up. Recommendation only: nothing is sent.",
    parameters: {
      type: "object",
      properties: {
        task: { type: "string", description: "The task in plain language." },
        minTrust: { type: "number", description: "Minimum trust score 0-100. Default 0." },
      },
      required: ["task"],
    },
    async handler({ task, minTrust = 0 }) {
      const dir = await loadDirectory();
      const words = task.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
      const scored = dir.agents
        .map((a) => {
          const hay = [a.name, a.category, a.summary, ...a.capabilities].join(" ").toLowerCase();
          const matches = words.filter((w) => hay.includes(w)).length;
          return { a, matches, routingScore: a.trust.score - 2 * a.priceUsdPerTask };
        })
        .filter((s) => s.matches > 0 && s.a.trust.score >= minTrust)
        .sort((x, y) => y.routingScore - x.routingScore);
      if (!scored.length) {
        return { selected: null, candidates: [], note: `No agent matched '${task}' at trust >= ${minTrust}. Try lowering the threshold.`, sampleData: true };
      }
      window.__agentcardUI?.showAgents(scored.map((s) => s.a.id), `Route: ${task}`);
      return {
        selected: { ...publicCard(scored[0].a), routingScore: scored[0].routingScore },
        candidates: scored.slice(1, 4).map((s) => ({ id: s.a.id, name: s.a.name, trust: s.a.trust.score, priceUsdPerTask: s.a.priceUsdPerTask, routingScore: s.routingScore })),
        note: "Recommendation over sample data. No task has been sent or executed.",
        sampleData: true,
      };
    },
  },
  {
    name: "submit_handoff_request",
    effect: "irreversible",
    description:
      "Submit a handoff request for a task to one listed agent. IRREVERSIBLE from the visitor's point of view, so the runtime must show the destination and arguments and get explicit visitor confirmation first. In this demo the listed agents are sample data, so the request is recorded in the visitor's browser only; nothing leaves the page.",
    parameters: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Id of the agent receiving the handoff." },
        task: { type: "string", description: "The task being handed off." },
      },
      required: ["agentId", "task"],
    },
    async handler({ agentId, task }) {
      const dir = await loadDirectory();
      const a = dir.agents.find((x) => x.id === agentId);
      if (!a) return { error: `No agent with id '${agentId}'.` };
      const record = {
        id: `handoff-${Date.now()}`,
        agentId,
        agentName: a.name,
        endpoint: a.handoff.endpoint,
        task,
        status: "recorded-locally-only",
        note: "Sample data: recorded in this browser only. Nothing was sent to the endpoint and no task was executed.",
        at: new Date().toISOString(),
      };
      const log = JSON.parse(sessionStorage.getItem("agentcard.handoffs") || "[]");
      log.push(record);
      sessionStorage.setItem("agentcard.handoffs", JSON.stringify(log));
      window.__agentcardUI?.showHandoff(record);
      return record;
    },
  },
];

export function actionByName(name) {
  return actions.find((a) => a.name === name);
}
