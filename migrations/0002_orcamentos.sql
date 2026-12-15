CREATE TABLE quote_sequences (
    year INTEGER PRIMARY KEY,
    last_number INTEGER NOT NULL CHECK (last_number > 0)
) STRICT;

CREATE TABLE quotes (
    id TEXT PRIMARY KEY,
    year INTEGER NOT NULL REFERENCES quote_sequences(year),
    number INTEGER NOT NULL CHECK (number > 0),
    state TEXT NOT NULL CHECK (state IN ('awaiting', 'contracted', 'declined', 'canceled', 'expired')),
    client TEXT NOT NULL,
    event_type TEXT NOT NULL,
    place TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    event_at INTEGER NOT NULL,
    event_end_at INTEGER NOT NULL CHECK (event_end_at > event_at),
    total_cents INTEGER NOT NULL CHECK (total_cents > 0),
    created_by TEXT NOT NULL,
    request_json TEXT NOT NULL CHECK (json_valid(request_json)),
    snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
    UNIQUE (year, number)
) STRICT;

CREATE INDEX quotes_state_expiry ON quotes (state, expires_at);
CREATE INDEX quotes_recent ON quotes (created_at DESC, id);
