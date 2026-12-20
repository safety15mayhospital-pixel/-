# Tenant binding on a shared browser

This document describes the browser-side guard that prevents accidental transfer of one company's local ledger into another company's cloud tenant.

## Stored marker

The browser stores a single local marker:

- `hesabatak_local_data_tenant_v1`: the tenant ID associated with the local ledger data.

The marker is not a credential and must never be treated as proof of authorization. The Worker continues to authenticate the signed session and scopes every protected D1 query and write to the tenant from that session.

## Rules before local-to-cloud writes

1. A module write, multi-module transaction, module restore, or customer/supplier merge compares the session tenant with the local marker.
2. If the marker names a different tenant, the operation is rejected before sending local payload data.
3. If the marker is absent, direct writes are rejected until the client has either:
   - compared the pre-mutation local module with the remote module and found an exact match, or
   - completed an explicit owner-confirmed initialization/import.
4. The ledger adapter marks an unbound device only after every changed module's pre-mutation payload matches the current cloud payload and has an initialized revision.
5. Initialization asks for a separate import confirmation when the local data belongs to another tenant or has no known tenant binding. Existing remote modules with different payloads are never overwritten.

## Legacy whole-company sync

The legacy company-package sync reconciles the current session tenant with the tenant marker when an app page is opened. A tenant switch invalidates the old package baseline. Automatic upload is blocked when the marker differs or is unknown. An explicit manual upload then asks for an additional confirmation. Downloading the current company's cloud snapshot first creates a local safety backup and then updates the marker.

For a genuinely empty browser workspace and an empty remote package, the marker may be initialized to the signed-in tenant without asking the user to import data. Non-empty local data never receives this automatic rebind.

## Limits

This is an accidental-transfer safeguard only. A user can edit browser storage or JavaScript. Authorization and tenant isolation must remain enforced by Worker session validation, current user status, D1 tenant predicates, per-module permissions, and atomic revision checks. The marker must never be used by the server to authorize access.
