import {
  authenticatedSlipwayJsonRequest,
  authenticatedSlipwayRequest,
  numberValue,
  objectRecord,
  parseRepositorySlug,
  stringValue,
  writeConfirmationRequired,
  writeSourceBindingCommandResponse,
  writeStructuredOrHuman,
  type SlipwayApplicationSourceBindingResponse,
  type SlipwayCliOptions
} from "./session.js";

export interface SlipwayApplicationSourceBindingSetInput {
  applicationRef: string;
  repository: string;
  allowedRefs: string[];
  workflowIdentity: string;
  manifestPath: string;
  expectedRevision?: number;
  reason?: string;
  workflowPublish?: "on" | "off";
  repositoryId?: string;
  yes?: boolean;
  slipwayUrl?: string;
  config?: string;
  json?: boolean;
}

export interface SlipwayApplicationSourceBindingShowInput {
  applicationRef: string;
  slipwayUrl?: string;
  config?: string;
  json?: boolean;
}

// BKLG-20261217-2l4v stores repository_id with CHECK ^[1-9][0-9]{0,19}$.
const REPOSITORY_ID = /^[1-9][0-9]{0,19}$/u;

export async function runSlipwayApplicationSourceBindingSet(
  input: SlipwayApplicationSourceBindingSetInput,
  options: SlipwayCliOptions = {}
): Promise<number> {
  if (!input.yes) {
    return writeConfirmationRequired(
      options,
      input.json,
      "SLIPWAY_APPLICATION_SOURCE_BINDING_SET_CONFIRMATION_REQUIRED",
      "Application source-binding set"
    );
  }

  const parsed = parseSourceBindingSetInput(input);
  if (!parsed.ok) {
    writeStructuredOrHuman(options, input.json, {
      ok: false,
      error: "SLIPWAY_APPLICATION_SOURCE_BINDING_SET_INVALID",
      message: parsed.message,
      applicationRef: input.applicationRef
    }, `Error (SLIPWAY_APPLICATION_SOURCE_BINDING_SET_INVALID): ${parsed.message}`);
    return 1;
  }

  const body: Record<string, unknown> = { binding: parsed.binding };
  if (parsed.reason) body.reason = parsed.reason;
  if (parsed.expectedRevision !== undefined) body.expectedRevision = parsed.expectedRevision;
  if (parsed.workflowPublish) body.workflowPublish = parsed.workflowPublish;
  if (parsed.repositoryId) body.repositoryId = parsed.repositoryId;

  const request = await authenticatedSlipwayJsonRequest<SlipwayApplicationSourceBindingResponse>({
    config: input.config,
    slipwayUrl: input.slipwayUrl,
    json: input.json,
    method: "PUT",
    path: `/api/applications/${encodeURIComponent(input.applicationRef)}/source-binding`,
    wordsOwnRefusals: true,
    body,
    requestErrorCode: "SLIPWAY_APPLICATION_SOURCE_BINDING_SET_FAILED",
    notFoundMessage: "No Liskov CLI session is stored locally.",
    fetchFailedMessage: "could not set Liskov Application source binding"
  }, options);
  if (!request.ok) return request.exitCode;
  return writeSourceBindingCommandResponse({
    applicationRef: input.applicationRef,
    body: request.body,
    errorCode: "SLIPWAY_APPLICATION_SOURCE_BINDING_SET_FAILED",
    failedHuman: `Liskov could not set the source binding for ${input.applicationRef}.`,
    json: input.json,
    options,
    response: request.response,
    sessionFile: request.sessionFile,
    slipwayUrl: request.slipwayUrl,
    successHuman: formatSourceBindingSet(input.applicationRef, request.body)
  });
}

export async function runSlipwayApplicationSourceBindingShow(
  input: SlipwayApplicationSourceBindingShowInput,
  options: SlipwayCliOptions = {}
): Promise<number> {
  const applicationRef = input.applicationRef.trim();
  if (!applicationRef) {
    writeStructuredOrHuman(options, input.json, {
      ok: false,
      error: "SLIPWAY_APPLICATION_SOURCE_BINDING_SHOW_INVALID",
      message: "applicationRef must not be empty"
    }, "Error (SLIPWAY_APPLICATION_SOURCE_BINDING_SHOW_INVALID): a non-empty application ref is required.");
    return 1;
  }

  const request = await authenticatedSlipwayRequest<SlipwayApplicationSourceBindingResponse>({
    config: input.config,
    slipwayUrl: input.slipwayUrl,
    json: input.json,
    path: `/api/applications/${encodeURIComponent(applicationRef)}/source-binding`,
    wordsOwnRefusals: true,
    requestErrorCode: "SLIPWAY_APPLICATION_SOURCE_BINDING_SHOW_FAILED",
    notFoundMessage: "No Liskov CLI session is stored locally.",
    fetchFailedMessage: "could not read Liskov Application source binding"
  }, options);
  if (!request.ok) return request.exitCode;
  return writeSourceBindingCommandResponse({
    applicationRef,
    body: request.body,
    errorCode: "SLIPWAY_APPLICATION_SOURCE_BINDING_SHOW_FAILED",
    failedHuman: `Liskov could not read the source binding for ${applicationRef}.`,
    json: input.json,
    options,
    response: request.response,
    sessionFile: request.sessionFile,
    slipwayUrl: request.slipwayUrl,
    successHuman: formatSourceBindingShow(applicationRef, request.body)
  });
}

