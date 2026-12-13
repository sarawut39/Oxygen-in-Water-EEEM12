const COMMAND_PROPERTY = "EEEM12_COMMANDS_V1";
const CONTROL_PRESENCE = "eeem12-control-presence-v1";
const CONTROL_LINK_MS = 28000;
const COMMAND_WAIT_MS = 25000;
const COMMAND_EXECUTE_MS = 8000;
const COMMAND_ACK_GRACE_MS = 15000;
const COMMAND_KEEP_MS = 300000;
const COMMAND_LIMIT = 12;
const COMMAND_DAILY_LIMIT = 60;
const COMMAND_DAY_MS = 86400000;

function commandState_(state) {
  const switches = ["system_enabled", "mode_auto", "vfd_manual", "motor_running", "valve_open"];
  if (!object_(state) || !switches.every((key) => typeof state[key] === "boolean") ||
      ![50, 60].includes(state.freq_select) || !limit_(state.do_min) || !limit_(state.do_max) ||
      state.do_min >= state.do_max) fail_("BAD_CONTROL_STATE");
  const data = { freq_select: state.freq_select, do_min: state.do_min, do_max: state.do_max };
  for (const key of switches) data[key] = state[key];
  return data;
}

function commandPresence_(now) {
  const cached = CacheService.getScriptCache().get(CONTROL_PRESENCE);
  const presence = cached ? JSON.parse(cached) : null;
  return presence && presence.seen_at_ms <= now && now < presence.valid_until_ms ? presence : null;
}

function commandLink_(body, expected) {
  return body.boot_id === expected.boot_id && body.connection_id === expected.connection_id;
}

function commandEnabled_(props) {
  if (props.getProperty("COMMAND_CONTROL_ENABLED") === "true") return;
  CacheService.getScriptCache().remove(CONTROL_PRESENCE);
  fail_("CONTROL_DISABLED");
}

function commandItems_(props) {
  const ledger = getState_(props, COMMAND_PROPERTY);
  return Array.isArray(ledger.items) ? ledger : { items: [], window_start_ms: 0, count: 0 };
}

function saveCommands_(props, ledger) {
  props.setProperty(COMMAND_PROPERTY, JSON.stringify(ledger));
}

function commandStatus_(item, now) {
  if (item.status === "queued" && now >= item.expires_at_ms) return "expired";
  if (item.status === "dispatched" && now >= item.ack_deadline_ms) return "timed_out";
  return item.status;
}

function commandPublic_(item, now) {
  return {
    command_id: item.command_id, status: commandStatus_(item, now), expires_at_ms: item.expires_at_ms,
    ack_deadline_ms: item.ack_deadline_ms, ...(item.reason ? { reason: item.reason } : {}),
  };
}

function commandValue_(field, value) {
  if (["system_enabled", "mode_auto", "vfd_manual"].includes(field) && typeof value === "boolean") return;
  if (field === "freq_select" && [50, 60].includes(value)) return;
  if (["do_min", "do_max"].includes(field) && limit_(value) &&
      Math.abs(value * 10 - Math.round(value * 10)) < 1e-8) return;
  fail_("BAD_COMMAND");
}

function commandThreshold_(field, value, state) {
  return field === "do_min" ? value < state.do_max : field === "do_max" ? value > state.do_min : true;
}

function sameSetting_(left, right) {
  return finite_(left) && finite_(right) ? Math.abs(left - right) <= 1e-5 : left === right;
}

function commandSubmit_(props, body, now) {
  const session = requireSession_(props, body.session_token, now);
  commandEnabled_(props);
  const id = typeof body.command_id === "string" && /^(\d{13})-[0-9a-f]{32}$/.exec(body.command_id);
  if (!id || +id[1] < now - 90000 || +id[1] > now + 5000) fail_("BAD_COMMAND_ID");
  commandValue_(body.field, body.value);
  const ledger = commandItems_(props);
  ledger.items = ledger.items.filter((item) => now < item.created_at_ms + COMMAND_KEEP_MS);
  for (const item of ledger.items) item.status = commandStatus_(item, now);
  const existing = ledger.items.find((item) => item.command_id === body.command_id);
  if (existing) {
    if (existing.owner !== session.key || !commandLink_(body, existing) ||
        existing.field !== body.field || existing.value !== body.value || existing.expected !== body.expected) {
      fail_("COMMAND_CONFLICT");
    }
    return { ok: true, command: commandPublic_(existing, now) };
  }
  const presence = commandPresence_(now);
  if (!presence || !commandLink_(body, presence)) fail_("DEVICE_OFFLINE");
  if (!sameSetting_(presence.state[body.field], body.expected)) fail_("STATE_CHANGED");
  if (!commandThreshold_(body.field, body.value, presence.state)) fail_("BAD_COMMAND");
  if (ledger.items.some((item) => ["queued", "dispatched"].includes(commandStatus_(item, now)))) {
    fail_("COMMAND_BUSY");
  }
  if (!ledger.window_start_ms || now >= ledger.window_start_ms + COMMAND_DAY_MS) {
    ledger.window_start_ms = now;
    ledger.count = 0;
  }
  if (ledger.items.length >= COMMAND_LIMIT || ledger.count >= COMMAND_DAILY_LIMIT) fail_("COMMAND_LIMIT");
  const item = {
    command_id: body.command_id, boot_id: presence.boot_id, connection_id: presence.connection_id,
    field: body.field, value: body.value, expected: body.expected, owner: session.key, created_at_ms: now,
    expires_at_ms: now + COMMAND_WAIT_MS, ack_deadline_ms: now + COMMAND_WAIT_MS + COMMAND_ACK_GRACE_MS,
    status: "queued",
  };
  ledger.items.push(item);
  ledger.count++;
  saveCommands_(props, ledger);
  return { ok: true, command: commandPublic_(item, now) };
}

