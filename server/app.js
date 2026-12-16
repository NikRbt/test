require("dotenv").config();
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const helmet = require("helmet");
const session = require("express-session");
const SQLiteStoreFactory = require("connect-sqlite3");
const authRoutes = require("./routes/auth");
const gameRoutes = require("./routes/game");
const { attachSocket } = require("./realtime/socket");

const SQLiteStore = SQLiteStoreFactory(session);
const app = express();
const server = http.createServer(app);
const port = Number(process.env.PORT || 3000);

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false }));

const sessionMiddleware = session({
  store: new SQLiteStore({ db: "sessions.db", dir: path.join(__dirname, "..", "data") }),
  secret: process.env.SESSION_SECRET || "development-only-change-me",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
});
app.use(sessionMiddleware);

app.use("/api/auth", authRoutes);
app.use("/api/game", gameRoutes);
app.use(express.static(path.join(__dirname, "..", "client", "dist")));

app.get("/health", (_req, res) => res.json({ ok: true, name: "Empire City" }));

attachSocket(server, sessionMiddleware);

server.listen(port, () => {
  console.log(`EMPIRE CITY läuft auf http://localhost:${port}`);
});
