ALTER TABLE quotes ADD COLUMN change_id TEXT;
ALTER TABLE quotes ADD COLUMN changed_at INTEGER;

CREATE TABLE events (
    quote_id TEXT PRIMARY KEY REFERENCES quotes(id),
    event_at INTEGER NOT NULL,
    setup_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL CHECK (end_at > event_at),
    cutoff_at INTEGER NOT NULL,
    place TEXT NOT NULL,
    phase TEXT NOT NULL,
    personalization TEXT NOT NULL,
    delivery_due_at INTEGER NOT NULL,
    delivery_at INTEGER,
    gallery_expires_at INTEGER,
    details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
    updated_at INTEGER NOT NULL,
    revision TEXT NOT NULL
) STRICT;

CREATE INDEX events_calendar ON events (setup_at,end_at);

CREATE TABLE installments (
    quote_id TEXT NOT NULL REFERENCES quotes(id),
    number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 13),
    label TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    effective_due_at INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    PRIMARY KEY (quote_id,number)
) STRICT;

CREATE TABLE installment_payments (
    id TEXT PRIMARY KEY,
    quote_id TEXT NOT NULL,
    installment_number INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    paid_at INTEGER NOT NULL,
    method TEXT NOT NULL,
    notes TEXT NOT NULL,
    receipt TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    FOREIGN KEY (quote_id,installment_number) REFERENCES installments(quote_id,number)
) STRICT;

CREATE INDEX installment_payments_collection ON installment_payments (quote_id,installment_number,paid_at);

CREATE TABLE event_reschedules (
    id TEXT PRIMARY KEY,
    quote_id TEXT NOT NULL REFERENCES events(quote_id),
    old_event_at INTEGER NOT NULL,
    new_event_at INTEGER NOT NULL,
    old_place TEXT NOT NULL,
    new_place TEXT NOT NULL,
    reason TEXT NOT NULL,
    changed_by TEXT NOT NULL,
    changed_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sync_jobs (
    quote_id TEXT PRIMARY KEY REFERENCES quotes(id),
    revision TEXT NOT NULL,
    next_attempt_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    alerted_at INTEGER,
    lease_until INTEGER
) STRICT;

CREATE INDEX sync_jobs_due ON sync_jobs (next_attempt_at);
