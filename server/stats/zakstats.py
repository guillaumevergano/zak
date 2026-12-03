#!/usr/bin/env python3
"""
Statistics of Zak's website and releases, for the admin page and the daily Discord recap.

    zakstats.py collect   read the new lines of the site's access log, snapshot GitHub and
                          Discord, write admin/data.json (run every hour)
    zakstats.py recap     post yesterday's recap to Discord once a day, from 9:00 Paris time
                          (run every hour after collect: it sends only once a day)
    zakstats.py recap --now --dry-run   print the recap instead of sending it

Standard library only. Settings in config.json next to this file (see server/README.md):
    {"log_dir": "/opt/zak/logs", "data_dir": "/opt/zak/stats", "admin_dir": "/opt/zak/admin",
     "repo": "guillaumevergano/zak", "discord_invite": "…", "webhook_url": "…"}

Privacy: Caddy masks the visitor's address before writing the log (last IPv4 byte, IPv6 past
/48) and drops the Authorization and Cookie headers. Unique visitors are counted with a hash of
the masked address and the browser, salted per day: nothing here can tell who visited.
"""

from __future__ import annotations

import glob
import gzip
import hashlib
import json
import os
import re
import sqlite3
import sys
import urllib.error
import urllib.request
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from urllib.parse import unquote, urlsplit
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
PARIS = ZoneInfo('Europe/Paris')
SITE_HOSTS = {'hellozak.com', 'www.hellozak.com'}

BOT = re.compile(
    r'bot|crawl|spider|slurp|curl|wget|python|go-http|httpclient|okhttp|java/|headless|lighthouse|'
    r'preview|facebookexternalhit|embedly|monitor|uptime|pingdom|scan|fetch|feed|validator|axios|node-fetch|'
    r'semrush|ahrefs|mj12|dotbot|petal|bytespider|gptbot|claudebot|ccbot|perplexity|amazonbot|applebot',
    re.I,
)
# Link previews: someone shared a page of the site there.
PREVIEWS = [
    ('Discord', r'Discordbot'), ('Slack', r'Slackbot|Slack-ImgProxy'), ('LinkedIn', r'LinkedInBot'),
    ('X / Twitter', r'Twitterbot'), ('Facebook', r'facebookexternalhit|Facebot'), ('WhatsApp', r'WhatsApp'),
    ('Telegram', r'TelegramBot'), ('Mastodon', r'Mastodon'), ('Bluesky', r'Bluesky'), ('Reddit', r'redditbot'),
]
# Search engines and AI assistants reading the site.
CRAWLERS = [
    ('Google', r'Googlebot|Google-InspectionTool'), ('Bing', r'bingbot'), ('DuckDuckGo', r'DuckDuckBot'),
    ('Apple', r'Applebot'), ('ChatGPT', r'GPTBot|ChatGPT|OAI-SearchBot'), ('Claude', r'ClaudeBot|Claude-User|Claude-SearchBot'),
    ('Perplexity', r'Perplexity'),
]


def config() -> dict:
    with open(os.path.join(HERE, 'config.json'), encoding='utf-8') as f:
        cfg = json.load(f)
    cfg.setdefault('log_dir', '/opt/zak/logs')
    cfg.setdefault('data_dir', HERE)
    cfg.setdefault('admin_dir', '/opt/zak/admin')
    cfg.setdefault('repo', 'guillaumevergano/zak')
    return cfg


