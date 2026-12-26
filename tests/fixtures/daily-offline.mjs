import { Socket } from "node:net";

if (process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY)
  throw new Error("Offline test process received a provider credential.");
const deny = () => {
  throw new Error("Unmocked network in offline daily tests.");
};
globalThis.fetch = deny;
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  // Permit the test runner's local IPC sockets only.
  const address = Array.isArray(args[0]) ? args[0][0] : args[0];
  const path = typeof address === "string" ? address : address?.path;
  if (
    typeof path === "string" &&
    (path.startsWith("/") || path.startsWith("\\\\.\\pipe\\"))
  )
    return connect.apply(this, args);
  return deny();
};
