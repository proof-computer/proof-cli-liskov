import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { runLiskovCapabilities } from "../src/capabilities.js";
import { saveSlipwaySession } from "../src/session.js";

const TOKEN = "capabilities-session-token-9f3c";
const V5 = { schema: "proof.liskov.application-manifest", schemaVersion: 5 };
const V6 = { schema: "proof.liskov.application-manifest", schemaVersion: 6 };
const V7 = { schema: "proof.liskov.application-manifest", schemaVersion: 7 };
const ORG = { id: "org-1", name: "Example", slug: "example", isPersonal: false, role: "admin" };

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { name: string; version: string };
const source = JSON.parse(readFileSync(new URL("../src/policy-client-bundle/source.json", import.meta.url), "utf8")) as {
  sourceDigest: string;
  commit: string;
};

function sessionBody(sourceName: "session" | "request" = "session"): Record<string, unknown> {
  return {
    ok: true,
    session: { sessionId: "sess-1" },
    organization: ORG,
    organizations: [ORG],
    organizationContext: { source: sourceName, effective: ORG, sessionDefault: ORG }
  };
}

function capabilitiesBody(
  policy: Record<string, unknown>,
  features: Record<string, boolean> = { custodySigner: false, runtimeSshManaged: true }
): Record<string, unknown> {
  return {
    ok: true,
    schema: "organization_capabilities_v1",
    generatedAtMs: 1,
    organization: { id: ORG.id },
    policy,
    plan: { id: "team" },
    features
  };
}

function available(publishable: unknown[], javascriptLite: "held" | "enabled" | null): Record<string, unknown> {
  return { state: "available", reason: null, generation: "98", publishable, javascriptLite };
}

function writer(): { text: string; write: (line: string) => void } {
  const output = {
    text: "",
    write(line: string): void {
      output.text += `${line}\n`;
    }
  };
  return output;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function assertNoToken(text: string): void {
  for (const line of text.split("\n")) assert.equal(line.includes(TOKEN), false);
}

async function savedSession(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "proof-liskov-capabilities-"));
  const sessionFile = path.join(directory, "session.json");
  await saveSlipwaySession({
    version: 1,
    slipwayUrl: "https://liskov.test",
    sessionToken: TOKEN,
    savedAtMs: 0
  }, { config: sessionFile });
  return sessionFile;
}

async function missingSession(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "proof-liskov-capabilities-"));
  return path.join(directory, "missing.json");
}

type Fetch = NonNullable<Parameters<typeof runLiskovCapabilities>[1]["fetchImpl"]>;

function route(
  capabilities: unknown,
  status = 200,
  onRequest?: (url: string, headers: Record<string, string>) => void
): Fetch {
  return async (url, init) => {
    const href = String(url);
    assert.equal(href.includes(TOKEN), false);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    onRequest?.(href, headers);
    if (href === "https://liskov.test/api/session") return jsonResponse(sessionBody(headers["x-liskov-organization"] ? "request" : "session"));
    if (href === "https://liskov.test/api/organizations/org-1/capabilities") {
      assert.equal(headers.authorization, `Bearer ${TOKEN}`);
      return jsonResponse(capabilities, status);
    }
    throw new Error(`unexpected ${href}`);
  };
}

async function invoke(input: {
  config?: string;
  json?: boolean;
  organization?: string;
  fetchImpl?: Fetch;
}): Promise<{ code: number; text: string }> {
  const out = writer();
  const code = await runLiskovCapabilities({
    config: input.config,
    json: input.json
  }, {
    env: {},
    fetchImpl: input.fetchImpl,
    organization: input.organization,
    stdout: out.write
  });
  assertNoToken(out.text);
  return { code, text: out.text };
}

