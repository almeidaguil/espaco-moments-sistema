import type { D1Database } from '@cloudflare/workers-types'
import type { Settings, StoredSettings } from '../shared/domain'
import { HttpError } from './http'

export async function loadSettings(db: D1Database): Promise<StoredSettings> {
  const [commercial, packages, holidays, cities] = await db.batch([
    db.prepare(`SELECT deposit_basis_points AS depositBasisPoints, quote_valid_days AS quoteValidDays,
      settlement_hours AS settlementHours, scrapbook_price_cents AS scrapbookPriceCents,
      gallery_delivery_business_days AS galleryDeliveryBusinessDays, gallery_available_days AS galleryAvailableDays,
      reminder_days AS reminderDays, travel_rate_cents_per_km AS travelRateCentsPerKm,
      travel_origin_city AS travelOriginCity, travel_origin_state AS travelOriginState FROM commercial_settings WHERE id = 1`),
    db.prepare(`SELECT duration_minutes AS durationMinutes, price_cents AS priceCents,
      extra_hour_cents AS extraHourCents, active FROM service_packages ORDER BY duration_minutes`),
    db.prepare('SELECT date, name FROM holidays ORDER BY date'),
    db.prepare(`SELECT state, name, one_way_distance_meters AS oneWayDistanceMeters,
      status FROM logistics_cities ORDER BY state, name`),
  ])

  return {
    commercial: (commercial.results[0] as Settings['commercial'] | undefined) ?? null,
    packages: (packages.results as (Omit<Settings['packages'][number], 'active'> & { active: number })[])
      .map((item) => ({ ...item, active: item.active === 1 })),
    holidays: holidays.results as Settings['holidays'],
    cities: cities.results as Settings['cities'],
  }
}

function unique(values: readonly (number | string)[], description: string) {
  if (values.length !== new Set(values).size) throw new HttpError(422, `Remova ${description} repetidos.`)
}

export async function saveSettings(db: D1Database, settings: Settings) {
  unique(settings.packages.map((item) => item.durationMinutes), 'pacotes com a mesma duração')
  unique(settings.holidays.map((item) => item.date), 'feriados na mesma data')
  unique(settings.cities.map((item) => `${item.state}/${item.name.normalize('NFC').toLocaleLowerCase('pt-BR')}`), 'municípios')

  const c = settings.commercial
  await db.batch([
    db.prepare(`INSERT INTO commercial_settings VALUES(1,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET deposit_basis_points=excluded.deposit_basis_points, quote_valid_days=excluded.quote_valid_days,
      settlement_hours=excluded.settlement_hours, scrapbook_price_cents=excluded.scrapbook_price_cents,
      gallery_delivery_business_days=excluded.gallery_delivery_business_days, gallery_available_days=excluded.gallery_available_days,
      reminder_days=excluded.reminder_days, travel_rate_cents_per_km=excluded.travel_rate_cents_per_km,
      travel_origin_city=excluded.travel_origin_city, travel_origin_state=excluded.travel_origin_state`)
      .bind(c.depositBasisPoints, c.quoteValidDays, c.settlementHours, c.scrapbookPriceCents, c.galleryDeliveryBusinessDays,
        c.galleryAvailableDays, c.reminderDays, c.travelRateCentsPerKm, c.travelOriginCity, c.travelOriginState),
    db.prepare('DELETE FROM service_packages'),
    db.prepare(`INSERT INTO service_packages SELECT value->>'durationMinutes', value->>'priceCents',
      value->>'extraHourCents', value->>'active' FROM json_each(?)`).bind(JSON.stringify(settings.packages)),
    db.prepare('DELETE FROM holidays'),
    db.prepare(`INSERT INTO holidays SELECT value->>'date', value->>'name' FROM json_each(?)`).bind(JSON.stringify(settings.holidays)),
    db.prepare('DELETE FROM logistics_cities'),
    db.prepare(`INSERT INTO logistics_cities SELECT value->>'state', value->>'name', value->>'oneWayDistanceMeters',
      value->>'status' FROM json_each(?)`).bind(JSON.stringify(settings.cities)),
  ])
}
