const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const TOTAL_PARTICIPANTS = 50;
const FINALISTS_COUNT = 6;

function createInitialState() {
  const votes = {};
  for (let i = 1; i <= TOTAL_PARTICIPANTS; i++) {
    votes[i] = 0;
  }
  return {
    round: 1, // 1 = 50 участников, 2 = 6 финалистов
    activeNumbers: Array.from({ length: TOTAL_PARTICIPANTS }, (_, i) => i + 1),
    votes,
    voters: {
      1: new Set(),
      2: new Set()
    }
  };
}

let state = createInitialState();

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const map = {};
  header.split(";").forEach((part) => {
    const [k, ...v] = part.trim().split("=");
    if (k) map[k] = decodeURIComponent(v.join("="));
  });
  return map;
}

function getOrCreateVoterId(req, res) {
  const cookies = parseCookies(req);
  if (cookies.voter_id) {
    return cookies.voter_id;
  }
  const newId = crypto.randomBytes(16).toString("hex");
  const isHttps =
    req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket.encrypted);
  const secureAttr = isHttps ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `voter_id=${encodeURIComponent(newId)}; Path=/; Max-Age=86400; SameSite=Lax${secureAttr}`
  );
  return newId;
}

function getPublicState(voterId) {
  const ranked = [...state.activeNumbers].sort(
    (a, b) => (state.votes[b] || 0) - (state.votes[a] || 0)
  );
  const totalVotes = state.activeNumbers.reduce(
    (sum, n) => sum + (state.votes[n] || 0),
    0
  );
  const maxVotes = ranked.length ? state.votes[ranked[0]] || 0 : 0;

  return {
    round: state.round,
    activeNumbers: state.activeNumbers,
    votes: state.votes,
    ranked,
    totalVotes,
    maxVotes,
    hasVoted: state.voters[state.round].has(voterId)
  };
}

function sendJson(res, code, data) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
      if (body.length > 1e5) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = req.url.split("?")[0];
  const voterId = getOrCreateVoterId(req, res);

  if (req.method === "GET" && urlPath === "/") {
    const htmlPath = path.join(__dirname, "public", "index.html");
    fs.readFile(htmlPath, "utf8", (err, content) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Не найден файл public/index.html");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(content);
    });
    return;
  }

  if (req.method === "GET" && urlPath === "/api/state") {
    return sendJson(res, 200, getPublicState(voterId));
  }

  if (req.method === "POST" && urlPath === "/api/vote") {
    try {
      const { number } = await readBody(req);
      const num = Number(number);

      if (!Number.isInteger(num) || !state.activeNumbers.includes(num)) {
        return sendJson(res, 400, { error: "Некорректный номер участника" });
      }

      if (state.voters[state.round].has(voterId)) {
        return sendJson(res, 409, {
          error: "Вы уже проголосовали в этом раунде",
          state: getPublicState(voterId)
        });
      }

      state.voters[state.round].add(voterId);
      state.votes[num] = (state.votes[num] || 0) + 1;

      return sendJson(res, 200, {
        ok: true,
        votedNumber: num,
        state: getPublicState(voterId)
      });
    } catch {
      return sendJson(res, 400, { error: "Ошибка запроса" });
    }
  }

  if (req.method === "POST" && urlPath === "/api/start-round-1") {
    state = createInitialState();
    return sendJson(res, 200, { ok: true, state: getPublicState(voterId) });
  }

  if (req.method === "POST" && urlPath === "/api/start-final") {
    const ranked = [...state.activeNumbers].sort(
      (a, b) => (state.votes[b] || 0) - (state.votes[a] || 0)
    );
    const top6 = ranked.slice(0, FINALISTS_COUNT).sort((a, b) => a - b);
    const freshVotes = {};
    top6.forEach((n) => {
      freshVotes[n] = 0;
    });

    state.round = 2;
    state.activeNumbers = top6;
    state.votes = freshVotes;
    state.voters[2] = new Set();

    return sendJson(res, 200, { ok: true, state: getPublicState(voterId) });
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Forte Masquerade server listening on port ${PORT}`);
});