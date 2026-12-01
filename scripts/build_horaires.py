#!/usr/bin/env python3
"""
Transforme le GTFS TXIK TXAK en fichiers JSON légers pour le widget horaires.

Usage : python3 build_horaires.py <gtfs.zip> <dossier_sortie> [--controle]

  --controle : refuse de publier (code de sortie 1) si le GTFS paraît anormal.
               Le dossier de sortie n'est remplacé qu'une fois les contrôles réussis.

Sorties :
  index.json        métadonnées du flux + liste des lignes et directions
  lignes/<id>.json  pour une ligne : calendrier des services, arrêts et passages par direction

Principes :
  - Le calendrier (calendar + calendar_dates) est déplié côté serveur : chaque service
    devient une chaîne de 0/1, un caractère par jour depuis la date de début du flux.
    Le widget n'a qu'à lire le caractère du jour choisi.
  - Les heures sont stockées en minutes depuis minuit du jour de service (peuvent
    dépasser 1440 pour les passages après minuit).
  - Les passages sans montée ni descente (pickup_type=1 et drop_off_type=1) sont exclus.
  - Les arrêts sur demande (pickup_type=3) sont marqués.
"""
import csv, io, json, sys, zipfile, datetime, collections, os, re, shutil, tempfile
from zoneinfo import ZoneInfo

MIN_LIGNES = 40          # en dessous, on considère le flux comme incomplet
MARGE_VALIDITE_JOURS = 7 # le flux doit rester valable au moins une semaine
PARIS = ZoneInfo('Europe/Paris')

WD = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']