function parsed(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

describe("proof liskov capabilities", () => {
  it("prints cli.version from package.json and policyBundle from source.json", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      json: true,
      fetchImpl: route(capabilitiesBody(available([V5, V6], "held")))
    });
    const body = parsed(result.text);
    const cli = body.cli as { version: string; policyBundle: { sourceDigest: string; commit: string } };
    assert.equal(result.code, 0);
    assert.equal(body.ok, true);
    assert.equal(cli.version, pkg.version);
    assert.deepEqual(cli.policyBundle, { sourceDigest: source.sourceDigest, commit: source.commit });
  });

  it("keeps both versions when the server publishes V5 and V6", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      json: true,
      fetchImpl: route(capabilitiesBody(available([V5, V6], "held")))
    });
    const body = parsed(result.text);
    const policy = body.policy as { validates: unknown; publishable: unknown; javascriptLite: string; server: { state: string } };
    assert.equal(result.code, 0);
    assert.equal(body.ok, true);
    assert.deepEqual(policy.validates, [V5, V6]);
    assert.deepEqual(policy.publishable, [V5, V6]);
    assert.equal(policy.javascriptLite, "held");
    assert.equal(policy.server.state, "available");
    assert.deepEqual(body.organization, {
      id: "org-1",
      plan: { id: "team" },
      features: { custodySigner: false, runtimeSshManaged: true }
    });
  });

  it("publishes only V5 when that is all the server publishes, and the two lists differ", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      json: true,
      fetchImpl: route(capabilitiesBody(available([V5], null)))
    });
    const policy = parsed(result.text).policy as { validates: unknown; publishable: unknown; javascriptLite: null };
    assert.equal(result.code, 0);
    assert.deepEqual(policy.validates, [V5, V6]);
    assert.deepEqual(policy.publishable, [V5]);
    assert.notDeepEqual(policy.publishable, policy.validates);
    assert.equal(policy.javascriptLite, null);
  });

  it("leaves out a server pair the bundle lacks and tells the operator to upgrade the CLI", async () => {
    const config = await savedSession();
    const json = await invoke({
      config,
      json: true,
      fetchImpl: route(capabilitiesBody(available([V6, V7], "held")))
    });
    const human = await invoke({
      config,
      fetchImpl: route(capabilitiesBody(available([V6, V7], "held")))
    });
    const policy = parsed(json.text).policy as { publishable: unknown };
    assert.deepEqual(policy.publishable, [V6]);
    assert.equal(JSON.stringify(policy.publishable).includes("\"schemaVersion\":7"), false);
    assert.match(human.text, /Publishes proof\.liskov\.application-manifest 6/u);
    assert.equal(human.text.includes("schemaVersion 7") || human.text.includes("application-manifest 7"), false);
    assert.match(human.text, /Upgrade the CLI/u);
  });

  it("keeps an unavailable generation_missing read, with nothing guessed as publishable", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      json: true,
      fetchImpl: route(capabilitiesBody({
        state: "unavailable",
        reason: "generation_missing",
        generation: null,
        publishable: [],
        javascriptLite: null
      }))
    });
    const body = parsed(result.text);
    const policy = body.policy as { server: { state: string; reason: string; generation: null }; publishable: unknown; javascriptLite: null };
    assert.equal(result.code, 0);
    assert.equal(body.ok, true);
    assert.equal(body.error, undefined);
    assert.equal(policy.server.state, "unavailable");
    assert.equal(policy.server.reason, "generation_missing");
    assert.equal(policy.server.generation, null);
    assert.deepEqual(policy.publishable, []);
    assert.equal(policy.javascriptLite, null);
    assert.notEqual(body.organization, null);
  });

  it("reports no stored session without calling the server", async () => {
    const config = await missingSession();
    let called = false;
    const result = await invoke({
      config,
      json: true,
      fetchImpl: async () => {
        called = true;
        throw new Error("fetch should not run");
      }
    });
    const body = parsed(result.text);
    const policy = body.policy as { validates: unknown; server: null; publishable: null };
    assert.equal(called, false);
    assert.equal(result.code, 1);
    assert.equal(body.ok, false);
    assert.equal(body.error, "SLIPWAY_SESSION_NOT_FOUND");
    assert.deepEqual(policy.validates, [V5, V6]);
    assert.equal(policy.server, null);
    assert.equal(policy.publishable, null);
    assert.equal(body.organization, null);
    const human = await invoke({ config });
    assert.match(human.text, /proof liskov login/u);
    assert.match(human.text, /CLI @proof-computer\/proof-cli-liskov/u);
  });

  it("separates an older server's 404 from organization_not_found", async () => {
    const config = await savedSession();
    const olderBodies = [{ ok: false }, { ok: false, error: "not_found" }];
    const olderResults: Array<Record<string, unknown>> = [];
    for (const olderBody of olderBodies) {
      const older = await invoke({
        config,
        json: true,
        fetchImpl: route(olderBody, 404)
      });
      const olderHuman = await invoke({
        config,
        fetchImpl: route(olderBody, 404)
      });
      const body = parsed(older.text);
      assert.equal(older.code, 1);
      assert.equal(body.ok, false);
      assert.equal(body.error, "capabilities_unavailable");
      assert.match(olderHuman.text, /Upgrade the CLI/u);
      olderResults.push(body);
    }
    const unknown = await invoke({
      config,
      json: true,
      fetchImpl: route({ ok: false, error: "organization_not_found" }, 404)
    });
    const unknownHuman = await invoke({
      config,
      fetchImpl: route({ ok: false, error: "organization_not_found" }, 404)
    });
    const unknownBody = parsed(unknown.text);
    assert.equal(unknown.code, 1);
    assert.equal(unknownBody.ok, false);
    assert.equal(unknownBody.error, "organization_not_found");
    for (const body of [...olderResults, unknownBody]) {
      const policy = body.policy as { server: null; publishable: null; validates: unknown };
      assert.equal(policy.server, null);
      assert.equal(policy.publishable, null);
      assert.deepEqual(policy.validates, [V5, V6]);
      assert.equal(body.organization, null);
    }
    assert.notEqual(olderResults[0]?.error, unknownBody.error);
    assert.notEqual(olderResults[1]?.error, unknownBody.error);
    assert.equal(/upgrade/iu.test(unknownHuman.text), false);
  });

  it("reports a network error as capabilities_unavailable", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      json: true,
      fetchImpl: async () => {
        throw new Error("network down");
      }
    });
    const body = parsed(result.text);
    const policy = body.policy as { server: null; publishable: null; validates: unknown };
    assert.equal(result.code, 1);
    assert.equal(body.ok, false);
    assert.equal(body.error, "capabilities_unavailable");
    assert.equal(policy.server, null);
    assert.equal(policy.publishable, null);
    assert.deepEqual(policy.validates, [V5, V6]);
    assert.equal(body.organization, null);
    assert.equal(/upgrade/iu.test(result.text), false);
  });

  it("reports a session with no selected organization", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      json: true,
      fetchImpl: async (url) => {
        const href = String(url);
        assert.equal(href.includes(TOKEN), false);
        if (href.endsWith("/api/session")) return jsonResponse({ ok: true, session: { sessionId: "sess-1" }, organizations: [] });
        throw new Error(`unexpected ${href}`);
      }
    });
    const body = parsed(result.text);
    const policy = body.policy as { validates: unknown; server: null; publishable: null };
    assert.equal(result.code, 1);
    assert.equal(body.ok, false);
    assert.equal(body.error, "LISKOV_ORGANIZATION_SELECTOR_REQUIRED");
    assert.deepEqual(policy.validates, [V5, V6]);
    assert.equal(policy.server, null);
    assert.equal(policy.publishable, null);
    assert.equal(body.organization, null);
  });

  it("refuses a selector the session did not apply", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      json: true,
      organization: "other",
      fetchImpl: async (url) => {
        const href = String(url);
        assert.equal(href.includes(TOKEN), false);
        if (!href.endsWith("/api/session")) throw new Error(`unexpected ${href}`);
        return jsonResponse({
          ok: true,
          session: { sessionId: "sess-1" },
          organization: ORG,
          organizations: [ORG],
          organizationContext: { source: "session", effective: ORG, sessionDefault: ORG }
        });
      }
    });
    const body = parsed(result.text);
    assert.equal(result.code, 1);
    assert.equal(body.ok, false);
    assert.equal(body.error, "not_a_member");
    assert.equal((body.policy as { server: null }).server, null);
    assert.equal(body.organization, null);
    assert.equal(result.text.includes(TOKEN), false);
  });

  it("resolves a slug to the organization id before the capabilities URL", async () => {
    const config = await savedSession();
    const urls: string[] = [];
    let capabilitiesAuthorization = "";
    const result = await invoke({
      config,
      json: true,
      organization: "example",
      fetchImpl: route(capabilitiesBody(available([V5, V6], "held")), 200, (href, headers) => {
        urls.push(href);
        if (href.endsWith("/capabilities")) capabilitiesAuthorization = headers.authorization ?? "";
        if (href.endsWith("/api/session")) assert.equal(headers["x-liskov-organization"], "example");
      })
    });
    assert.equal(result.code, 0);
    assert.deepEqual(urls, [
      "https://liskov.test/api/session",
      "https://liskov.test/api/organizations/org-1/capabilities"
    ]);
    assert.equal(capabilitiesAuthorization, `Bearer ${TOKEN}`);
    assert.equal(urls.some((url) => url.includes("example")), false);
  });

  it("prints the same facts as short lines", async () => {
    const config = await savedSession();
    const result = await invoke({
      config,
      fetchImpl: route(capabilitiesBody(available([V5, V6], "held")))
    });
    assert.equal(result.code, 0);
    assert.match(result.text, new RegExp(`CLI ${pkg.name} ${pkg.version}`, "u"));
    assert.match(result.text, /Validates proof\.liskov\.application-manifest 5, proof\.liskov\.application-manifest 6/u);
    assert.match(result.text, /Publishes proof\.liskov\.application-manifest 5, proof\.liskov\.application-manifest 6/u);
    assert.match(result.text, /JavaScript Lite: held/u);
    assert.match(result.text, /Plan: team/u);
    assert.match(result.text, /custodySigner: off/u);
    assert.match(result.text, /runtimeSshManaged: on/u);
  });

  it("no output line of any case contains the stored session token", async () => {
    const config = await savedSession();
    const missing = await missingSession();
    const outputs = [
      await invoke({ config, json: true, fetchImpl: route(capabilitiesBody(available([V5, V6], "held"))) }),
      await invoke({ config, fetchImpl: route(capabilitiesBody(available([V5], null))) }),
      await invoke({ config, fetchImpl: route(capabilitiesBody(available([V7], null))) }),
      await invoke({ config, json: true, fetchImpl: route({ ok: false }, 404) }),
      await invoke({ config, fetchImpl: route({ ok: false, error: "organization_not_found" }, 404) }),
      await invoke({ config, json: true, fetchImpl: async () => { throw new Error(`down ${TOKEN}`); } }),
      await invoke({ config: missing, json: true, fetchImpl: async () => { throw new Error("unused"); } }),
      await invoke({
        config,
        json: true,
        fetchImpl: async (url) => {
          const href = String(url);
          if (href.endsWith("/api/session")) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
          throw new Error(`unexpected ${href}`);
        }
      })
    ];
    for (const result of outputs) assertNoToken(result.text);
    const unauthorized = parsed(outputs[7]?.text ?? "");
    assert.equal(unauthorized.error, "SLIPWAY_SESSION_UNAUTHORIZED");
    assert.equal(unauthorized.ok, false);
  });
});
