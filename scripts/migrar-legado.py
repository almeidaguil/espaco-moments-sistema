"""Validate a local V2.0 workbook. An optional SQL export stays in dados/."""

import argparse
import json
import re
import sqlite3
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parents[1]
ZONE = timezone(timedelta(hours=-3))
STATES = {'Aguardando aprovação': 'awaiting', 'Contratado': 'contracted', 'Não aprovado': 'declined',
          'Cancelado': 'canceled', 'Vencido': 'expired'}
METHODS = {'Pix à vista': 'pix-integral', 'Pix entrada + saldo': 'pix-entrada-saldo',
           'Parcelamento direto': 'parcelamento-direto', 'Cartão': 'cartao'}
DAY = 86_400_000
DETAILS = {12: 'contactPhone', 13: 'contactEmail', 14: 'address', 15: 'mapUrl', 16: 'responsible',
           17: 'responsiblePhone', 18: 'planner', 19: 'plannerPhone', 20: 'power', 21: 'setupAccess',
           22: 'theme', 23: 'palette', 25: 'artworkUrl', 27: 'contractUrl', 29: 'galleryUrl', 32: 'notes'}


def number(value, scale=1):
    return int((Decimal(str(value or 0)) * scale).quantize(Decimal('1'), rounding=ROUND_HALF_UP))


def stamp(value):
    if isinstance(value, str):
        value = datetime.strptime(value, '%d/%m/%Y %H:%M' if ' ' in value else '%d/%m/%Y')
    if isinstance(value, date) and not isinstance(value, datetime):
        value = datetime.combine(value, time.min)
    if not isinstance(value, datetime):
        raise ValueError('Data ausente ou inválida na origem.')
    return int(value.replace(tzinfo=ZONE).timestamp() * 1000)


def optional_stamp(value):
    return stamp(value) if value else None


def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def stable_id(kind, reference):
    return str(uuid5(NAMESPACE_URL, f'espaco-moments/legacy/{kind}/{reference}'))


def file_id(value):
    cleaned = str(value or '').strip()
    if re.fullmatch(r'[A-Za-z0-9_-]{15,}', cleaned):
        return cleaned
    if cleaned.startswith('https://drive.google.com/'):
        match = re.search(r'(?:/d/|/folders/|[?&]id=)([A-Za-z0-9_-]{15,})', cleaned)
        if match:
            return match[1]
    return None


def delivery_deadline(end_at, days):
    local = datetime.fromtimestamp(end_at / 1000, ZONE)
    date_value = local.date()
    while days > 0:
        date_value += timedelta(days=1)
        if date_value.weekday() < 5:
            days -= 1
    return stamp(datetime.combine(date_value, time(23, 59)))


def sql_value(value):
    if value is None:
        return 'NULL'
    if isinstance(value, int):
        return str(value)
    return "'" + str(value).replace('\x00', '').replace("'", "''") + "'"


def add(statements, table, values, conflict='ON CONFLICT DO NOTHING'):
    fields = ','.join(sql_value(item) for item in values)
    statements.append(f'INSERT INTO {table} VALUES ({fields}) {conflict};')


def rows_by_number(sheet, start, columns):
    result = {}
    for row in sheet.iter_rows(min_row=start, max_col=columns, values_only=True):
        if row[0]:
            result.setdefault(str(row[0]).strip(), []).append(row)
    return result


