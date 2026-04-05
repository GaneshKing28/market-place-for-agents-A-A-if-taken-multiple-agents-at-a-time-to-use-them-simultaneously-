// public/js/app.js — Frontend logic for Agent Marketplace

let allAgents = [];
let selected = [];
let isRunning = false;

// ─── Init ─────────────────────────────────────────────────────────────────────
async function init() {
  try {
    const res = await fetch("/api/agents");
    const data = await res.json();
    allAgents = data.agents;
    renderAgentCards();
  } catch (e) {
    showError("Failed to load agents from server. Is the server running?");
  }
}

// ─── Render agent cards dynamically from API ──────────────────────────────────
function renderAgentCards() {
  const grid = document.getElementById("agentGrid");
  grid.innerHTML = "";

  allAgents.forEach(agent => {
    const card = document.createElement("div");
    card.className = "agent-card";
    card.dataset.id = agent.id;
    card.onclick = () => toggleAgent(agent.id);
    card.innerHTML = `
      <div class="check">✓</div>
      <div class="agent-icon">${agent.icon}</div>
      <div class="agent-name">${agent.name}</div>
      <div class="agent-desc">${agent.description}</div>
      <div class="agent-footer">
        <span class="agent-price">$${agent.pricePerRun.toFixed(3)} / run</span>
        <span class="agent-tokens">~${agent.estimatedTokens} tokens</span>
      </div>
    `;
    grid.appendChild(card);
  });
}

// ─── Agent selection logic ─────────────────────────────────────────────────────
function toggleAgent(id) {
  if (isRunning) return;

  const idx = selected.indexOf(id);
  if (idx !== -1) {
    selected.splice(idx, 1);
  } else {
    if (selected.length >= 3) return; // max 3
    selected.push(id);
  }

  // Update card styles
  document.querySelectorAll(".agent-card").forEach(card => {
    card.classList.toggle("selected", selected.includes(card.dataset.id));
  });

  updateSelectionBar();
  updateRunBtn();
}

// ─── Selection info bar ────────────────────────────────────────────────────────
function updateSelectionBar() {
  const bar = document.getElementById("selBar");

  if (selected.length === 0) {
    bar.innerHTML = `<span>Select 1–3 agents to build your pipeline</span>`;
    return;
  }

  const names = selected.map(id => {
    const a = allAgents.find(ag => ag.id === id);
    return `${a.icon} ${a.name}`;
  });

  let html = `<span>${names.join(" → ")}</span>`;

  if (selected.length >= 2) {
    html += `<span class="a2a-badge">⚡ A→A active</span>`;
  }

  bar.innerHTML = html;
}

function updateRunBtn() {
  document.getElementById("runBtn").disabled = selected.length === 0 || isRunning;
}

// ─── Main pipeline runner ──────────────────────────────────────────────────────
async function runPipeline() {
  const task = document.getElementById("taskInput").value.trim();
  if (!task) {
    document.getElementById("taskInput").focus();
    return;
  }
  if (selected.length === 0 || isRunning) return;

  isRunning = true;
  updateRunBtn();
  hideError();

  // Show pipeline section, reset previous
  const pipelineEl = document.getElementById("pipeline");
  const outputEl = document.getElementById("outputSection");
  pipelineEl.classList.add("show");
  outputEl.classList.remove("show");
  document.getElementById("agentOutputs").innerHTML = "";
  document.getElementById("logBox").innerHTML = "";

  // Build pipe track
  buildPipeTrack();

  // Call server with SSE
  try {
    const res = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentIds: selected, task })
    });

    if (!res.ok) {
      const err = await res.json();
      showError(err.error || "Server error");
      isRunning = false;
      updateRunBtn();
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop(); // keep incomplete line

      for (const line of lines) {
        if (line.startsWith("event:")) {
          const eventType = line.slice(6).trim();
          const nextLine = lines[lines.indexOf(line) + 1] || "";
          if (nextLine.startsWith("data:")) {
            try {
              const data = JSON.parse(nextLine.slice(5).trim());
              handleEvent(eventType, data);
            } catch (_) {}
          }
        }
      }
    }

  } catch (e) {
    showError("Connection failed: " + e.message);
  }

  isRunning = false;
  updateRunBtn();
}

// ─── SSE event handler ─────────────────────────────────────────────────────────
function handleEvent(type, data) {
  switch (type) {
    case "start":
      addLog(`▶ Pipeline started — ${data.message}`, "info");
      break;

    case "agent_start":
      addLog(`[${data.icon} ${data.agentName}] Running (step ${data.step}/${data.total})...`, "agent");
      setPipeStatus(data.agentId, "active", "running...");
      break;

    case "a2a":
      addLog(`⇒ A→A: ${data.message}`, "a2a");
      break;

    case "agent_done":
      addLog(`[${data.agentName}] Done — ${data.tokensUsed} tokens, $${data.cost.toFixed(4)}`, "done");
      setPipeStatus(data.agentId, "done", "done ✓");
      appendAgentOutput(data);
      break;

    case "complete":
      addLog(`✓ Complete in ${data.duration}s — Total: $${data.totalCost.toFixed(4)}`, "done");
      buildBill(data);
      buildCode();
      document.getElementById("outputSection").classList.add("show");
      break;

    case "error":
      addLog(`✗ Error: ${data.message}`, "err");
      showError(data.message);
      break;
  }
}

