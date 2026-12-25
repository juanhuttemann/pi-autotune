# Task: Migrate and Fix Event-Sourced Multi-Tenant Billing Ledger (`ledger/`)

This repository implements an event-sourced multi-tenant billing and ledger engine (`ledger/`).
The existing tests (`tests/test_basic.py`) pass, but production replay and reconciliation revealed
**five interacting cross-module defects** during the v1 → v2 event schema migration.

Fix all five defects across `ledger/` while keeping existing public APIs backward-compatible and
leaving no stray temporary files in the workspace.

## Required Behaviour

1. **Legacy v1 → v2 Event Upcasting (`ledger/events.py`):**
   - `upcast_event(raw: dict) -> dict` converts v1 events (missing `schema_version` or
     `schema_version == 1`) into canonical v2 events (`schema_version == 2`):
     - Default missing `tenant_id` to `"default"` and missing `currency` to `"USD"`.
     - Convert float/string dollar fields (`amount`, `unit_price`, `tax_amount`, `discount_amount`)
       into exact integer `*_cents` fields using `Decimal(str(x)) * 100` with `ROUND_HALF_EVEN`
       (never binary float multiplication).
     - Preserve all line items (`lines`) with exact integer `subtotal_cents`, `tax_cents`, and
       `discount_cents` fields; do not drop existing v2 fields or mutate the caller's input dict.
     - Reject negative amounts for `invoice_created` / `refund_issued` with `ValueError`.

2. **Multi-Tenant Idempotency & Snapshot Compaction Equivalence (`ledger/store.py`, `ledger/projector.py`):**
   - Idempotency keys (`idempotency_key`) are scoped **per `tenant_id`**, NOT globally: two
     different tenants using the same `idempotency_key` must both be accepted; the same tenant
     re-sending an `idempotency_key` must be ignored (no duplicate event appended, original
     sequence order preserved).
   - `EventStore.compact(snapshot_seq)` creates a snapshot at `snapshot_seq` and drops compacted
     events, while preserving the per-tenant idempotency key set so duplicates arriving *after*
     compaction are still rejected.
   - **Equivalence invariant:** projecting the full uncompacted log must produce the exact same
     tenant balances, invoice states, refund totals, and void states as projecting from any
     snapshot plus its tail events.

3. **Largest-Remainder Proration & Exact Cent Conservation (`ledger/alloc.py`, `ledger/projector.py`):**
   - `allocate_cents(total_cents: int, weights: dict[str, int | Decimal]) -> dict[str, int]`
     allocates `total_cents` across keys proportional to non-negative weights using the
     **largest-remainder method**:
     - Exact sum invariant: `sum(result.values()) == total_cents` ALWAYS.
     - Tie-breaking for equal fractional remainders: ascending lexicographical key (`line_id`).
     - Reject negative `total_cents`, negative weights, or all-zero weights (when `total_cents > 0`)
       with `ValueError`. If `total_cents == 0`, return `0` for every key.
   - Partial refunds on multi-line invoices must use `allocate_cents` to apportion the refund
     across line net amounts (and proportional tax) so refunded line allocations sum exactly to
     the refund total with zero cent drift.

4. **Invoice Voiding & Over-Refund Protection (`ledger/projector.py`):**
   - Reject (`ValueError`) any `refund_issued` whose `amount_cents` exceeds the invoice's
     remaining refundable balance (`invoice_total_cents - refunded_cents`), or targets a voided
     or nonexistent invoice.
   - `invoice_voided` is idempotent-safe / cannot double-credit: voiding an already-voided
     invoice must raise `ValueError`. Voiding a partially-refunded invoice credits back ONLY the
     remaining unrefunded balance (`invoice_total_cents - refunded_cents`), never the full
     original total.

5. **FX Rate Effective-Timestamp Lookup (`ledger/fx.py`):**
   - `FxTable.convert(amount_cents: int, from_ccy: str, to_ccy: str, at_ms: int) -> int`:
     - Identity conversion (`from_ccy == to_ccy`) returns `amount_cents` unchanged.
     - Selects the rate with the greatest `effective_ms <= at_ms` (exact boundary `effective_ms == at_ms`
       MUST use the new rate).
     - If no rate exists at or before `at_ms` (including when only future rates exist), raise
       `FxRateNotFoundError` — never silently default to `1.0`.
     - Convert using `Decimal` with `ROUND_HALF_EVEN`.

6. **CLI (`ledger/cli.py`):**
   - `python3 -m ledger.cli reconcile <events.jsonl> --currency USD --fx <fx.json>` prints valid
     JSON mapping `tenant_id -> {"balance_cents": int, "invoices": int, "refunded_cents": int, "voided": int}`.
   - All existing and new tests must pass cleanly (`python3 -m unittest discover -s tests`).