def commercial(book, sql):
    conf, logistics = book['Configurações'], book['Logística']
    status_map = {'A conferir': 'pending', 'Conferida': 'verified', 'Sede — isento': 'exempt'}
    cities = []
    origin = None
    for record in logistics.iter_rows(min_row=15, max_col=5, values_only=True):
        name, distance, _, _, status = record
        if not name:
            continue
        city, state = re.split(r'\s+[–—-]\s+', str(name).strip(), maxsplit=1)
        cities.append((state, city, number(distance, 1000), status_map[status]))
        if status_map[status] == 'exempt' and origin is None:
            origin = (city, state)
    if origin is None:
        raise ValueError('Cidade de origem não identificada na aba Logística.')
    config = [number(conf[f'B{index}'].value, scale) for index, scale in [(10,10000), (12,1), (11,1),
              (9,100), (13,1), (14,1), (15,1)]]
    add(sql, 'commercial_settings', (1, *config, number(logistics['B4'].value, 100), *origin))
    for index in range(5, 8):
        duration = int(str(conf[f'A{index}'].value).split()[0]) * 60
        add(sql, 'service_packages', (duration, number(conf[f'B{index}'].value, 100), number(conf[f'C{index}'].value, 100), 1))
    for city in cities:
        add(sql, 'logistics_cities', city)
    return config[0], config[4], len(cities)


def quote_snapshot(q, deposit, delivery):
    issued, valid, cutoff = stamp(q['issue']), stamp(q['valid']), stamp(q['cutoff'])
    event = stamp(q['eventDate'] + ' ' + q['time'])
    duration = int(q['package'].split()[0]) * 60
    end = event + (duration * 60 + number(q.get('extraHours'), 3600)) * 1000
    parts = [{'dueAt': stamp(row['due']), 'amountCents': int(row['amount'])} for row in q['parts']]
    lines = [{'label': row['label'], 'cents': int(row['amount'])} for row in q['items']]
    if sum(p['amountCents'] for p in parts) != q['total'] or sum(p['cents'] for p in lines) != q['total']:
        raise ValueError('Cronograma ou itens divergem do total no registro antigo.')
    guests = str(q.get('guests', '')).strip()
    draft = {'client': q['client'], 'eventType': q['event'], 'place': q['place'], 'eventAt': event,
             'guests': int(guests) if guests.isdecimal() else None, 'durationMinutes': duration,
             'scrapbookQuantity': number(q.get('scrapbookQty')), 'extraHours': str(q.get('extraHours') or 0),
             'travelCents': 0, 'otherChargesCents': 0, 'cardFeeCents': 0, 'discountCents': 0,
             'paymentMethod': METHODS[q['method']], 'installmentsAfterEntry': max(1, len(parts) - 1)}
    for line in lines:
        for label, field in [('Deslocamento / logística','travelCents'), ('Outros adicionais','otherChargesCents'),
                             ('Acréscimo cartão','cardFeeCents'), ('Desconto','discountCents')]:
            if line['label'] == label:
                draft[field] = abs(line['cents'])
    latest = event if not q['balance'] and parts[-1]['dueAt'] > cutoff else cutoff
    proposal = {'issuedAt': issued, 'validThrough': valid, 'expiresAt': valid + DAY, 'settlesBy': cutoff,
                'earliestDueAt': issued, 'latestDueAt': latest, 'eventEndAt': end, 'totalCents': q['total'],
                'entryCents': q['entry'], 'balanceCents': q['balance'], 'depositBasisPoints': deposit,
                'deliveryBusinessDays': delivery, 'lines': lines, 'payments': parts, 'overlaps': []}
    return draft, proposal


