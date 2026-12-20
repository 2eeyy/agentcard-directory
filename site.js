// Page wiring: directory UI + assistant chat. Buttons and the agent
// runtime call the same handlers in site-actions.js.
import { actions, loadDirectory, trustScore } from "./site-actions.js";
import { Runtime, loadByok, saveByok } from "./runtime/runtime.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let directory = null;

function renderCards(agents) {
  $("#cards").innerHTML = agents.map((a) => `
    <article class="card" data-agent-id="${esc(a.id)}">
      <h3>${esc(a.name)}</h3>
      <p class="meta">${esc(a.category)} · $${a.priceUsdPerTask}/task · ~${a.avgResponseSec}s ·
      <span class="trust">trust ${a.trust.score}</span> (recomputed ${trustScore(a.trust)})</p>
      <p>${esc(a.summary)}</p>
      <p class="meta">${a.capabilities.map(esc).join(" · ")}</p>
      <details><summary>The exact JSON an agent reads</summary>
      <pre>${esc(JSON.stringify(a, null, 2))}</pre></details>
    </article>`).join("");
}

window.__agentcardUI = {
  showAgents(ids, label) {
    if (!directory) return;
    const picked = ids.map((id) => directory.agents.find((a) => a.id === id)).filter(Boolean);
    renderCards(picked.length ? picked : directory.agents);
    $("#directory-status").textContent = label ? `${label} — ${picked.length} agent(s) shown.` : "";
  },
  showHandoff(record) {
    trace(`handoff recorded locally: ${record.id} → ${record.agentName} (nothing sent)`);
  },
};

function trace(line) {
  $("#trace").textContent += `${line}\n`;
}

function confirmAction({ name, effect, args }) {
  return new Promise((resolve) => {
    const dialog = $("#confirm-dialog");
    $("#confirm-body").textContent =
      `The assistant wants to run "${name}" (${effect}). ` +
      (name === "submit_handoff_request"
        ? "In this demo the listed agents are sample data, so the request is recorded in your browser only — nothing is sent. "
        : "") +
      "Destination and arguments:";
    $("#confirm-args").textContent = JSON.stringify(args, null, 2);
    dialog.returnValue = "cancel";
    dialog.onclose = () => resolve(dialog.returnValue === "confirm");
    dialog.showModal();
  });
}

let runtime = null;
async function boot() {
  directory = await loadDirectory();
  renderCards(directory.agents);
  runtime = await Runtime.load({
    actions,
    confirmAction,
    onEvent: (e) => {
      if (e.type === "delegate") trace(`↳ delegate ${e.from} → ${e.to}: ${JSON.stringify(e.args)}`);
      if (e.type === "action") trace(`↳ ${e.agent} calls website_${e.name} ${JSON.stringify(e.args)}`);
      if (e.type === "offline") trace("↳ offline demo (no key, no model call)");
    },
  });
  trace(`network loaded: ${runtime.entry.name}, front agent ${runtime.entry.front_man}, ${runtime.network.tools.length} agents`);
  const samples = runtime.entry.sample_queries || [];
  $("#samples").innerHTML = samples.map((q) => `<button type="button">${esc(q)}</button>`).join("");
  $("#samples").addEventListener("click", (e) => {
    if (e.target.tagName === "BUTTON") { $("#chat-input").value = e.target.textContent; $("#chat-form").requestSubmit(); }
  });
  updateByokStatus();
}

function updateByokStatus() {
  const cfg = loadByok();
  $("#byok-status").textContent = cfg?.apiKey
    ? `Key saved for this tab · ${cfg.model} via ${cfg.baseUrl}`
    : "No key saved — offline demo mode.";
  if (cfg) {
    const form = $("#byok-form");
    form.baseUrl.value = cfg.baseUrl; form.model.value = cfg.model;
  }
}

$("#byok-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const apiKey = f.apiKey.value.trim();
  if (apiKey) saveByok({ baseUrl: f.baseUrl.value.trim(), model: f.model.value.trim(), apiKey });
  f.apiKey.value = "";
  updateByokStatus();
});
$("#byok-clear").addEventListener("click", () => { saveByok(null); updateByokStatus(); });

function addMsg(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  $("#chat-log").append(div);
  div.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

$("#chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#chat-input");
  const request = input.value.trim();
  if (!request || !runtime) return;
  input.value = "";
  addMsg("user", request);
  try {
    const { mode, text } = await runtime.chat(request);
    addMsg("agent", text);
    trace(`answer via ${mode}`);
  } catch (err) {
    addMsg("agent", `Something failed: ${err.message}`);
  }
});

$("#search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  await actions.find((a) => a.name === "search_agents").handler({ q: f.q.value, sort: f.sort.value });
});

boot().catch((err) => { trace(`boot failed: ${err.message}`); addMsg("agent", `Could not load the agent network: ${err.message}`); });
