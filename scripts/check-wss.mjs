const url = process.argv[2];
if (!url?.startsWith("wss://")) throw new Error("A wss:// URL is required");
const socket = new WebSocket(url, "mqtt");
const timer = setTimeout(() => {
  console.error("WebSocket upgrade timed out");
  process.exit(1);
}, 8000);
socket.addEventListener("open", () => {
  clearTimeout(timer);
  console.log(`TLS WebSocket upgrade accepted with subprotocol ${socket.protocol}`);
  socket.close();
});
socket.addEventListener("error", () => {
  clearTimeout(timer);
  console.error("TLS WebSocket upgrade failed");
  process.exitCode = 1;
});