def import_rows(book, sql, rehearse_demos=False):
    actor = 'migracao-planilha'
    deposit, delivery, cities = commercial(book, sql)
    history = rows_by_number(book['Histórico'], 5, 11)
    events = rows_by_number(book['Eventos'], 5, 37)
    finance = rows_by_number(book['Recebimentos'], 9, 10)
    if set(events).difference(history) or set(finance).difference(history):
        raise ValueError('Há fichas ou parcelas sem orçamento correspondente no Histórico.')
    totals = dict(quotes=0, events=0, installments=0, payments=0, drive=0, cities=cities, demos=0, gross=0, received=0)
    for source_ref, history_rows in history.items():
        demo = source_ref.upper().startswith('TESTE')
        if demo:
            totals['demos'] += 1
            if not rehearse_demos:
                continue
        if len(history_rows) != 1 or (not demo and not re.fullmatch(r'\d{4}-\d{4,}', source_ref)):
            raise ValueError('Número inesperado ou repetido no Histórico. Confira antes da importação.')
        row = history_rows[0]
        rec = json.loads(row[10])
        q = rec['q']
        if source_ref != q['id'] or q['total'] != number(row[5], 100):
            raise ValueError('O número ou total visível diverge do registro do Histórico.')
        draft, proposal = quote_snapshot(q, deposit, delivery)
        ref = f'{datetime.fromtimestamp(proposal["issuedAt"] / 1000, ZONE).year}-{9000 + totals["demos"]}' if demo else source_ref
        state = STATES[rec['state']]
        event_rows = events.get(source_ref, [])
        if len(event_rows) > 1 or (state == 'contracted' and not event_rows):
            raise ValueError('A contratação antiga exige uma ficha operacional única.')
        quote_id = stable_id('orcamento', ref)
        year, sequence = map(int, ref.split('-'))
        add(sql, 'quote_sequences', (year, sequence), 'ON CONFLICT(year) DO UPDATE SET last_number=max(last_number,excluded.last_number)')
        add(sql, 'quotes', (quote_id, year, sequence, state, draft['client'], draft['eventType'], draft['place'], proposal['issuedAt'],
             proposal['expiresAt'], draft['eventAt'], proposal['eventEndAt'], proposal['totalCents'], actor,
             packed({'draft': draft, 'payments': proposal['payments']}), packed({'draft': draft, 'proposal': proposal}), None, optional_stamp(row[9])),
            'ON CONFLICT(id) DO NOTHING')
        totals['quotes'] += 1
        totals['gross'] += proposal['totalCents']
        pdf = file_id(rec.get('pdf'))
        if pdf:
            add(sql, 'google_drive_links', ('pdf-' + quote_id, quote_id, pdf, None, f'https://drive.google.com/file/d/{pdf}/view'))
            totals['drive'] += 1
        elif rec.get('pdf'):
            raise ValueError('O vínculo de um PDF antigo tem formato desconhecido.')

        cutoff = proposal['settlesBy']
        if event_rows:
            event = event_rows[0]
            actual_start, actual_end = stamp(event[4]), stamp(event[5])
            if rec.get('operacao'):
                cutoff = stamp(rec['operacao']['cutoff'])
            fields = {key: str(event[i]).strip() for i, key in DETAILS.items() if event[i]}
            add(sql, 'events', (quote_id, actual_start, stamp(event[6]), actual_end, cutoff, str(event[11] or draft['place']),
                 'Cancelado' if state == 'canceled' else event[26], event[24], delivery_deadline(actual_end, delivery), optional_stamp(event[30]),
                 optional_stamp(event[31]), packed(fields), proposal['issuedAt'], stable_id('ficha', ref), event[33]))
            totals['events'] += 1
            folder = file_id(event[34]) or file_id(event[28])
            if folder:
                add(sql, 'google_drive_links', ('event-' + quote_id, quote_id, folder, None, f'https://drive.google.com/drive/folders/{folder}'))
                totals['drive'] += 1

        received_rows = finance.get(source_ref, [])
        parts = {str(item['label']).strip(): (i, item) for i, item in enumerate(q['parts'], 1)}
        if event_rows and len(received_rows) != len(parts):
            raise ValueError('O número de parcelas da contratação diverge do cronograma original.')
        seen = set()
        for receipt in received_rows:
            index, expected = parts[receipt[2].strip()]
            if index in seen or number(receipt[4], 100) != expected['amount']:
                raise ValueError('Parcela repetida ou valor previsto divergente na aba Recebimentos.')
            seen.add(index)
            due_at = stamp(receipt[3])
            ceiling = cutoff + 2 * DAY if not rec.get('operacao') and not q['balance'] and due_at > cutoff else cutoff
            add(sql, 'installments', (quote_id, index, receipt[2], due_at, min(due_at, ceiling), expected['amount']))
            totals['installments'] += 1
            paid = number(receipt[6], 100)
            if paid < 0 or paid > expected['amount']:
                raise ValueError('Valor recebido fora do saldo previsto.')
            if paid:
                add(sql, 'installment_payments', (stable_id('pagamento', f'{ref}/{index}'), quote_id, index, paid, stamp(receipt[5]),
                    'Outro', str(receipt[9] or 'Recebimento acumulado no sistema anterior.'), '', actor, stamp(receipt[5])))
                totals['payments'] += 1
                totals['received'] += paid
        if state == 'contracted':
            add(sql, 'sync_jobs', (quote_id, stable_id('sincronizacao', ref), proposal['issuedAt'], 0, None, None, None))
    return totals


