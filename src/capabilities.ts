import { createRequire } from "node:module";

import { cliPublicationPairs, type PolicySchemaPair } from "./application-policy.js";
import type { LiskovOrganizationSummary } from "./organization-client.js";
import {
  LISKOV_ORGANIZATION_ENV,
  OrganizationSelectorError,
  organizationRequestHeaders,
  organizationSelector,
  organizationSelectorRefusal
} from "./organization-context.js";
import {
  canonicalSessionOrganizationId,
  containsSecret,
  normalizeBaseUrl,
  readJsonResponse,
  readSlipwaySession,
  resolveSlipwaySessionFile,
  writeStructuredOrHuman,
  type SlipwayApiSessionResponse,
  type SlipwayCliOptions
} from "./session.js";

export interface LiskovCapabilitiesInput {
  config?: string;
  json?: boolean;
  slipwayUrl?: string;
}

interface CliIdentity {
  package: string;
  version: string;
  policyBundle: { sourceDigest: string; commit: string };
}

interface LocalFacts {
  cli: CliIdentity;
  validates: PolicySchemaPair[];
}

interface ServerPolicy {
  state: "available" | "unavailable";
  reason: string | null;
  generation: string | null;
  publishable: PolicySchemaPair[];
  javascriptLite: "enabled" | "held" | null;
}

interface OrganizationView {
  id: string;
  plan: { id: string };
  features: Record<string, boolean>;
}

interface SuccessBody {
  ok: true;
  cli: CliIdentity;
  policy: {
    validates: PolicySchemaPair[];
    server: ServerPolicy;
    publishable: PolicySchemaPair[];
    javascriptLite: ServerPolicy["javascriptLite"];
  };
  organization: OrganizationView;
}

interface FailureBody {
  ok: false;
  error: string;
  cli: CliIdentity;
  policy: {
    validates: PolicySchemaPair[];
    server: null;
    publishable: null;
    javascriptLite: null;
  };
  organization: null;
}

type Hint = "none" | "login" | "upgrade";

const SERVER_CODE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const UPGRADE_PAIR = "Upgrade the CLI to validate every version this organization publishes.";
const UPGRADE_ROUTE = "Upgrade the CLI; this server does not serve organization capabilities.";

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function localFacts(): LocalFacts {
  const require = createRequire(import.meta.url);
  const pkg = require("../package.json") as { name?: unknown; version?: unknown };
  const source = require("./policy-client-bundle/source.json") as { sourceDigest?: unknown; commit?: unknown };
  if (typeof pkg.name !== "string" || typeof pkg.version !== "string" || pkg.name.length === 0 || pkg.version.length === 0) {
    throw new Error("package.json is missing a name or version");
  }
  if (typeof source.sourceDigest !== "string" || typeof source.commit !== "string" ||
      source.sourceDigest.length === 0 || source.commit.length === 0) {
    throw new Error("policy bundle source.json is missing sourceDigest or commit");
  }
  return {
    cli: {
      package: pkg.name,
      version: pkg.version,
      policyBundle: { sourceDigest: source.sourceDigest, commit: source.commit }
    },
    validates: cliPublicationPairs()
  };
}

function serverCode(body: unknown): string | undefined {
  const error = record(body)?.error;
  return typeof error === "string" && SERVER_CODE.test(error) ? error : undefined;
}

function samePair(left: PolicySchemaPair, right: PolicySchemaPair): boolean {
  return left.schema === right.schema && left.schemaVersion === right.schemaVersion;
}

function intersectPublishable(validates: readonly PolicySchemaPair[], server: readonly PolicySchemaPair[]): PolicySchemaPair[] {
  const publishable: PolicySchemaPair[] = [];
  for (const pair of server) {
    if (publishable.some((kept) => samePair(kept, pair))) continue;
    if (validates.some((known) => samePair(known, pair))) publishable.push({ schema: pair.schema, schemaVersion: pair.schemaVersion });
  }
  return publishable;
}

function formatPairs(pairs: readonly PolicySchemaPair[]): string {
  return pairs.length === 0 ? "none" : pairs.map((pair) => `${pair.schema} ${pair.schemaVersion}`).join(", ");
}