def connect(cfg: dict) -> sqlite3.Connection:
    db = sqlite3.connect(os.path.join(cfg['data_dir'], 'stats.db'))
    db.executescript(
        """
        CREATE TABLE IF NOT EXISTS counts (day TEXT, metric TEXT, key TEXT, n INTEGER, PRIMARY KEY (day, metric, key));
        CREATE TABLE IF NOT EXISTS visitors (day TEXT, kind TEXT, hash TEXT, PRIMARY KEY (day, kind, hash));
        CREATE TABLE IF NOT EXISTS assets (day TEXT, tag TEXT, asset TEXT, downloads INTEGER, PRIMARY KEY (day, tag, asset));
        CREATE TABLE IF NOT EXISTS repo (day TEXT PRIMARY KEY, stars INTEGER, forks INTEGER, watchers INTEGER, issues INTEGER, prs INTEGER, contributors INTEGER, pushed TEXT);
        CREATE TABLE IF NOT EXISTS discord (day TEXT PRIMARY KEY, members INTEGER, online INTEGER);
        CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT);
        """
    )
    return db


def state(db: sqlite3.Connection, key: str, value: str | None = None) -> str | None:
    if value is not None:
        db.execute('INSERT OR REPLACE INTO state VALUES (?, ?)', (key, value))
        return value
    row = db.execute('SELECT value FROM state WHERE key = ?', (key,)).fetchone()
    return row[0] if row else None


def paris_day(ts: float) -> str:
    return datetime.fromtimestamp(ts, PARIS).date().isoformat()


def today() -> str:
    return datetime.now(PARIS).date().isoformat()


# ── Access log ────────────────────────────────────────────────────────────────


def header(request: dict, name: str) -> str:
    values = (request.get('headers') or {}).get(name) or []
    return values[0] if values else ''


def os_of(ua: str) -> str:
    if re.search(r'iPhone|iPad|iPod', ua):
        return 'iOS / iPadOS'
    if 'Android' in ua:
        return 'Android'
    if 'Windows' in ua:
        return 'Windows'
    if 'Mac OS X' in ua or 'Macintosh' in ua:
        return 'macOS'
    if 'CrOS' in ua:
        return 'ChromeOS'
    if 'Linux' in ua:
        return 'Linux'
    return 'Autre'


def browser_of(ua: str) -> str:
    for name, pattern in (
        ('Edge', r'Edg/'), ('Opera', r'OPR/'), ('Samsung Internet', r'SamsungBrowser'), ('Firefox', r'Firefox/'),
        ('Arc', r'Arc/'), ('Brave', r'Brave'), ('Chrome', r'Chrome/|CriOS'), ('Safari', r'Safari/'),
    ):
        if re.search(pattern, ua):
            return name
    return 'Autre'


def page_of(path: str) -> str | None:
    """The page a request shows (None: not a page)."""
    path = unquote(path.split('?', 1)[0])
    if path.endswith('/index.html'):
        path = path[: -len('index.html')]
    if path.endswith('/') or path.endswith('.html'):
        return path
    return None


def parse_line(line: str) -> dict | None:
    try:
        entry = json.loads(line)
    except ValueError:
        return None
    request = entry.get('request') or {}
    if request.get('host', '').split(':')[0] not in SITE_HOSTS:
        return None
    return entry


def ingest(db: sqlite3.Connection, cfg: dict) -> int:
    """Reads the log lines not read yet. Caddy renames a full log (same inode): we follow it."""
    offsets = json.loads(state(db, 'log_offsets') or '{}')
    seen = 0
    counts: Counter = Counter()
    visitors: set = set()
    for path in sorted(glob.glob(os.path.join(cfg['log_dir'], 'access*.log*'))):
        if path.endswith('.gz'):
            continue
        st = os.stat(path)
        inode = str(st.st_ino)
        start = offsets.get(inode, 0)
        if start > st.st_size:
            start = 0
        with open(path, 'rb') as f:
            f.seek(start)
            for raw in f:
                if not raw.endswith(b'\n'):
                    break  # being written: next run
                start += len(raw)
                entry = parse_line(raw.decode('utf-8', 'replace'))
                if entry:
                    seen += 1
                    count_entry(entry, counts, visitors)
        offsets[inode] = start
    # Forget files that are gone.
    alive = {str(os.stat(p).st_ino) for p in glob.glob(os.path.join(cfg['log_dir'], 'access*.log*'))}
    offsets = {k: v for k, v in offsets.items() if k in alive}
    for (day, metric, key), n in counts.items():
        db.execute(
            'INSERT INTO counts VALUES (?, ?, ?, ?) ON CONFLICT (day, metric, key) DO UPDATE SET n = n + excluded.n',
            (day, metric, key, n),
        )
    db.executemany('INSERT OR IGNORE INTO visitors VALUES (?, ?, ?)', list(visitors))
    state(db, 'log_offsets', json.dumps(offsets))
    return seen


