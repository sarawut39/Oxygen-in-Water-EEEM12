const errorCodes = new Set([
  "AUTH_INVALID", "BAD_ACK", "BAD_ACTION", "BAD_COMMAND", "BAD_CONTROL_LINK", "BAD_CONTROL_STATE",
  "BUSY", "COMMAND_BUSY", "COMMAND_CONFLICT", "COMMAND_EXPIRED", "COMMAND_LIMIT", "CONTROL_DISABLED",
  "DEVICE_OFFLINE", "INTERNAL", "RATE_LIMITED", "SESSION_INVALID", "STATE_CHANGED", "UNCONFIGURED",
]);

export class CommandCheckError extends Error {
  constructor(label, reply) {
    const code = errorCodes.has(reply?.error) ? reply.error : null;
    super(code ? `${label} (${code})` : label);
    this.code = code;
  }
}

export function requireCommandCheck(condition, label, reply) {
  if (!condition) throw new CommandCheckError(label, reply);
}

export async function loginTestOperator(post, password) {
  const reply = await post({ action: "login", password });
  requireCommandCheck(reply.ok === true, "TEST Website Password login rejected", reply);
  requireCommandCheck(/^[0-9a-f]{96}$/.test(reply.session_token ?? ""), "TEST login returned an invalid session format");
  return reply.session_token;
}

export async function checkTestDeviceToken(post, identity, token) {
  // The token is checked before the ACK fields. A deliberately incomplete ACK
  // can prove the credential and control flag without opening a device link.
  const reply = await post({ ...identity, action: "device-command-ack", device_token: token });
  requireCommandCheck(reply.error === "BAD_ACK", "TEST Device Token or command configuration rejected", reply);
}
