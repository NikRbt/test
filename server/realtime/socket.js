const { Server } = require("socket.io");
const { getLeaderboard } = require("../services/leaderboard");

function attachSocket(server, sessionMiddleware) {
  const io = new Server(server);
  io.engine.use(sessionMiddleware);

  io.on("connection", (socket) => {
    const session = socket.request.session;
    if (!session || !session.userId) {
      socket.disconnect(true);
      return;
    }
    socket.join("city");
    io.to("city").emit("presence", { online: io.engine.clientsCount });
    socket.emit("leaderboard:update", { players: getLeaderboard(10) });

    socket.on("disconnect", () => {
      io.to("city").emit("presence", { online: io.engine.clientsCount });
    });
  });

  setInterval(() => {
    io.to("city").emit("leaderboard:update", { players: getLeaderboard(10) });
  }, 30000).unref();

  return io;
}

module.exports = { attachSocket };
