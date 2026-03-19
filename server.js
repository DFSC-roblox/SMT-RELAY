// ─── SMT Relay Server ────────────────────────────────────────────────────────
// Deploy on Render.com (free tier, Web Service, Node runtime).
// Each SMT script instance pings /heartbeat every 10s.
// Any client can GET /users to get the current list of active script users.
//
// Setup on Render:
//   1. Push this file (+ package.json) to a GitHub repo
//   2. New Web Service → connect repo → Runtime: Node → Start command: node server.js
//   3. Copy the URL Render gives you (e.g. https://smt-relay.onrender.com)
//   4. Paste it as SERVER_URL in the Lua script
// ─────────────────────────────────────────────────────────────────────────────

const http = require("http");

const PORT        = process.env.PORT || 3000;
const TIMEOUT_MS  = 30_000;   // remove player if no heartbeat for 30 seconds
const SECRET_KEY  = process.env.SMT_KEY || "smt_secret_change_me";
//  ^ Set SMT_KEY as an environment variable in Render dashboard.
//    Use the same value as SECRET in the Lua script so random people
//    can't spam your server with fake users.

// { playerName: { lastSeen: Date.now(), gameId: string } }
const activeUsers = new Map();

// Remove stale entries every 10 seconds
setInterval(() => {
    const now = Date.now();
    for (const [name, data] of activeUsers) {
        if (now - data.lastSeen > TIMEOUT_MS) {
            activeUsers.delete(name);
            console.log(`[SMT] Removed stale user: ${name}`);
        }
    }
}, 10_000);

// ─── Request router ───────────────────────────────────────────────────────────

function readBody(req) {
    return new Promise((resolve, reject) => {
        let body = "";
        req.on("data", chunk => { body += chunk; });
        req.on("end",  () => resolve(body));
        req.on("error", reject);
    });
}

function send(res, status, obj) {
    const json = JSON.stringify(obj);
    res.writeHead(status, {
        "Content-Type":  "application/json",
        "Access-Control-Allow-Origin": "*",
    });
    res.end(json);
}

const server = http.createServer(async (req, res) => {
    const url    = new URL(req.url, `http://localhost`);
    const path   = url.pathname;
    const method = req.method;

    // ── POST /heartbeat ───────────────────────────────────────────────────────
    // Body: { key, player, gameId }
    // Registers or refreshes a player as an active script user.
    if (method === "POST" && path === "/heartbeat") {
        let body;
        try { body = JSON.parse(await readBody(req)); }
        catch { return send(res, 400, { error: "bad json" }); }

        if (body.key !== SECRET_KEY)
            return send(res, 403, { error: "bad key" });

        if (!body.player || typeof body.player !== "string")
            return send(res, 400, { error: "missing player" });

        const name = body.player.slice(0, 64);   // cap length
        activeUsers.set(name, {
            lastSeen: Date.now(),
            gameId:   String(body.gameId || ""),
        });
        console.log(`[SMT] Heartbeat: ${name}`);
        return send(res, 200, { ok: true });
    }

    // ── DELETE /leave ─────────────────────────────────────────────────────────
    // Body: { key, player }
    // Immediately removes a player (called when script closes).
    if (method === "DELETE" && path === "/leave") {
        let body;
        try { body = JSON.parse(await readBody(req)); }
        catch { return send(res, 400, { error: "bad json" }); }

        if (body.key !== SECRET_KEY)
            return send(res, 403, { error: "bad key" });

        activeUsers.delete(String(body.player || ""));
        return send(res, 200, { ok: true });
    }

    // ── GET /users ────────────────────────────────────────────────────────────
    // Returns list of currently active script users.
    // Optionally filter by gameId: GET /users?gameId=12345
    if (method === "GET" && path === "/users") {
        const filterGame = url.searchParams.get("gameId") || null;
        const list = [];
        for (const [name, data] of activeUsers) {
            if (!filterGame || data.gameId === filterGame) {
                list.push(name);
            }
        }
        return send(res, 200, { users: list });
    }

    // ── GET /health ───────────────────────────────────────────────────────────
    if (method === "GET" && path === "/health") {
        return send(res, 200, { status: "ok", count: activeUsers.size });
    }

    send(res, 404, { error: "not found" });
});

server.listen(PORT, () => {
    console.log(`[SMT] Relay server listening on port ${PORT}`);
});