function parseSourceBindingSetInput(input: SlipwayApplicationSourceBindingSetInput):
  | {
      ok: true;
      binding: {
        repository: string;
        allowedRefs: string[];
        workflowIdentity: string;
        manifestPath: string;
      };
      expectedRevision: number | undefined;
      reason: string | undefined;
      workflowPublish: "on" | "off" | undefined;
      repositoryId: string | undefined;
    }
  | { ok: false; message: string } {
  if (!input.applicationRef.trim()) return { ok: false, message: "applicationRef must not be empty." };
  let repository: string;
  try {
    repository = parseRepositorySlug(input.repository);
  } catch {
    return { ok: false, message: "--repository must be owner/repo." };
  }
  const allowedRefs = (input.allowedRefs ?? []).map((value) => value.trim()).filter((value) => value.length > 0);
  if (allowedRefs.length === 0) {
    return { ok: false, message: "--allowed-ref must be stated at least once; there is no default." };
  }
  const seen = new Set<string>();
  for (const reference of allowedRefs) {
    if (!reference.startsWith("refs/") || /\s/u.test(reference)) {
      return { ok: false, message: "--allowed-ref values must be exact non-empty refs/... values with no whitespace." };
    }
    if (seen.has(reference)) {
      return { ok: false, message: "--allowed-ref values must not contain duplicates." };
    }
    seen.add(reference);
  }
  const workflowIdentity = input.workflowIdentity.trim();
  if (!workflowIdentity) return { ok: false, message: "--workflow-identity must not be empty." };
  const manifestPath = input.manifestPath.trim();
  if (!manifestPath) return { ok: false, message: "--manifest-path must not be empty." };
  if (
    input.expectedRevision !== undefined
    && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
  ) {
    return { ok: false, message: "--expected-revision must be a non-negative safe integer." };
  }
  const workflowPublish = input.workflowPublish;
  if (workflowPublish !== undefined && workflowPublish !== "on" && workflowPublish !== "off") {
    return { ok: false, message: "--workflow-publish must be on or off." };
  }
  const repositoryId = input.repositoryId?.trim();
  if (input.repositoryId !== undefined && (repositoryId === undefined || !REPOSITORY_ID.test(repositoryId))) {
    return { ok: false, message: "--repository-id must be a positive decimal of at most 20 digits, with no leading zero." };
  }
  if (workflowPublish === "on" && repositoryId === undefined) {
    return { ok: false, message: "--workflow-publish on requires --repository-id." };
  }
  const reason = input.reason?.trim();
  return {
    ok: true,
    binding: { repository, allowedRefs, workflowIdentity, manifestPath },
    expectedRevision: input.expectedRevision,
    reason: reason || undefined,
    workflowPublish,
    repositoryId
  };
}

function formatSourceBindingSet(applicationRef: string, body: SlipwayApplicationSourceBindingResponse | undefined): string {
  const record = objectRecord(body?.sourceBinding);
  const binding = objectRecord(record.binding);
  const revision = numberValue(binding.revision);
  const repository = stringValue(binding.repository) ?? "the bound repository";
  const operation = stringValue(record.operation);
  const sentence = operation === "rotated"
    ? `Rotated source binding to revision ${revision ?? "unknown"} for ${applicationRef} (${repository}).`
    : `Created source binding revision ${revision ?? "unknown"} for ${applicationRef} (${repository}).`;
  return appendLines(sentence, publishingLines(body, "off"));
}

function formatSourceBindingShow(applicationRef: string, body: SlipwayApplicationSourceBindingResponse | undefined): string {
  const record = objectRecord(body?.sourceBinding);
  const binding = objectRecord(record.binding);
  const revision = numberValue(binding.revision);
  const epoch = numberValue(binding.revocationEpoch);
  const repository = stringValue(binding.repository) ?? "the bound repository";
  const sentence = record.revoked === true
    ? `${applicationRef} source binding is revoked (revision ${revision ?? "unknown"}, revocation epoch ${epoch ?? "unknown"}). A later set must name --expected-revision ${revision ?? "N"}.`
    : `${applicationRef} is bound to ${repository} at revision ${revision ?? "unknown"}, revocation epoch ${epoch ?? "unknown"}.`;
  return appendLines(sentence, publishingLines(body, "omit"));
}

function publishingLines(
  body: SlipwayApplicationSourceBindingResponse | undefined,
  whenAbsent: "off" | "omit"
): string[] {
  const record = objectRecord(body?.sourceBinding);
  const workflowPublish = stringValue(record.workflowPublish);
  const repositoryId = stringValue(record.repositoryId);
  const publish = workflowPublish === "on" || workflowPublish === "off"
    ? workflowPublish
    : whenAbsent === "off" ? "off" : undefined;
  const lines: string[] = [];
  if (publish) lines.push(`Workflow publishing: ${publish}`);
  if (repositoryId) lines.push(`Repository id: ${repositoryId}`);
  return lines;
}

function appendLines(sentence: string, lines: string[]): string {
  return lines.length === 0 ? sentence : `${sentence}\n${lines.join("\n")}`;
}