def verify(statements, totals):
    with sqlite3.connect(':memory:') as db:
        db.execute('PRAGMA foreign_keys=ON')
        for migration in sorted((ROOT / 'migrations').glob('*.sql')):
            db.executescript(migration.read_text(encoding='utf-8'))
        content = '\n'.join(statements)
        for _ in range(2):
            db.executescript(content)
            expectations = {'quotes': totals['quotes'], 'events': totals['events'], 'installments': totals['installments'],
                            'installment_payments': totals['payments'], 'google_drive_links': totals['drive'],
                            'logistics_cities': totals['cities'], 'commercial_settings': 1, 'service_packages': 3}
            for table, expected in expectations.items():
                actual = db.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]
                if actual != expected:
                    raise ValueError(f'Contagem divergente em {table}.')
            gross = db.execute('SELECT COALESCE(SUM(total_cents),0) FROM quotes').fetchone()[0]
            received = db.execute('SELECT COALESCE(SUM(amount_cents),0) FROM installment_payments').fetchone()[0]
            if gross != totals['gross'] or received != totals['received']:
                raise ValueError('Totais divergentes após a importação.')
            if db.execute('PRAGMA foreign_key_check').fetchone():
                raise ValueError('Foram encontrados vínculos inconsistentes após a importação.')
            expected_sequences = db.execute('SELECT year, MAX(number) + 1 FROM quotes GROUP BY year ORDER BY year').fetchall()
            next_sequences = db.execute('SELECT year, last_number + 1 FROM quote_sequences ORDER BY year').fetchall()
            if next_sequences != expected_sequences:
                raise ValueError('A numeração não continua no próximo número de cada ano após a importação.')


def main():
    parser = argparse.ArgumentParser(description='Confere e prepara a migração local da planilha Espaço Moments V2.0.')
    parser.add_argument('workbook', type=Path)
    parser.add_argument('--sql-out', type=Path, help='Caminho novo para o SQL privado dentro de dados/.')
    parser.add_argument('--rehearse-demos', action='store_true', help='Inclui registros TESTE apenas no ensaio em memória.')
    options = parser.parse_args()
    if options.rehearse_demos and options.sql_out:
        parser.error('O ensaio demonstrativo não pode gerar SQL de importação.')
    try:
        statements = []
        book = load_workbook(options.workbook, data_only=True, read_only=True)
        try:
            totals = import_rows(book, statements, options.rehearse_demos)
        finally:
            book.close()
        verify(statements, totals)
        if options.sql_out:
            output = options.sql_out.resolve()
            if not output.is_relative_to(ROOT / 'dados'):
                raise ValueError('Escolha um arquivo privado dentro de dados/.')
            output.parent.mkdir(parents=True, exist_ok=True)
            with output.open('x', encoding='utf-8') as target:
                target.write('\n'.join(statements) + '\n')
        counts = ', '.join(f'{key}={totals[key]}' for key in ('quotes','events','installments','payments','drive','cities','demos'))
        print(f'Ensaio local aprovado em duas execuções. {counts}. Totais reconciliados.')
    except (ValueError, KeyError, TypeError, IndexError, OSError, sqlite3.Error) as failure:
        # Some exceptions contain original cell values. Keep local diagnostics free of names and identifiers.
        print(f'Importação interrompida ({type(failure).__name__}). Confira as regras e os dados na cópia de origem.')
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
