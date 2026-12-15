ALTER TABLE events ADD COLUMN legacy_event_id TEXT;

CREATE TABLE google_drive_links (
    resource_key TEXT PRIMARY KEY,
    quote_id TEXT REFERENCES quotes(id),
    drive_id TEXT NOT NULL,
    parent_id TEXT,
    web_url TEXT
) STRICT;

CREATE TABLE google_calendar_links (
    quote_id TEXT NOT NULL REFERENCES quotes(id),
    resource_key TEXT NOT NULL,
    calendar_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    starts_at INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    PRIMARY KEY (quote_id,resource_key)
) STRICT;

CREATE TABLE google_adopted_quotes (
    quote_id TEXT PRIMARY KEY REFERENCES quotes(id)
) STRICT;