def read(z, name):
    with z.open(name) as f:
        return list(csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig')))


def d(s):
    return datetime.date(int(s[:4]), int(s[4:6]), int(s[6:]))


def minutes(hms):
    h, m, _ = hms.split(':')
    return int(h) * 60 + int(m)


def acces(stops, sid):
    """Accessibilité fauteuil de l'arrêt : 1 oui, 2 non, 0 inconnu.
    Valeur du quai ; à défaut (0 ou vide), celle de la zone d'arrêt parente."""
    v = stops[sid].get('wheelchair_boarding') or '0'
    if v == '0' and stops[sid].get('parent_station') in stops:
        v = stops[stops[sid]['parent_station']].get('wheelchair_boarding') or '0'
    return int(v) if v in ('0', '1', '2') else 0


def build(zip_path, out):
    z = zipfile.ZipFile(zip_path)
    routes = read(z, 'routes.txt')
    trips = {t['trip_id']: t for t in read(z, 'trips.txt')}
    stops = {s['stop_id']: s for s in read(z, 'stops.txt')}
    cal = read(z, 'calendar.txt') if 'calendar.txt' in z.namelist() else []
    cdates = read(z, 'calendar_dates.txt') if 'calendar_dates.txt' in z.namelist() else []
    feed = read(z, 'feed_info.txt')[0] if 'feed_info.txt' in z.namelist() else {}
    dirnames = {}
    if 'route_directions.txt' in z.namelist():
        for r in read(z, 'route_directions.txt'):
            dirnames[(r['route_id'], r['direction_id'])] = r['route_direction_name'].strip()

    # --- Période couverte
    all_dates = [d(c['start_date']) for c in cal] + [d(c['end_date']) for c in cal] + [d(c['date']) for c in cdates]
    start, end = min(all_dates), max(all_dates)
    if feed.get('feed_start_date'):
        start = max(start, d(feed['feed_start_date']))
    if feed.get('feed_end_date'):
        end = min(end, d(feed['feed_end_date']))
    ndays = (end - start).days + 1

    # --- Calendrier déplié : service_id -> liste de 0/1
    svc = collections.defaultdict(lambda: [0] * ndays)
    for c in cal:
        a, b = max(d(c['start_date']), start), min(d(c['end_date']), end)
        x = a
        while x <= b:
            if c[WD[x.weekday()]] == '1':
                svc[c['service_id']][(x - start).days] = 1
            x += datetime.timedelta(days=1)
    for c in cdates:
        x = d(c['date'])
        if start <= x <= end:
            svc[c['service_id']][(x - start).days] = 1 if c['exception_type'] == '1' else 0

    # --- Passages par trip
    st = collections.defaultdict(list)
    with z.open('stop_times.txt') as f:
        for r in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig')):
            st[r['trip_id']].append(r)

    os.makedirs(os.path.join(out, 'lignes'), exist_ok=True)
    index_lines = []
    for r in sorted(routes, key=lambda r: int(r.get('route_sort_order') or 0)):
        rid = r['route_id']
        rtrips = [t for t in trips.values() if t['route_id'] == rid]
        if not rtrips:
            continue
        used_svc = sorted({t['service_id'] for t in rtrips if any(svc[t['service_id']])})
        sidx = {s: i for i, s in enumerate(used_svc)}
        directions = []
        for dir_id in sorted({t['direction_id'] for t in rtrips}):
            dtrips = [t for t in rtrips if t['direction_id'] == dir_id and t['service_id'] in sidx]
            # Ordre des arrêts : fusion des variantes, en partant de la plus fréquente
            patterns = collections.Counter()
            for t in dtrips:
                seq = sorted(st[t['trip_id']], key=lambda x: int(x['stop_sequence']))
                patterns[tuple(x['stop_id'] for x in seq)] += 1
            order = []
            for pat, _ in patterns.most_common():
                for i, s in enumerate(pat):
                    if s in order:
                        continue
                    # insérer après le prédécesseur connu le plus proche
                    prev = next((pat[j] for j in range(i - 1, -1, -1) if pat[j] in order), None)
                    order.insert(order.index(prev) + 1 if prev else 0, s)
            pos = {s: i for i, s in enumerate(order)}
            out_trips = []
            for t in dtrips:
                times = [None] * len(order)
                ondemand = []
                for x in st[t['trip_id']]:
                    if x['pickup_type'] == '1' and x['drop_off_type'] == '1':
                        continue  # passe sans s'arrêter
                    times[pos[x['stop_id']]] = minutes(x['departure_time'])
                    if x['pickup_type'] == '3' or x['drop_off_type'] == '3':
                        ondemand.append(pos[x['stop_id']])
                rec = {'s': sidx[t['service_id']], 't': times}
                if ondemand:
                    rec['d'] = ondemand
                out_trips.append(rec)
            out_trips.sort(key=lambda x: min(v for v in x['t'] if v is not None))
            stop_list = [{'id': s, 'nom': stops[s]['stop_name'].strip(),
                          'commune': stops[s].get('city_name', '').strip(),
                          'acc': acces(stops, s)} for s in order]
            # retirer les arrêts qui n'ont plus aucun passage
            keep = [i for i in range(len(order)) if any(x['t'][i] is not None for x in out_trips)]
            stop_list = [stop_list[i] for i in keep]
            for x in out_trips:
                x['t'] = [x['t'][i] for i in keep]
                if 'd' in x:
                    x['d'] = [keep.index(i) for i in x['d'] if i in keep]
            name = dirnames.get((rid, dir_id)) or collections.Counter(t['trip_headsign'] for t in dtrips).most_common(1)[0][0]
            directions.append({'id': dir_id, 'nom': name, 'arrets': stop_list, 'courses': out_trips})
        line = {
            'id': rid, 'numero': r['route_short_name'], 'nom': r['route_long_name'].strip(),
            'debut': start.isoformat(),
            'services': [''.join(map(str, svc[s])) for s in used_svc],
            'directions': directions,
        }
        fname = re.sub(r'[^A-Za-z0-9_-]', '_', rid) + '.json'
        with open(os.path.join(out, 'lignes', fname), 'w', encoding='utf-8') as f:
            json.dump(line, f, ensure_ascii=False, separators=(',', ':'))
        index_lines.append({
            'id': rid, 'numero': r['route_short_name'], 'nom': r['route_long_name'].strip(),
            'couleur': r.get('route_color', ''), 'couleur_texte': r.get('route_text_color', ''),
            'groupe': r.get('route_group', ''), 'fichier': 'lignes/' + fname,
            'directions': [{'id': x['id'], 'nom': x['nom']} for x in directions],
        })

    index = {
        'genere_le': datetime.datetime.now(PARIS).isoformat(timespec='minutes'),
        'version_flux': feed.get('feed_version', ''),
        'valide_du': start.isoformat(), 'valide_au': end.isoformat(),
        'lignes': index_lines,
    }
    with open(os.path.join(out, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(index, f, ensure_ascii=False, separators=(',', ':'))

    # Éléments pour les contrôles
    auj = datetime.datetime.now(PARIS).date()
    k = (auj - start).days
    actifs = 0 <= k < ndays and any(svc[s][k] for s in svc)
    return {'debut': start, 'fin': end, 'lignes': len(index_lines), 'service_aujourdhui': actifs, 'aujourdhui': auj}


def controler(info):
    erreurs = []
    if info['lignes'] < MIN_LIGNES:
        erreurs.append(f"seulement {info['lignes']} lignes (minimum attendu : {MIN_LIGNES})")
    if info['fin'] < info['aujourdhui'] + datetime.timedelta(days=MARGE_VALIDITE_JOURS):
        erreurs.append(f"flux valable seulement jusqu'au {info['fin']}")
    if info['debut'] > info['aujourdhui']:
        erreurs.append(f"flux valable seulement à partir du {info['debut']}")
    if not info['service_aujourdhui']:
        erreurs.append("aucune course aujourd'hui")
    return erreurs


if __name__ == '__main__':
    zip_path, sortie = sys.argv[1], sys.argv[2]
    controle = '--controle' in sys.argv
    tmp = tempfile.mkdtemp()
    try:
        info = build(zip_path, tmp)
    except Exception as e:
        print(f"ÉCHEC : le GTFS n'a pas pu être lu ({e!r}). Données publiées inchangées.")
        sys.exit(1)
    print(f"GTFS lu : {info['lignes']} lignes, valable du {info['debut']} au {info['fin']}.")
    if controle:
        erreurs = controler(info)
        if erreurs:
            print('ÉCHEC des contrôles, données publiées inchangées :')
            for e in erreurs:
                print(' -', e)
            sys.exit(1)
        print('Contrôles réussis.')
    if os.path.isdir(sortie):
        shutil.rmtree(sortie)
    shutil.copytree(tmp, sortie)
    shutil.rmtree(tmp)
    print(f'Données écrites dans {sortie}.')
