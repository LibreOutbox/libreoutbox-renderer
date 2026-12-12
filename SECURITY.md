# Security policy

LibreOutbox handles email addresses, message content and provider credentials, so we treat security
reports as our highest priority.

## Reporting a vulnerability

**Please do not open public issues for security problems.**

- Preferred: use GitHub's private vulnerability reporting ("Report a vulnerability" on the
  [Security tab](https://github.com/libreoutbox/libreoutbox-renderer/security/advisories/new)).
- Alternatively email **security@libreoutbox.com**.

Please include the affected version or commit, a description of the issue and its impact, and steps to
reproduce. We will:

1. acknowledge your report within **3 business days**,
2. confirm the issue and agree on a fix timeline within **10 business days**,
3. release a fix and publish a GitHub Security Advisory (with a CVE when appropriate), crediting you
   unless you prefer to stay anonymous.

We ask you to give us up to **90 days** to release a fix before disclosing publicly, and to avoid
accessing data that is not yours, degrading service for others or social engineering.

## Supported versions

| Version              | Supported |
| -------------------- | --------- |
| latest `1.x` release | ✅        |
| older releases       | ❌        |

## Scope

The renderer executes user-written Handlebars templates. Reports about sandbox escapes, template
code execution, prototype pollution, access to other batches' data, unsafe URLs or active content
(scripts, event handlers, frames) surviving the sanitizer, resource exhaustion that bypasses the
limits, or log leaks of template content or data are especially welcome.

## Hardening guidance for operators

- Run the renderer on an internal network that only the backend can reach; never publish its port.
  Set `LIBREOUTBOX_RENDERER_TOKEN` when the network is shared with other services.
- Keep the container read-only, without capabilities, with `no-new-privileges` and CPU, memory and
  PID limits, as in `compose.yaml`. Do not give it egress.
- Images are signed with Sigstore cosign and ship SLSA build provenance and an SBOM; verify them
  before deploying (the certificate identity is case-sensitive):

  ```sh
  cosign verify ghcr.io/libreoutbox/libreoutbox-renderer:1.0.0 \
    --certificate-identity https://github.com/LibreOutbox/libreoutbox-renderer/.github/workflows/release.yml@refs/heads/main \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com
  gh attestation verify oci://ghcr.io/libreoutbox/libreoutbox-renderer:1.0.0 --owner LibreOutbox
  ```

  Releases after 1.0.0 also attach the SBOM to the GitHub release as a CycloneDX file.
