// server/index.js — Agent Marketplace powered by Groq (free tier)

require("dotenv").config();
const express = require("express");
const Groq = require("groq-sdk");
const path = require("path");
const { AGENTS } = require("./agents");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

app.get("/api/agents", (req, res) => {
  const safeAgents = Object.values(AGENTS).map(({ systemPrompt, ...rest }) => rest);
  res.json({ agents: safeAgents });
});

app.post("/api/run", async (req, res) => {
  const { agentIds, task } = req.body;

  if (!task || !agentIds || agentIds.length === 0) {
    return res.status(400).json({ error: "task and agentIds are required" });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || apiKey === "your_groq_api_key_here") {
    return res.status(500).json({
      error: "GROQ_API_KEY not set. Get a free key at console.groq.com — no credit card needed!"
    });
  }

  for (const id of agentIds) {
    if (!AGENTS[id]) {
      return res.status(400).json({ error: `Unknown agent: ${id}` });
    }
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const groq = new Groq({ apiKey });

  const send = (eventType, data) => {
    res.write(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const bill = [];
  let prevOutput = task;
  const startTime = Date.now();

  send("start", { message: `Pipeline started with ${agentIds.length} agent(s)`, task });

  try {
    for (let i = 0; i < agentIds.length; i++) {
      const agentId = agentIds[i];
      const agent = AGENTS[agentId];

      send("agent_start", {
        agentId,
        agentName: agent.name,
        icon: agent.icon,
        step: i + 1,
        total: agentIds.length
      });

      if (i > 0) {
        send("a2a", {
          from: AGENTS[agentIds[i - 1]].name,
          to: agent.name,
          message: `Passing output from ${AGENTS[agentIds[i - 1]].name} to ${agent.name}`
        });
      }

      const userInput = i === 0
        ? task
        : `[Previous Agent Output]\n${prevOutput}\n\n[Original Task]\n${task}`;

      const completion = await groq.chat.completions.create({
        model: "llama3-8b-8192",
        max_tokens: 1024,
        messages: [
          { role: "system", content: agent.systemPrompt },
          { role: "user", content: userInput }
        ]
      });

      const output = completion.choices[0]?.message?.content || "";
      const tokensUsed = completion.usage?.completion_tokens || agent.estimatedTokens;

      prevOutput = output;
      bill.push({ agentId, agentName: agent.name, icon: agent.icon, tokensUsed, cost: agent.pricePerRun });

      send("agent_done", { agentId, agentName: agent.name, output, tokensUsed, cost: agent.pricePerRun });
    }

    const totalCost = bill.reduce((s, b) => s + b.cost, 0);
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    send("complete", { bill, totalCost, duration, sessionId: Math.random().toString(36).slice(2, 10).toUpperCase() });

  } catch (err) {
    send("error", { message: err.message });
  }

  res.end();
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/index.html"));
});

app.listen(PORT, () => {
  console.log(`\n⚡ Agent Marketplace running at http://localhost:${PORT}`);
  console.log(`   Powered by Groq (free) — llama3-8b-8192`);
  console.log(`   Press Ctrl+C to stop\n`);
});
