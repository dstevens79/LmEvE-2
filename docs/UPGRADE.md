# Upgrade notes

## Data and recovery

The installer and Connectivity use the same [schema](../server/schema/lmeve-schema.sql). Normal sync no longer runs table migrations. Check that the schema action succeeds before resuming the worker. Existing contract items are preserved. If duplicate keys block an upgrade, reconcile the records before retrying. A database backup is required for rollback of schema changes.

The reserved offline admin must be provisioned explicitly. A missing or unreadable account store no longer creates an account on login. See [recovery instructions](../INSTALLSTEPS.md). The retired token, verification and assignment endpoints return HTTP 410. Use the current web client.

## Payroll

Existing corporations keep their current payroll rules unless a manager explicitly opts in under **Payouts**. Configure the first payroll month in Income first. Managers may choose the current or following UTC month. The UI treats activation as a one-time decision. Earlier months and recorded payments remain intact.

For months under the new rule, a manager confirms matching delivered manufacturing jobs against assignments. A match requires the same corporation, pilot and product and a job started during the assignment. A delivery can cover multiple assignments. Credit stops at the assigned quantity or remaining job output. Only the confirmed fraction earns pay. Marking a task complete alone earns no credit. Research, invention, unassigned production and PI entries do not generate assigned manufacturing pay. Review unmatched jobs and missing rates before recording payment. The app does not transfer ISK.

## Buyback and planetary interaction

Buyback quotes use the installed EVE item catalog and saved prices. Configure a recipient and review rates before accepting submissions. Station prices require explicit refresh. An order is an internal record. The pilot still creates the contract in EVE.

PI defaults and hangars are corporation settings. A manager records deliveries against active assignments. Each entry stores the payout at the assignment rate. Pause assignments with delivery history to preserve it.

Old browser-only contracts, rates, settings and deliveries are excluded from server totals. Keep the old browser profile, check its records against actual contracts and payments, and reconcile outstanding items before entering them in the new system. There is no automatic import.