function localLines(facts: LocalFacts): string[] {
  return [
    `CLI ${facts.cli.package} ${facts.cli.version}`,
    `Validates ${formatPairs(facts.validates)}`
  ];
}

function failureBody(facts: LocalFacts, error: string): FailureBody {
  return {
    ok: false,
    error,
    cli: facts.cli,
    policy: { validates: facts.validates, server: null, publishable: null, javascriptLite: null },
    organization: null
  };
}

function failureHuman(facts: LocalFacts, error: string, detail: string, hint: Hint): string {
  const lines = [...localLines(facts), `Error (${error}): ${detail}`];
  if (hint === "login") {
    lines.push(error === "SLIPWAY_SESSION_UNAUTHORIZED"
      ? "Run `proof liskov login` again."
      : "Run `proof liskov login` first.");
  }
  if (hint === "upgrade") lines.push(UPGRADE_ROUTE);
  return lines.join("\n");
}

function present(
  options: SlipwayCliOptions,
  json: boolean | undefined,
  facts: LocalFacts,
  body: SuccessBody | FailureBody,
  human: string,
  secrets: readonly string[],
  exitCode: number
): number {
  if (!containsSecret(body, secrets) && !containsSecret(human, secrets)) {
    writeStructuredOrHuman(options, json, body, human);
    return exitCode;
  }
  const redacted = failureBody(facts, "capabilities_unavailable");
  const redactedHuman = failureHuman(facts, "capabilities_unavailable", "Could not read organization capabilities.", "none");
  if (containsSecret(redacted, secrets) || containsSecret(redactedHuman, secrets)) {
    writeStructuredOrHuman(options, json, { ok: false, error: "capabilities_unavailable" },
      "Error (capabilities_unavailable): Could not read organization capabilities.");
    return 1;
  }
  writeStructuredOrHuman(options, json, redacted, redactedHuman);
  return 1;
}

function finishFailure(
  options: SlipwayCliOptions,
  json: boolean | undefined,
  facts: LocalFacts,
  secrets: readonly string[],
  error: string,
  detail: string,
  hint: Hint
): number {
  return present(options, json, facts, failureBody(facts, error), failureHuman(facts, error, detail, hint), secrets, 1);
}

function decodePairs(value: unknown): PolicySchemaPair[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const pairs: PolicySchemaPair[] = [];
  for (const entry of value) {
    const pair = record(entry);
    if (pair === undefined || typeof pair.schema !== "string" || pair.schema.length === 0) return undefined;
    if (typeof pair.schemaVersion !== "number" || !Number.isInteger(pair.schemaVersion)) return undefined;
    pairs.push({ schema: pair.schema, schemaVersion: pair.schemaVersion });
  }
  return pairs;
}

function decodePolicy(value: unknown): ServerPolicy | undefined {
  const policy = record(value);
  if (policy === undefined) return undefined;
  if (policy.state !== "available" && policy.state !== "unavailable") return undefined;
  if (policy.reason !== null && typeof policy.reason !== "string") return undefined;
  if (policy.generation !== null && typeof policy.generation !== "string") return undefined;
  if (policy.javascriptLite !== null && policy.javascriptLite !== "enabled" && policy.javascriptLite !== "held") return undefined;
  const publishable = decodePairs(policy.publishable);
  if (publishable === undefined) return undefined;
  return {
    state: policy.state,
    reason: policy.reason,
    generation: policy.generation,
    publishable,
    javascriptLite: policy.javascriptLite
  };
}

function decodeFeatures(value: unknown): Record<string, boolean> | undefined {
  const features = record(value);
  if (features === undefined) return undefined;
  const decoded: Record<string, boolean> = {};
  for (const [name, enabled] of Object.entries(features)) {
    if (typeof enabled !== "boolean") return undefined;
    decoded[name] = enabled;
  }
  return decoded;
}

function decodeCapabilities(value: unknown): { policy: ServerPolicy; organization: OrganizationView } | undefined {
  const body = record(value);
  if (body?.ok !== true) return undefined;
  const policy = decodePolicy(body.policy);
  const organization = record(body.organization);
  const plan = record(body.plan);
  const features = decodeFeatures(body.features);
  if (policy === undefined || organization === undefined || plan === undefined || features === undefined) return undefined;
  if (typeof organization.id !== "string" || organization.id.length === 0) return undefined;
  if (typeof plan.id !== "string" || plan.id.length === 0) return undefined;
  return { policy, organization: { id: organization.id, plan: { id: plan.id }, features } };
}

