# Changelog

## Unreleased

- `proof liskov application source-binding set` takes `--workflow-publish on|off` and `--repository-id`. Omit `--workflow-publish` to turn publishing off. `show` and `set` print workflow publishing and, when present, the repository id (BKLG-20261217-k4dy, ADR-0333).

## 0.20.0

- V6 policy publication. The vendored owner policy bundle now registers
  V6 application manifests for publication beside V5
  (`offline-validation-and-publication`); the server still decides when V6
  is accepted (BKLG-20261123-ab14). The bundle is refreshed to the V6
  ingress-health release: native image ingress needs an HTTP readiness
  probe, and an `exec` probe is refused (`invalid_manifest` at
  `/ingress/http/health` or `/ingress/http/health/ready`) while a TCP probe
  is accepted (BKLG-20261126-xyny). Bundle source digest
  `sha256:4f5cba9d543ac34938f52d388f0ccbb5b8e1d457536386c6f0459ffd4c65249b`.
- `proof liskov application signer pair` and the legacy `custody pair` print
  the control-plane URL that Liskov returns (BKLG-20261129-2tdk).
- New self-custody signer verbs. `proof liskov application signer pair APP`
  issues a pairing token and prints the `liskov-self-custody-signer` command
  that connects or replaces your signer. `proof liskov application signer
  unpair APP --yes` removes the paired signer; it needs `--yes` and is
  refused while sign requests are open. The operator pairing command is
  unchanged (BKLG-20261123-1zkf, ADR-0316).
- `proof liskov application signer APP` prints a `Bound address:` line,
  the replaced signers still connected to settle jobs they registered, and
  **Observed funding**: admissions, open reserves, settled jobs, the settled
  amount in ACU with its exact planck, closed jobs whose amount is unknown
  (by reason), unresolved and deregistration holds, or the server's reason
  funding is not reported. An unknown settlement is never shown as zero
  (BKLG-20261123-ddgo). Each signer row shows its version with an update
  advisory, and a `Signer version:` line prints the served minimum
  (BKLG-20261123-ky8s). Funding lists retired signers to reconnect and how
  many launches each one holds (BKLG-20261124-5jq2).
- The V6 customer commands are listed in help: `application signer`,
  `application signer pair`, `application signer unpair`,
  `application placement-plan`, `application placement-refusals`,
  `placement`, `placement manager-fleet` and
  `runtime-ssh attachment endpoints` are no longer hidden, and the README
  documents the signer lifecycle (BKLG-20261123-irb3).
- New `proof liskov application verification show|publish|unpublish
  APP_REF` manages an application's public verification record. `show`
  prints the handle and public URL; `publish` (with `--label` or
  `--clear-label`) and `unpublish` need an organization admin, preview by
  default and write only with `--yes`. These commands send only the
  requested API call and no invocation analytics (BKLG-20261121-jmvv).
- `proof liskov application run` dry-run and confirm output adds one
  sentence after the reserve: the expected USD Service Credit cost per job
  and for the run, or why there is none. `--json` passes the server's
  `expectedCost` through unchanged; when the server sends none, output is as
  before (BKLG-20260926-f88a).

## 0.19.1

- `proof liskov application execution show APP_ID` now also prints each V5
  job's provenance record: the job, its processor, every key that processor
  published (in full), the acknowledgement's chain coordinates with Acurast
  Hub links, the Liskov placement verdict at the acknowledgement, and how the
  job key is held. Hand these to a customer who wants to check a job's signing
  key without Liskov. The read is optional: when it is unavailable, human
  output is as before. One-shot `--json` keeps `explanation` and `schedule`
  and adds `executions` (the served page, or `null`). `--watch` is unchanged
  (BKLG-20261121-76ub).
- The hidden `application placement-refusals` read also prints processor
  criteria and manager reasons beside country, spread and inbound
  (BKLG-20261122-w4uw).

## 0.19.0

- The package now declares the SPDX identifier `FSL-1.1-ALv2` for the same
  Functional Source License (ADR-0317).
- `proof liskov login` opens the complete login URL on Windows. It used
  `cmd /c start`, which cut the URL at the first `&`, so the Console reported
  the user code as missing; it now uses `rundll32 url.dll,FileProtocolHandler`
  with no shell. macOS and Linux are unchanged.
- `proof liskov organization use <display name>` still selects by exact ID or
  slug only (ADR-0047). When the selector matches one membership's display
  name, the `not_a_member` refusal names that organization's slug and ID
  (human text, and a `suggestion` field in `--json`).
- New `proof liskov application workload-revisions APP` reads the registered
  provider artifact and the desired, staged and serving workload revision
  state Liskov reports for an Application. It sends only GET requests and
  always skips analytics (BKLG-20261013-gfnu).
- `proof liskov application artifact upload --kind native_payload --descriptor
  payload.json` uploads an unencrypted native Cargo payload through the
  server-issued private PUT/finalize plan; the server decides whether it is
  accepted. `application manifest validate --export` validates and exports V8
  native-payload manifests offline. V8 policy publication stays refused
  (`v8_production_registration_not_activated`) (BKLG-20261013-buih).
- The vendored owner policy bundle now refuses `deployment.booking` as
  `unknown_field` in V4 through V8 documents, and publication authority lives
  only in that bundle; V5 remains the only publishable policy version
  (BKLG-20261013-qle8, BKLG-20261115-ns72, BKLG-20261118-ouys).
- Hidden `application placement-plan` and `application placement-refusals`
  reads; placement-refusals prints inbound IPv6 reasons beside country and
  spread (BKLG-20261003-eib8, BKLG-20261003-shu8, BKLG-20261119-4kth).

## 0.18.1

- `proof liskov application artifact upload` sends only the `file` part.
  0.18.0 also sent `pinataOptions`, which PROOF's upload service refuses with
  `LIA4010` ("Upload request includes unexpected non-file fields"), so every
  upload failed after the token was issued.
- `proof liskov application artifact upload` refuses `--encryption-mode
  aes-256-gcm-payload-v1` before any request, sends the Liskov-issued token
  only to a well-formed `https` `/pinning/pinFileToIPFS` URL, and prints the
  pinned-publish next step (BKLG-20261027-r7xe).

## 0.18.0

- `proof liskov application import` prints the server's refusal code, reason and error diagnostics in human output; `--json` adds `serverError` and `diagnostics` while retaining its existing error codes and reason. Help names the V5 create → source-binding → policy publication path because V4 manifest import is closed. Repository binding repair hints now use `application set-repository`.
- `proof liskov application publish` prints each publication preflight error (`<code>: <message> (<pointer>)`) under the blocked line in human output, for `--dry-run` and for a confirmed publish; `--json` output is unchanged. Its help names `application policy publish` for retained V5 manifests.
