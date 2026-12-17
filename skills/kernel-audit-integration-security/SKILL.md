---
name: kernel-audit-integration-security
description: "- External resources follow the SRI rule below."
license: MIT
---

# Third-Party Browser Integration Security

## Definition of done

- External resources follow the SRI rule below
- CSP expectations are configured and tested

Treat every external frontend resource as untrusted until proven otherwise. This skill exists to stop the LLM from casually adding third-party scripts, embeds, fonts, or public credentials without a security review.

## Non-Negotiables

- Prefer self-hosting over browser-loading a third-party asset when practical.
- A directly loaded CDN asset must be version-pinned, and should carry SRI (`integrity` plus `crossorigin`) or be self-hosted. Exception: when the provider cannot serve a stable hash (for example a vendor script it updates in place), document why and confine it with a narrow CSP origin instead.
- Secret keys never belong in the frontend bundle.
- Frontend integrations must respect the project's CSP and embed policy.
- External widgets and scripts are allowed only with explicit scope and review.

Forbidden behavior:

- Do not add `@latest` or floating CDN references.
- Do not use wildcard CSP or CORS settings as a shortcut for integration pain.
- Do not add iframe or script permissions more broadly than the integration needs.
- Do not normalize risky third-party code just because it is common or convenient.

## Threat Model

The main risks are:

- supply-chain compromise of a remote asset
- credential exposure in the frontend bundle
- XSS or data exfiltration through embeds and scripts
- over-broad browser permissions through CSP, CORS, or iframe allowances

## Required Review

Before approving the integration, answer:

- Is the integration necessary?
- Can it be self-hosted or proxied instead?
- Is the exact version pinned?
- Is SRI available or otherwise replaced with a stronger trust boundary?
- What CSP, iframe, or origin allowances are required?
- Does the integration need a public key, and if so, is that key restricted correctly?
- What user data can the integration read or transmit?

## Enforcement Rules

- CSP should start narrow and expand only to the exact required origins and capabilities.
- Public frontend keys must be restricted by origin or equivalent provider controls.
- CORS decisions belong on the server boundary; never pretend the browser can secure an unsafe backend allowlist.
- Embeds must use the minimum viable sandbox and permissions.

## Pre-Ship Checklist

- [ ] version pinning is explicit
- [ ] SRI or self-hosting decision is documented
- [ ] CSP changes are specific and tested
- [ ] public keys are restricted appropriately
- [ ] iframe or widget permissions are minimal
- [ ] data access and transmission risks are understood

## Guardrails

- Never approve a third-party frontend integration without a security rationale.
- Never let a marketing, analytics, or convenience tool bypass the same review as executable code.
- Never trade away key restriction, CSP narrowness, or embed isolation just to make an integration work faster.
