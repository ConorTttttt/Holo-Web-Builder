/**
 * Deterministic reproduction of the Milestone 1 F7 mechanism, without a conductor.
 *
 * A local WebSocket server mimics holochain 0.7.1's app interface: it reads the
 * `authenticate` frame and, for a bad token, drops the connection with no error
 * frame, here after a configurable delay. With a delay above the client's fixed
 * 10 ms authentication window, stock @holochain/client 0.21.1 reports success
 * from authenticate() and then fails app_info with ClientClosedWithPendingRequests.
 * That was the "unexpected reason" seen in M1. The probe classifies both cases
 * as an explicit rejection.
 */
import { decode, encode } from "@msgpack/msgpack";
import { AppWebsocket } from "@holochain/client";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { classifyError } from "../../shared/app-errors.ts";
import { probeAppToken } from "./app-auth-probe.ts";

const GOOD = [1, 2, 3, 4];
const servers: WebSocketServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

/** Fake app interface. `rejectDelayMs`: delay before dropping a bad-token connection. */
async function fakeAppInterface(rejectDelayMs: number, allowedOrigin = "test-origin"): Promise<string> {
  const wss = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    verifyClient: (info: { origin: string }) => info.origin === allowedOrigin,
  });
  servers.push(wss);
  wss.on("connection", (sock) => {
    let authed = false;
    let rejecting = false;
    sock.on("message", (raw: Buffer) => {
      const msg = decode(raw) as { type: string; id?: number; data: Uint8Array };
      if (rejecting) return; // like the conductor: nothing is processed after a failed auth
      if (!authed) {
        const { token } = decode(msg.data) as { token: number[] };
        if (JSON.stringify(Array.from(token)) === JSON.stringify(GOOD)) authed = true;
        else {
          rejecting = true;
          const t = setTimeout(() => sock.terminate(), rejectDelayMs);
          sock.once("close", () => clearTimeout(t));
        }
        return;
      }
      if (msg.type === "request") {
        const appInfo = { installed_app_id: "x", agent_pub_key: new Uint8Array(39), cell_info: {}, status: { type: "enabled" } };
        sock.send(encode({ type: "response", id: msg.id, data: encode({ type: "app_info", value: appInfo }) }));
      }
    });
  });
  await new Promise<void>((r) => wss.once("listening", () => r()));
  return `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
}

async function stockClientError(url: string, token: number[]): Promise<string> {
  try {
    await AppWebsocket.connect({ url: new URL(url), token, wsClientOptions: { origin: "test-origin" }, defaultTimeout: 3_000 });
    return "connected";
  } catch (e) {
    return (e as { name?: string }).name ?? "unknown";
  }
}

describe("F7: app-token rejection classification", () => {
  it("fast rejection (<10 ms): stock client reports InvalidTokenError; probe reports rejected", async () => {
    const url = await fakeAppInterface(0);
    expect(await stockClientError(url, [9, 9])).toBe("InvalidTokenError");
    expect((await probeAppToken(url, "test-origin", [9, 9], 3_000)).kind).toBe("rejected");
  });

  it("slow rejection (50 ms): stock client mislabels it as ClientClosedWithPendingRequests; probe still reports rejected", async () => {
    const url = await fakeAppInterface(50);
    const name = await stockClientError(url, [9, 9]);
    expect(name).toBe("ClientClosedWithPendingRequests");
    // The old smoke-test classifier only knew "close code N" and timeouts, so this was "category: other".
    expect(classifyError({ name, message: "client closed with pending requests - close event code: 1006, request id: 0" }, "app.connect").code).toBe("NETWORK");
    const probe = await probeAppToken(url, "test-origin", [9, 9], 3_000);
    expect(probe.kind).toBe("rejected");
  });

  it("valid token is accepted", async () => {
    const url = await fakeAppInterface(0);
    expect((await probeAppToken(url, "test-origin", GOOD, 3_000)).kind).toBe("accepted");
  });

  it("a server that never answers yields timeout (inconclusive), not rejected", async () => {
    const url = await fakeAppInterface(60_000);
    const probe = await probeAppToken(url, "test-origin", [9, 9], 300);
    expect(probe.kind).toBe("timeout");
  });

  it("foreign origin fails the upgrade with HTTP 401/400-class status, not an auth result", async () => {
    const url = await fakeAppInterface(0);
    const probe = await probeAppToken(url, "http://evil.example", GOOD, 3_000);
    expect(probe.kind).toBe("connect_failed");
  });

  it("nothing listening yields connect_failed, never rejected", async () => {
    const probe = await probeAppToken("ws://127.0.0.1:9", "test-origin", GOOD, 1_000);
    expect(probe.kind).toBe("connect_failed");
  });
});
