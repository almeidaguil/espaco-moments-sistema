CREATE TABLE commercial_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    deposit_basis_points INTEGER NOT NULL CHECK (deposit_basis_points BETWEEN 1 AND 9999),
    quote_valid_days INTEGER NOT NULL CHECK (quote_valid_days > 0),
    settlement_hours INTEGER NOT NULL CHECK (settlement_hours >= 0),
    scrapbook_price_cents INTEGER NOT NULL CHECK (scrapbook_price_cents >= 0),
    gallery_delivery_business_days INTEGER NOT NULL CHECK (gallery_delivery_business_days > 0),
    gallery_available_days INTEGER NOT NULL CHECK (gallery_available_days > 0),
    reminder_days INTEGER NOT NULL CHECK (reminder_days >= 0),
    travel_rate_cents_per_km INTEGER NOT NULL CHECK (travel_rate_cents_per_km >= 0),
    travel_origin_city TEXT NOT NULL CHECK (trim(travel_origin_city) <> ''),
    travel_origin_state TEXT NOT NULL CHECK (travel_origin_state GLOB '[A-Z][A-Z]')
) STRICT;

CREATE TABLE service_packages (
    duration_minutes INTEGER PRIMARY KEY CHECK (duration_minutes > 0),
    price_cents INTEGER NOT NULL CHECK (price_cents > 0),
    extra_hour_cents INTEGER NOT NULL CHECK (extra_hour_cents >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE holidays (
    date TEXT PRIMARY KEY CHECK (date(date, '+0 days') IS date),
    name TEXT NOT NULL CHECK (trim(name) <> '')
) STRICT;

CREATE TABLE logistics_cities (
    state TEXT NOT NULL CHECK (state GLOB '[A-Z][A-Z]'),
    name TEXT COLLATE NOCASE NOT NULL CHECK (trim(name) <> ''),
    one_way_distance_meters INTEGER NOT NULL CHECK (one_way_distance_meters >= 0),
    status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'exempt')),
    PRIMARY KEY (state, name)
) STRICT;