def count_entry(entry: dict, counts: Counter, visitors: set) -> None:
    request = entry['request']
    day = paris_day(float(entry.get('ts', 0)))
    path = request.get('uri', '/')
    clean = unquote(path.split('?', 1)[0])
    if clean.startswith('/admin'):
        return
    status = int(entry.get('status', 0))
    ua = header(request, 'User-Agent')
    ip = request.get('client_ip') or request.get('remote_ip') or ''
    size = int(entry.get('size', 0) or 0)
    who = hashlib.sha256(f'{day}|{ip}|{ua}'.encode()).hexdigest()[:20]

    counts[(day, 'requests', '')] += 1
    counts[(day, 'bytes', '')] += size
    counts[(day, 'status', str(status // 100) + 'xx')] += 1

    previewer = next((name for name, pattern in PREVIEWS if re.search(pattern, ua)), None)
    crawler = next((name for name, pattern in CRAWLERS if re.search(pattern, ua)), None)
    page = page_of(path)
    if previewer and page:
        counts[(day, 'previews', previewer)] += 1
        counts[(day, 'preview_pages', page)] += 1
    elif crawler and page:
        counts[(day, 'crawlers', crawler)] += 1
    if BOT.search(ua) or not ua:
        counts[(day, 'bots', '')] += 1
        return

    if status == 404:
        counts[(day, 'not_found', clean[:120])] += 1
    method = request.get('method', 'GET')
    if method not in ('GET', 'HEAD'):
        return

    # Downloads served by the site itself: the mods.
    if re.fullmatch(r'/mods/[^/]+\.zip', clean) and status in (200, 206):
        counts[(day, 'mods', clean.rsplit('/', 1)[1][:-4])] += 1
    # The demo film: a play is its first request (no range, or from byte 0), once per visitor.
    if re.fullmatch(r'/assets/zak-film-\d+\.mp4', clean) and status in (200, 206):
        rng = header(request, 'Range')
        if not rng or rng.startswith('bytes=0-'):
            counts[(day, 'film_requests', '1080p' if '1080' in clean else '720p')] += 1
            visitors.add((day, 'film', who))

    if not page or status not in (200, 304) or method != 'GET':
        return
    counts[(day, 'pageviews', '')] += 1
    counts[(day, 'pages', page)] += 1
    visitors.add((day, 'site', who))
    counts[(day, 'os', os_of(ua))] += 1
    counts[(day, 'browsers', browser_of(ua))] += 1
    lang = header(request, 'Accept-Language').split(',')[0].strip()
    if lang:
        counts[(day, 'langs', lang.split('-')[0].lower())] += 1
        if '-' in lang:
            counts[(day, 'regions', lang.split('-')[1].upper())] += 1
    ref = header(request, 'Referer')
    host = urlsplit(ref).hostname or '' if ref else ''
    if host and host not in SITE_HOSTS:
        counts[(day, 'referrers', host.removeprefix('www.'))] += 1
    elif not ref:
        counts[(day, 'referrers', '(direct)')] += 1
    if 'Mobile' in ua or re.search(r'iPhone|Android', ua):
        counts[(day, 'devices', 'Mobile')] += 1
    elif 'iPad' in ua or 'Tablet' in ua:
        counts[(day, 'devices', 'Tablette')] += 1
    else:
        counts[(day, 'devices', 'Ordinateur')] += 1


# ── GitHub and Discord ────────────────────────────────────────────────────────


def fetch(url: str, token: str | None = None) -> tuple[object, dict]:
    headers = {'User-Agent': 'zak-stats', 'Accept': 'application/vnd.github+json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=20) as r:
        return json.loads(r.read() or b'null'), dict(r.headers)


def last_page(link: str) -> int:
    m = re.search(r'[?&]page=(\d+)>; rel="last"', link or '')
    return int(m.group(1)) if m else 0


def snapshot_github(db: sqlite3.Connection, cfg: dict) -> None:
    repo, token, day = cfg['repo'], cfg.get('github_token'), today()
    api = f'https://api.github.com/repos/{repo}'
    releases, _ = fetch(f'{api}/releases?per_page=100', token)
    for rel in releases:  # type: ignore[union-attr]
        for asset in rel.get('assets', []):
            db.execute('INSERT OR REPLACE INTO assets VALUES (?, ?, ?, ?)', (day, rel['tag_name'], asset['name'], asset['download_count']))
    info, _ = fetch(api, token)
    _, h = fetch(f'{api}/pulls?state=open&per_page=1', token)
    prs = last_page(h.get('Link', ''))
    if prs == 0:
        pulls, _ = fetch(f'{api}/pulls?state=open&per_page=1', token)
        prs = len(pulls)  # type: ignore[arg-type]
    _, h = fetch(f'{api}/contributors?per_page=1&anon=1', token)
    contributors = last_page(h.get('Link', '')) or 1
    db.execute(
        'INSERT OR REPLACE INTO repo VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        (day, info['stargazers_count'], info['forks_count'], info['subscribers_count'], info['open_issues_count'] - prs, prs, contributors, info['pushed_at']),  # type: ignore[index]
    )


def snapshot_discord(db: sqlite3.Connection, cfg: dict) -> None:
    code = cfg.get('discord_invite')
    if not code:
        return
    data, _ = fetch(f'https://discord.com/api/v10/invites/{code}?with_counts=true')
    db.execute('INSERT OR REPLACE INTO discord VALUES (?, ?, ?)', (today(), data['approximate_member_count'], data['approximate_presence_count']))  # type: ignore[index]


# ── Reports ───────────────────────────────────────────────────────────────────


def platform_of(asset: str) -> str | None:
    """What a release file is for. Update files (.zip, .yml, .blockmap) aren't installs."""
    if asset.endswith('.dmg'):
        return 'Mac Apple Silicon' if 'arm64' in asset else 'Mac Intel'
    if asset.endswith('.exe'):
        return 'Windows'
    return None


def downloads_by_day(db: sqlite3.Connection) -> dict:
    """Per day: new downloads per platform, Mac updates, update checks (deltas between snapshots)."""
    rows = db.execute('SELECT day, tag, asset, downloads FROM assets ORDER BY day').fetchall()
    by_day: dict = {}
    for day, tag, asset, n in rows:
        by_day.setdefault(day, {})[(tag, asset)] = n
    out: dict = {}
    previous: dict | None = None
    for day in sorted(by_day):
        snap = by_day[day]
        if previous is not None:
            delta = Counter()
            for key, n in snap.items():
                d = max(0, n - previous.get(key, 0))
                tag, asset = key
                platform = platform_of(asset)
                if platform:
                    delta['install:' + platform] += d
                    delta['installs'] += d
                    delta['version:' + tag] += d
                elif asset.endswith('.zip'):
                    delta['mac_updates'] += d
                elif asset.endswith('.blockmap'):
                    delta['blockmaps'] += d
                elif asset.endswith('.yml'):
                    delta['update_checks'] += d
            out[day] = dict(delta)
        previous = snap
    return out


def totals_assets(db: sqlite3.Connection) -> tuple[dict, list]:
    day = db.execute('SELECT max(day) FROM assets').fetchone()[0]
    if not day:
        return {}, []
    rows = db.execute('SELECT tag, asset, downloads FROM assets WHERE day = ? ORDER BY tag DESC, asset', (day,)).fetchall()
    totals: Counter = Counter()
    table = []
    for tag, asset, n in rows:
        platform = platform_of(asset)
        kind = 'Installation : ' + platform if platform else 'Mise à jour Mac' if asset.endswith('.zip') else 'Vérification de mise à jour' if asset.endswith('.yml') else 'Mise à jour différentielle'
        table.append({'version': tag, 'file': asset, 'kind': kind, 'downloads': n})
        if platform:
            totals['installs'] += n
            totals[platform] += n
        elif asset.endswith('.zip'):
            totals['mac_updates'] += n
        elif asset.endswith('.yml'):
            totals['update_checks'] += n
    return dict(totals), table


def day_list(start: str, end: str) -> list[str]:
    a, b = date.fromisoformat(start), date.fromisoformat(end)
    return [(a + timedelta(days=i)).isoformat() for i in range((b - a).days + 1)]


def tops(db: sqlite3.Connection, metric: str, since: str, until: str, limit: int = 15) -> list:
    rows = db.execute(
        'SELECT key, sum(n) AS total FROM counts WHERE metric = ? AND day BETWEEN ? AND ? GROUP BY key ORDER BY total DESC LIMIT ?',
        (metric, since, until, limit),
    ).fetchall()
    return [{'key': k, 'n': n} for k, n in rows]


def metric(db: sqlite3.Connection, name: str, since: str, until: str) -> int:
    return db.execute('SELECT coalesce(sum(n), 0) FROM counts WHERE metric = ? AND day BETWEEN ? AND ?', (name, since, until)).fetchone()[0]


def uniques(db: sqlite3.Connection, kind: str, since: str, until: str) -> int:
    """Visitors over a period: one per day and browser (a daily salt keeps no one recognizable)."""
    return db.execute('SELECT count(*) FROM visitors WHERE kind = ? AND day BETWEEN ? AND ?', (kind, since, until)).fetchone()[0]


TOP_METRICS = ['pages', 'referrers', 'langs', 'regions', 'os', 'browsers', 'devices', 'mods', 'previews', 'preview_pages', 'crawlers', 'not_found', 'film_requests']


def report(db: sqlite3.Connection) -> dict:
    now = today()
    first = db.execute('SELECT min(day) FROM counts').fetchone()[0] or now
    start = min(first, (date.fromisoformat(now) - timedelta(days=89)).isoformat())
    start = max(start, (date.fromisoformat(now) - timedelta(days=364)).isoformat())
    dl = downloads_by_day(db)
    days = []
    for day in day_list(start, now):
        d = dl.get(day, {})
        days.append(
            {
                'day': day,
                'visitors': uniques(db, 'site', day, day),
                'pageviews': metric(db, 'pageviews', day, day),
                'film': uniques(db, 'film', day, day),
                'mods': metric(db, 'mods', day, day),
                'bots': metric(db, 'bots', day, day),
                'installs': d.get('installs', 0),
                'mac_arm': d.get('install:Mac Apple Silicon', 0),
                'mac_intel': d.get('install:Mac Intel', 0),
                'windows': d.get('install:Windows', 0),
                'mac_updates': d.get('mac_updates', 0),
                'update_checks': d.get('update_checks', 0),
            }
        )
    yesterday = (date.fromisoformat(now) - timedelta(days=1)).isoformat()
    windows = {
        'today': (now, now),
        'yesterday': (yesterday, yesterday),
        '7d': ((date.fromisoformat(now) - timedelta(days=6)).isoformat(), now),
        '30d': ((date.fromisoformat(now) - timedelta(days=29)).isoformat(), now),
        'all': ('0000-00-00', now),
    }
    periods = {}
    for name, (a, b) in windows.items():
        periods[name] = {
            'visitors': uniques(db, 'site', a, b),
            'pageviews': metric(db, 'pageviews', a, b),
            'film': uniques(db, 'film', a, b),
            'mods': metric(db, 'mods', a, b),
            'requests': metric(db, 'requests', a, b),
            'bytes': metric(db, 'bytes', a, b),
            'bots': metric(db, 'bots', a, b),
            'previews': metric(db, 'previews', a, b),
            'installs': sum(v.get('installs', 0) for d, v in dl.items() if a <= d <= b),
            'mac_updates': sum(v.get('mac_updates', 0) for d, v in dl.items() if a <= d <= b),
            'update_checks': sum(v.get('update_checks', 0) for d, v in dl.items() if a <= d <= b),
            'status': {r['key']: r['n'] for r in tops(db, 'status', a, b)},
            'tops': {m: tops(db, m, a, b) for m in TOP_METRICS},
        }
    totals, assets = totals_assets(db)
    repo_rows = db.execute('SELECT day, stars, forks, watchers, issues, prs, contributors, pushed FROM repo ORDER BY day').fetchall()
    discord_rows = db.execute('SELECT day, members, online FROM discord ORDER BY day').fetchall()
    return {
        'generated': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'since': first,
        'days': days,
        'periods': periods,
        'downloads': {'totals': totals, 'assets': assets},
        'github': [dict(zip(('day', 'stars', 'forks', 'watchers', 'issues', 'prs', 'contributors', 'pushed'), r)) for r in repo_rows][-120:],
        'discord': [dict(zip(('day', 'members', 'online'), r)) for r in discord_rows][-120:],
    }


def write_report(db: sqlite3.Connection, cfg: dict) -> None:
    data = report(db)
    os.makedirs(cfg['admin_dir'], exist_ok=True)
    tmp = os.path.join(cfg['admin_dir'], '.data.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    os.chmod(tmp, 0o640)
    os.replace(tmp, os.path.join(cfg['admin_dir'], 'data.json'))


# ── Discord recap ─────────────────────────────────────────────────────────────


def trend(now: int, before: int) -> str:
    if before == 0:
        return '' if now == 0 else ' 🆕'
    pct = round((now - before) * 100 / before)
    return f' ({"+" if pct >= 0 else ""}{pct} %)' if pct else ' (=)'


def fmt(n: int) -> str:
    return f'{n:,}'.replace(',', ' ')


def recap_message(db: sqlite3.Connection, day: str) -> dict:
    before = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
    week = (date.fromisoformat(day) - timedelta(days=6)).isoformat()
    dl = downloads_by_day(db)
    d, p = dl.get(day, {}), dl.get(before, {})
    visitors, visitors_before = uniques(db, 'site', day, day), uniques(db, 'site', before, before)
    views = metric(db, 'pageviews', day, day)
    totals, _ = totals_assets(db)
    lines_top = lambda m, n=3: ', '.join(f"{r['key']} ({r['n']})" for r in tops(db, m, day, day, n)) or '—'
    repo = db.execute('SELECT stars, forks, issues, prs FROM repo ORDER BY day DESC LIMIT 1').fetchone()
    repo_before = db.execute('SELECT stars FROM repo WHERE day <= ? ORDER BY day DESC LIMIT 1', (before,)).fetchone()
    disc = db.execute('SELECT members, online FROM discord ORDER BY day DESC LIMIT 1').fetchone()
    disc_before = db.execute('SELECT members FROM discord WHERE day <= ? ORDER BY day DESC LIMIT 1', (before,)).fetchone()
    label = datetime.fromisoformat(day).strftime('%d/%m/%Y')
    fields = [
        {'name': '🌐 Site', 'inline': True, 'value': (
            f"**{fmt(visitors)}** visiteurs{trend(visitors, visitors_before)}\n"
            f"{fmt(views)} pages vues\n"
            f"7 jours : {fmt(uniques(db, 'site', week, day))} visiteurs")},
        {'name': '⬇️ Téléchargements', 'inline': True, 'value': (
            f"**{fmt(d.get('installs', 0))}** nouveaux{trend(d.get('installs', 0), p.get('installs', 0))}\n"
            f"🍎 {d.get('install:Mac Apple Silicon', 0)} · 💻 {d.get('install:Mac Intel', 0)} · 🪟 {d.get('install:Windows', 0)}\n"
            f"Total : {fmt(totals.get('installs', 0))}")},
        {'name': '🔄 Mises à jour', 'inline': True, 'value': (
            f"{fmt(d.get('mac_updates', 0))} installées (Mac)\n"
            f"{fmt(d.get('update_checks', 0))} vérifications")},
        {'name': '🎬 Film et mods', 'inline': True, 'value': (
            f"{fmt(uniques(db, 'film', day, day))} lectures du film\n"
            f"{fmt(metric(db, 'mods', day, day))} mods téléchargés")},
        {'name': '🔗 Provenance', 'inline': True, 'value': lines_top('referrers')},
        {'name': '📣 Partages (aperçus)', 'inline': True, 'value': lines_top('previews')},
    ]
    if repo:
        fields.append({'name': '🐙 GitHub', 'inline': True, 'value': (
            f"⭐ {repo[0]}{(' (+' + str(repo[0] - repo_before[0]) + ')') if repo_before and repo[0] > repo_before[0] else ''} · 🍴 {repo[1]}\n"
            f"{repo[2]} issues · {repo[3]} PR ouvertes")})
    if disc:
        fields.append({'name': '💬 Discord', 'inline': True, 'value': (
            f"{disc[0]} membres{(' (+' + str(disc[0] - disc_before[0]) + ')') if disc_before and disc[0] > disc_before[0] else ''}\n"
            f"{disc[1]} en ligne")})
    fields.append({'name': '🗺️ Langues · systèmes', 'inline': False, 'value': f"{lines_top('langs', 4)}\n{lines_top('os', 4)}"})
    since = db.execute('SELECT min(day) FROM counts').fetchone()[0]
    note = '' if since and since <= day else '\nLe journal des visites démarre : les chiffres du site seront complets demain.'
    return {
        'username': 'Zak Stats',
        'embeds': [{
            'title': f'📊 Le récap du {label}',
            'url': 'https://hellozak.com/admin/',
            'color': 0xC67AFB,
            'description': f'Hier sur hellozak.com, GitHub et Discord.{note}',
            'fields': fields,
            'footer': {'text': 'Tout le détail sur hellozak.com/admin'},
        }],
        'allowed_mentions': {'parse': []},
    }


def send(cfg: dict, payload: dict) -> None:
    req = urllib.request.Request(cfg['webhook_url'], data=json.dumps(payload).encode(), method='POST',
                                 headers={'Content-Type': 'application/json', 'User-Agent': 'zak-stats'})
    with urllib.request.urlopen(req, timeout=20):
        pass


# ── Entry point ───────────────────────────────────────────────────────────────


def main(argv: list[str]) -> int:
    cfg = config()
    db = connect(cfg)
    command = argv[1] if len(argv) > 1 else 'collect'
    if command == 'collect':
        lines = ingest(db, cfg)
        for name, fn in (('github', snapshot_github), ('discord', snapshot_discord)):
            try:
                fn(db, cfg)
            except (urllib.error.URLError, KeyError, ValueError, TimeoutError) as e:
                print(f'{name}: {e}', file=sys.stderr)
        db.commit()
        write_report(db, cfg)
        db.commit()
        print(f'{lines} log lines')
        return 0
    if command == 'recap':
        now = datetime.now(PARIS)
        day = (now.date() - timedelta(days=1)).isoformat()
        forced = '--now' in argv
        if not forced and (now.hour < 9 or state(db, 'last_recap') == day):
            return 0
        payload = recap_message(db, day)
        if '--dry-run' in argv:
            print(json.dumps(payload, ensure_ascii=False, indent=1))
            return 0
        send(cfg, payload)
        state(db, 'last_recap', day)
        db.commit()
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