function memberships(value: unknown): LiskovOrganizationSummary[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: LiskovOrganizationSummary[] = [];
  for (const entry of value) {
    const org = record(entry);
    if (org === undefined || typeof org.id !== "string" || typeof org.name !== "string" || typeof org.slug !== "string" ||
        typeof org.isPersonal !== "boolean" || typeof org.role !== "string") {
      return undefined;
    }
    rows.push({
      id: org.id,
      name: org.name,
      slug: org.slug,
      isPersonal: org.isPersonal,
      role: org.role
    });
  }
  return rows;
}

function pathSegment(value: string): boolean {
  return value.length > 0 && value.trim() === value && value !== "." && value !== ".." && !value.includes("/") && !value.includes("\\");
}

async function readJson(
  fetchImpl: typeof fetch,
  url: URL,
  headers: Record<string, string>,
  secrets: readonly string[]
): Promise<{ status: number; body: unknown } | "network" | "refused"> {
  if (containsSecret(url.href, secrets)) return "refused";
  try {
    const response = await fetchImpl(url, { method: "GET", headers, redirect: "error" });
    return { status: response.status, body: await readJsonResponse<unknown>(response, secrets[0]) };
  } catch {
    return "network";
  }
}

export async function runLiskovCapabilities(
  input: LiskovCapabilitiesInput,
  options: SlipwayCliOptions = {}
): Promise<number> {
  const facts = localFacts();
  const env = options.env ?? process.env;
  let selector: string | undefined;
  try {
    selector = organizationSelector(options.organization ?? env[LISKOV_ORGANIZATION_ENV]);
  } catch (error) {
    if (!(error instanceof OrganizationSelectorError)) throw error;
    return finishFailure(options, input.json, facts, [], error.code, error.message, "none");
  }

  const sessionFile = resolveSlipwaySessionFile({ config: input.config, env });
  let saved: Awaited<ReturnType<typeof readSlipwaySession>>;
  try {
    saved = await readSlipwaySession(sessionFile);
  } catch {
    return finishFailure(options, input.json, facts, [], "SLIPWAY_SESSION_READ_FAILED", "Could not read the stored Liskov CLI session.", "none");
  }
  if (saved === undefined || saved.sessionToken.length === 0) {
    return finishFailure(options, input.json, facts, [], "SLIPWAY_SESSION_NOT_FOUND", "No Liskov CLI session is stored locally.", "login");
  }
  const secrets = [saved.sessionToken, encodeURIComponent(saved.sessionToken)];

  let serviceUrl: URL;
  try {
    serviceUrl = new URL(normalizeBaseUrl(input.slipwayUrl ?? saved.slipwayUrl));
  } catch {
    return finishFailure(options, input.json, facts, secrets, "SLIPWAY_SESSION_READ_FAILED", "Check the Liskov service URL.", "none");
  }
  if (serviceUrl.username !== "" || serviceUrl.password !== "" || containsSecret(serviceUrl.origin, secrets)) {
    return finishFailure(options, input.json, facts, secrets, "SLIPWAY_SESSION_READ_FAILED", "Check the Liskov service URL.", "none");
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const session = await readJson(
    fetchImpl,
    new URL("/api/session", serviceUrl),
    organizationRequestHeaders(saved.sessionToken, selector),
    secrets
  );
  if (session === "network") {
    return finishFailure(options, input.json, facts, secrets, "capabilities_unavailable", "Could not read organization capabilities.", "none");
  }
  if (session === "refused") {
    return finishFailure(options, input.json, facts, secrets, "capabilities_unavailable", "Could not read organization capabilities.", "none");
  }
  if (session.status === 401) {
    return finishFailure(options, input.json, facts, secrets, "SLIPWAY_SESSION_UNAUTHORIZED", "Liskov rejected the stored session — it has expired or is no longer valid.", "login");
  }
  const sessionBody = record(session.body) as SlipwayApiSessionResponse | undefined;
  if (session.status !== 200 || sessionBody?.ok !== true || sessionBody.session === undefined) {
    const code = serverCode(session.body);
    if (code === "not_a_member" || code === "invalid_organization_selector") {
      return finishFailure(options, input.json, facts, secrets, code,
        code === "not_a_member"
          ? "The session does not have an active membership matching that exact organization selector."
          : "The organization selector is invalid.",
        "none");
    }
    return finishFailure(options, input.json, facts, secrets, code ?? "SLIPWAY_SESSION_READ_FAILED", "Liskov did not accept the stored CLI session.", "none");
  }

  const organizationId = canonicalSessionOrganizationId(sessionBody);
  if (selector !== undefined && sessionBody.organizationContext?.source !== "request") {
    const rows = memberships(sessionBody.organizations);
    const detail = rows === undefined
      ? "The session does not have an active membership matching that exact organization selector."
      : organizationSelectorRefusal(selector, rows).message.replace(/^Error \(not_a_member\): /u, "");
    return finishFailure(options, input.json, facts, secrets, "not_a_member", detail, "none");
  }
  if (organizationId === undefined || !pathSegment(organizationId) || containsSecret(organizationId, secrets)) {
    return finishFailure(options, input.json, facts, secrets, "LISKOV_ORGANIZATION_SELECTOR_REQUIRED",
      "Provide an organization selector as an argument, with --organization, or through LISKOV_ORGANIZATION.", "none");
  }

  // The capabilities route takes the organization id in the path and does not read a selector header.
  const capabilities = await readJson(
    fetchImpl,
    new URL(`/api/organizations/${encodeURIComponent(organizationId)}/capabilities`, serviceUrl),
    organizationRequestHeaders(saved.sessionToken, undefined),
    secrets
  );
  if (capabilities === "network" || capabilities === "refused") {
    return finishFailure(options, input.json, facts, secrets, "capabilities_unavailable", "Could not read organization capabilities.", "none");
  }
  if (capabilities.status === 401) {
    return finishFailure(options, input.json, facts, secrets, "SLIPWAY_SESSION_UNAUTHORIZED", "Liskov rejected the stored session — it has expired or is no longer valid.", "login");
  }
  if (capabilities.status !== 200) {
    const code = serverCode(capabilities.body);
    // An unknown path is 404 {"ok":false,"error":"not_found"}. A 404 with no
    // error field is the same miss. organization_not_found stays that code.
    if (capabilities.status === 404 && (code === undefined || code === "not_found")) {
      return finishFailure(options, input.json, facts, secrets, "capabilities_unavailable", "Could not read organization capabilities.", "upgrade");
    }
    return finishFailure(options, input.json, facts, secrets, code ?? "capabilities_unavailable",
      code === "organization_not_found" ? "Check the selected organization." : "Could not read organization capabilities.", "none");
  }

  const decoded = decodeCapabilities(capabilities.body);
  if (decoded === undefined) {
    return finishFailure(options, input.json, facts, secrets, "capabilities_unavailable", "Could not read organization capabilities.", "none");
  }
  const publishable = intersectPublishable(facts.validates, decoded.policy.publishable);
  const upgrade = decoded.policy.publishable.some((pair) => !facts.validates.some((known) => samePair(known, pair)));
  const body: SuccessBody = {
    ok: true,
    cli: facts.cli,
    policy: {
      validates: facts.validates,
      server: decoded.policy,
      publishable,
      javascriptLite: decoded.policy.javascriptLite
    },
    organization: decoded.organization
  };
  const publishes = publishable.length === 0 && decoded.policy.publishable.length === 0 && decoded.policy.reason !== null
    ? `Publishes none (${decoded.policy.reason})`
    : `Publishes ${formatPairs(publishable)}`;
  const human = [
    ...localLines(facts),
    publishes,
    `JavaScript Lite: ${decoded.policy.javascriptLite ?? "unavailable"}`,
    `Plan: ${decoded.organization.plan.id}`,
    ...Object.keys(decoded.organization.features).sort().map((name) =>
      `${name}: ${decoded.organization.features[name] ? "on" : "off"}`),
    ...(upgrade ? [UPGRADE_PAIR] : [])
  ].join("\n");
  return present(options, input.json, facts, body, human, secrets, 0);
}
