import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { GoogleTestRequestError, request, verifyGoogleTestDestination } from "./google-test-target.mjs";
import { CommandCheckError, checkTestDeviceToken, loginTestOperator } from "./google-command-access.mjs";

const contract = JSON.parse(readFileSync(new URL("../https-command-contract-v1.json", import.meta.url), "utf8"));
let stage = "TEST destination and workbook";
const mode = process.argv[2];
try {
  let config;
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (line.trim()) config = JSON.parse(line.replace(/^\uFEFF/, ""));
    break;
  }
  const endpoint = await verifyGoogleTestDestination(config);
  const post = (body) => request(endpoint, body);
  const identity = { device_id: contract.device_id, command_protocol_version: contract.command_protocol_version };
  if (mode === "--website-password") {
    stage = "TEST Website Password";
    const session = await loginTestOperator(post, config.password);
    await post({ action: "logout", session_token: session });
    console.log("PASS TEST Website Password");
  } else if (mode === "--device-token") {
    stage = "TEST Device Token";
    await checkTestDeviceToken(post, identity, config.device_token);
    console.log("PASS TEST Device Token and command enable flag");
  } else {
    stage = "TEST command route";
    const reply = await post({ ...identity, action: "device-command-poll" });
    if (reply.error === "BAD_ACTION") {
      console.error('NOT TESTED The existing TEST /exec still returns BAD_ACTION. Update the TEST deployment to the New version containing Code.gs and Commands.gs.');
      process.exitCode = 1;
    } else if (reply.error !== "AUTH_INVALID") {
      console.error('NOT TESTED The TEST command route did not reject the credential-free request as AUTH_INVALID. Check the TEST source and DEVICE_TOKEN_HASH setting.');
      process.exitCode = 1;
    } else {
      const missingSession = await post({ ...identity, action: "command-submit" });
      if (missingSession.error !== "SESSION_INVALID") {
        console.error('NOT TESTED TEST command-submit did not reject the missing session as SESSION_INVALID.');
        process.exitCode = 1;
      } else console.log("PASS TEST workbook attestation and both Command API routes preflight without credentials");
    }
  }
} catch (error) {
  if (error instanceof CommandCheckError) {
    console.error(`FAIL ${error.message}`);
    process.exitCode = error.code === "AUTH_INVALID" ? 3 : 1;
  } else {
    const detail = error instanceof GoogleTestRequestError ? error.message : "Check the existing TEST /exec and TEST Script Properties";
    console.error(`NOT TESTED Unable to verify ${stage}: ${detail}`);
    process.exitCode = 1;
  }
}