function newCommandPresence_(body, now) {
  if (!id_(body.boot_id) || !id_(body.connection_id) || !epoch_(body.timestamp_ms) ||
      body.timestamp_ms < now - 10000 || body.timestamp_ms > now + 5000 ||
      !Number.isSafeInteger(body.poll_seq) || body.poll_seq < 0) fail_("BAD_CONTROL_LINK");
  return {
    boot_id: body.boot_id, connection_id: body.connection_id, poll_seq: body.poll_seq,
    seen_at_ms: now, valid_until_ms: now + CONTROL_LINK_MS, state_at_ms: body.timestamp_ms,
    state: commandState_(body.state),
  };
}

function storePresence_(presence) {
  CacheService.getScriptCache().put(CONTROL_PRESENCE, JSON.stringify(presence), 35);
}

function commandPoll_(props, body, now) {
  const prior = commandPresence_(now);
  const presence = newCommandPresence_(body, now);
  if (prior && (body.timestamp_ms < prior.state_at_ms ||
      (commandLink_(body, prior) && body.poll_seq <= prior.poll_seq))) fail_("BAD_CONTROL_LINK");
  const ledger = commandItems_(props);
  let changed = false;
  for (const candidate of ledger.items) {
    const status = commandStatus_(candidate, now);
    if (status !== candidate.status) {
      candidate.status = status;
      changed = true;
    }
  }
  const item = ledger.items.find((candidate) => ["queued", "dispatched"].includes(candidate.status));
  let command = null;
  if (item) {
    if (!prior || !commandLink_(body, prior) || !commandLink_(body, item)) {
      item.status = "cancelled";
      item.reason = "LINK_CHANGED";
    } else if (item.status === "queued") {
      const owner = getState_(props, SESSION_PROPERTY)[item.owner];
      if (!validSession_(owner, now)) {
        item.status = "cancelled";
        item.reason = "SESSION_REVOKED";
      } else if (!sameSetting_(presence.state[item.field], item.expected)) {
        item.status = "rejected";
        item.reason = "STATE_CHANGED";
      } else if (!commandThreshold_(item.field, item.value, presence.state)) {
        item.status = "rejected";
        item.reason = "THRESHOLD_CHANGED";
      } else {
        item.status = "dispatched";
        item.dispatched_at_ms = now;
        item.execution_deadline_ms = Math.min(now + COMMAND_EXECUTE_MS, item.expires_at_ms);
        command = {
          command_id: item.command_id, boot_id: item.boot_id, connection_id: item.connection_id,
          field: item.field, value: item.value, expected: item.expected, execute_before_ms: item.execution_deadline_ms,
          ack_deadline_ms: item.ack_deadline_ms,
        };
      }
    }
    changed = changed || command !== null || item.status !== "dispatched";
  }
  if (changed) saveCommands_(props, ledger);
  storePresence_(presence);
  return { ok: true, server_time_ms: now, poll_seq: body.poll_seq, command };
}

function commandAck_(props, body, now) {
  if (!["applied", "rejected"].includes(body.status) || !epoch_(body.executed_at_ms) ||
      !epoch_(body.timestamp_ms) || body.timestamp_ms < body.executed_at_ms || body.timestamp_ms > now + 5000) {
    fail_("BAD_ACK");
  }
  const ledger = commandItems_(props);
  const item = ledger.items.find((candidate) => candidate.command_id === body.command_id);
  if (!item || !commandLink_(body, item)) fail_("COMMAND_NOT_FOUND");
  const state = commandState_(body.state);
  const fingerprint = digest_(JSON.stringify([body.status, body.executed_at_ms, body.timestamp_ms, state]));
  if (item.ack) {
    if (item.ack !== fingerprint) fail_("COMMAND_CONFLICT");
    return { ok: true, command_id: item.command_id, status: item.status };
  }
  const presence = commandPresence_(now);
  if (!presence || !commandLink_(body, presence) || commandStatus_(item, now) !== "dispatched" ||
      body.executed_at_ms < Math.max(item.created_at_ms, item.dispatched_at_ms - 5000) ||
      body.executed_at_ms >= item.execution_deadline_ms) fail_("COMMAND_EXPIRED");
  const actual = state[item.field];
  if (body.status === "applied" && !sameSetting_(actual, item.value)) fail_("BAD_ACK");
  item.ack = fingerprint;
  item.status = body.status;
  if (body.status === "rejected") item.reason = "DEVICE_REJECTED";
  saveCommands_(props, ledger);
  if (body.timestamp_ms >= presence.state_at_ms) {
    presence.state_at_ms = body.timestamp_ms;
    presence.state = state;
    storePresence_(presence);
  }
  return { ok: true, command_id: item.command_id, status: item.status };
}

function commandApi_(props, body) {
  if (body.device_id !== DEVICE_ID || body.command_protocol_version !== 1) fail_("BAD_COMMAND");
  return withLock_(() => {
    const now = Date.now();
    if (body.action === "command-submit") return commandSubmit_(props, body, now);
    if (body.action === "command-status") {
      const session = requireSession_(props, body.session_token, now);
      const item = commandItems_(props).items.find((candidate) => candidate.command_id === body.command_id);
      return { ok: true, command: item && item.owner === session.key ? commandPublic_(item, now) : null };
    }
    requireDevice_(props, body.device_token);
    commandEnabled_(props);
    return body.action === "device-command-poll" ? commandPoll_(props, body, now) : commandAck_(props, body, now);
  });
}