// ─── Pipeline UI helpers ──────────────────────────────────────────────────────
function buildPipeTrack() {
  const track = document.getElementById("pipeTrack");
  track.innerHTML = "";

  selected.forEach((id, i) => {
    const a = allAgents.find(ag => ag.id === id);
    if (i > 0) {
      track.innerHTML += `<div class="pipe-arrow">→</div>`;
    }
    track.innerHTML += `
      <div class="pipe-step">
        <div class="pipe-box" id="pbox-${id}">
          <div class="icon">${a.icon}</div>
          <div class="name">${a.name}</div>
          <div class="status" id="pstatus-${id}">waiting</div>
        </div>
      </div>
    `;
  });
}

function setPipeStatus(agentId, state, text) {
  const box = document.getElementById(`pbox-${agentId}`);
  const status = document.getElementById(`pstatus-${agentId}`);
  if (!box) return;
  box.className = `pipe-box ${state}`;
  if (status) status.textContent = text;
}

function addLog(msg, cls) {
  const box = document.getElementById("logBox");
  const line = document.createElement("p");
  line.className = `log-line ${cls || ""}`;
  line.textContent = msg;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function appendAgentOutput(data) {
  const container = document.getElementById("agentOutputs");
  const div = document.createElement("div");
  div.className = "out-card";
  div.innerHTML = `
    <div class="out-agent-header">
      <span class="out-agent-icon">${data.icon || ""}</span>
      <span class="out-agent-name">${data.agentName}</span>
      <span class="out-agent-badge">${data.tokensUsed} tokens · $${data.cost.toFixed(4)}</span>
    </div>
    <div class="out-text">${escapeHtml(data.output)}</div>
  `;
  container.appendChild(div);
}

// ─── Bill builder ──────────────────────────────────────────────────────────────
function buildBill(data) {
  const { bill, totalCost, duration, sessionId } = data;
  const card = document.getElementById("billCard");

  const rows = bill.map(b => `
    <div class="bill-row">
      <div class="bill-row-left">
        <span>${b.icon}</span>
        <span>${b.agentName}</span>
      </div>
      <span class="bill-row-meta">${b.tokensUsed} tokens</span>
      <span class="bill-amt">$${b.cost.toFixed(4)}</span>
    </div>
  `).join("");

  card.innerHTML = `
    <div class="bill-header">
      <div class="bill-title">📄 Session bill</div>
      <div class="bill-session">ID: ${sessionId}</div>
    </div>
    ${rows}
    <div class="bill-total">
      <span>Total</span>
      <span class="bill-total-amt">$${totalCost.toFixed(4)}</span>
    </div>
    <div class="bill-meta">${bill.length} agent run(s) · ${duration}s · ${new Date().toLocaleString()}</div>
  `;
}

// ─── Code generator ────────────────────────────────────────────────────────────
function buildCode() {
  const agentNames = selected.map(id => {
    const a = allAgents.find(ag => ag.id === id);
    return a.name;
  });

  const agentArray = selected.map(id => `  "${id}"`).join(",\n");

  const code = `// Auto-generated integration code
// Agents: ${agentNames.join(" → ")}

import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const AGENT_PIPELINE = [
${agentArray}
];

// A→A pipeline runner
async function runAgentPipeline(task) {
  const results = [];
  let input = task;

  for (const agentId of AGENT_PIPELINE) {
    const res = await fetch(\`http://localhost:3000/api/agents\`);
    const { agents } = await res.json();
    const agent = agents.find(a => a.id === agentId);

    console.log(\`\\n[Running] \${agent.name}\`);

    const response = await client.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: agent.systemPrompt,
      messages: [{ role: "user", content: input }]
    });

    const output = response.content.map(b => b.text).join("\\n");
    results.push({ agent: agent.name, output, cost: agent.pricePerRun });
    input = output; // A→A handoff
  }

  const total = results.reduce((s, r) => s + r.cost, 0);
  console.log("\\n=== BILL ===");
  results.forEach(r => console.log(\`\${r.agent}: $\${r.cost.toFixed(4)}\`));
  console.log(\`Total: $\${total.toFixed(4)}\`);

  return { finalOutput: input, results };
}

runAgentPipeline("Your task here").then(console.log);`;

  document.getElementById("codeContent").textContent = code;
}

// ─── Copy button ───────────────────────────────────────────────────────────────
function copyCode() {
  const code = document.getElementById("codeContent").textContent;
  navigator.clipboard.writeText(code).then(() => {
    const btn = document.getElementById("copyBtn");
    btn.textContent = "Copied!";
    btn.classList.add("copied");
    setTimeout(() => {
      btn.textContent = "Copy";
      btn.classList.remove("copied");
    }, 2000);
  });
}

// ─── Reset ─────────────────────────────────────────────────────────────────────
function resetAll() {
  selected = [];
  document.querySelectorAll(".agent-card").forEach(c => c.classList.remove("selected"));
  document.getElementById("pipeline").classList.remove("show");
  document.getElementById("outputSection").classList.remove("show");
  document.getElementById("taskInput").value = "";
  document.getElementById("agentOutputs").innerHTML = "";
  document.getElementById("billCard").innerHTML = "";
  hideError();
  updateSelectionBar();
  updateRunBtn();
}

// ─── Error ─────────────────────────────────────────────────────────────────────
function showError(msg) {
  const box = document.getElementById("errorBox");
  box.textContent = "⚠ " + msg;
  box.classList.add("show");
}

function hideError() {
  document.getElementById("errorBox").classList.remove("show");
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ─── Start ─────────────────────────────────────────────────────────────────────
init();
