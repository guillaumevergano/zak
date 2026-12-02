#!/usr/bin/env python3
"""
Zak's video sharing service (CLAUDE.md §6.8): a screen recording shared by a link, like Loom.

    zakshare.py serve      the HTTP service on 127.0.0.1:8098, behind Caddy (systemd: zak-share)
    zakshare.py sweep      delete uploads never finished (also done by `serve` every 10 minutes)

The video itself goes straight from Zak to the Cloudflare R2 bucket through a signed address:
it never passes through this server. This service only says yes or no (the quota), signs the
addresses, serves the page that plays a video (hellozak.com/v/<id>) and counts its views.

An installation of Zak is known by a random key it makes on its own (no account, no e-mail):
`Authorization: Bearer <key>`. Only the key's SHA-256 is kept. Free plan: a few videos shared at
once (`free_videos`), each a few minutes long at most (`max_seconds`); to share another one, the
user stops sharing an old one.

Views: one per viewer per video per day (the viewer: a hash of the masked address and browser,
salted per day, as for the site's statistics), counted when the video starts playing.

Standard library only. Settings in config.json next to this file (chmod 600, never committed):
    {"account_id": "…", "bucket": "zak-videos", "access_key_id": "…", "secret_access_key": "…",
     "media_base": null, "public_base": "https://hellozak.com", "data_dir": "/opt/zak/share",
     "free_videos": 5, "max_seconds": 300, "max_bytes": 419430400, "port": 8098}
`media_base` (e.g. "https://media.hellozak.com", the bucket's own domain): videos are read there;
without it, from R2 by signed addresses valid a few hours.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))

DEFAULTS = {
    'bucket': 'zak-videos',
    'media_base': None,
    'public_base': 'https://hellozak.com',
    'data_dir': HERE,
    'free_videos': 5,
    'max_seconds': 300,
    'max_bytes': 400 * 1024 * 1024,
    'port': 8098,
    # New installations per masked address per day (a new key is a new quota).
    'new_devices_per_day': 5,
    # An upload not finished after this long is forgotten (and its files deleted).
    'pending_seconds': 2 * 3600,
}

ID = re.compile(r'^[A-Za-z0-9]{10}$')
ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
MIME = {'video/mp4': 'mp4', 'video/webm': 'webm'}


def load_config() -> dict:
    path = os.environ.get('ZAK_SHARE_CONFIG') or os.path.join(HERE, 'config.json')
    with open(path, encoding='utf-8') as f:
        return {**DEFAULTS, **json.load(f)}


# ---------------------------------------------------------------- R2 (S3 API, signature v4)

class R2:
    """Signed addresses for the bucket (path style, region `auto`)."""

    def __init__(self, cfg: dict):
        self.key = cfg['access_key_id']
        self.secret = cfg['secret_access_key']
        self.bucket = cfg['bucket']
        # Tests point this at a fake S3.
        self.endpoint = (cfg.get('endpoint') or f"https://{cfg['account_id']}.r2.cloudflarestorage.com").rstrip('/')
        self.host = self.endpoint.split('://', 1)[1]

    def presign(self, method: str, key: str, expires: int, headers: dict[str, str] | None = None,
                query: dict[str, str] | None = None, now: datetime | None = None) -> str:
        """An address that does `method` on `key` for `expires` seconds. `headers` are signed:
        the request must send them with these exact values."""
        now = now or datetime.now(timezone.utc)
        amz_date = now.strftime('%Y%m%dT%H%M%SZ')
        day = amz_date[:8]
        scope = f'{day}/auto/s3/aws4_request'
        signed = {'host': self.host, **{k.lower(): str(v).strip() for k, v in (headers or {}).items()}}
        names = ';'.join(sorted(signed))
        params = {
            **(query or {}),
            'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
            'X-Amz-Credential': f'{self.key}/{scope}',
            'X-Amz-Date': amz_date,
            'X-Amz-Expires': str(expires),
            'X-Amz-SignedHeaders': names,
        }
        qs = '&'.join(f'{quote(k, safe="-_.~")}={quote(v, safe="-_.~")}' for k, v in sorted(params.items()))
        path = quote(f'/{self.bucket}/{key}', safe='/-_.~')
        canonical = '\n'.join([
            method, path, qs,
            ''.join(f'{k}:{signed[k]}\n' for k in sorted(signed)),
            names, 'UNSIGNED-PAYLOAD',
        ])
        to_sign = '\n'.join(['AWS4-HMAC-SHA256', amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()])
        k = hmac.new(('AWS4' + self.secret).encode(), day.encode(), hashlib.sha256).digest()
        for part in ('auto', 's3', 'aws4_request'):
            k = hmac.new(k, part.encode(), hashlib.sha256).digest()
        signature = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
        return f'{self.endpoint}{path}?{qs}&X-Amz-Signature={signature}'

    def head(self, key: str) -> int | None:
        """The object's size, or None when it is not there."""
        req = urllib.request.Request(self.presign('HEAD', key, 300), method='HEAD')
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                return int(res.headers.get('Content-Length') or 0)
        except urllib.error.HTTPError as err:
            if err.code == 404:
                return None
            raise

    def delete(self, key: str) -> None:
        req = urllib.request.Request(self.presign('DELETE', key, 300), method='DELETE')
        try:
            urllib.request.urlopen(req, timeout=20).close()
        except urllib.error.HTTPError as err:
            if err.code != 404:
                raise


# ---------------------------------------------------------------- data

SCHEMA = """
CREATE TABLE IF NOT EXISTS devices (
  key_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, origin TEXT, plan TEXT NOT NULL DEFAULT 'free'
);
CREATE INDEX IF NOT EXISTS devices_origin ON devices(origin, created_at);
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY, device TEXT NOT NULL, title TEXT NOT NULL, ext TEXT NOT NULL,
  duration INTEGER NOT NULL, size INTEGER NOT NULL, poster INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS videos_device ON videos(device);
CREATE TABLE IF NOT EXISTS views (
  video TEXT NOT NULL, viewer TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (video, viewer, day)
);
"""


class Store:
    def __init__(self, cfg: dict):
        os.makedirs(cfg['data_dir'], exist_ok=True)
        self.path = os.path.join(cfg['data_dir'], 'share.db')
        self.lock = threading.Lock()
        with self.db() as db:
            db.executescript(SCHEMA)

    def db(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA journal_mode=WAL')
        return db


def mask_ip(ip: str) -> str:
    """The address without its last byte (IPv4) or past /48 (IPv6), as Caddy logs it."""
    if ':' in ip:
        return ':'.join(ip.split(':')[:3]) + '::'
    parts = ip.split('.')
    return '.'.join(parts[:3] + ['0']) if len(parts) == 4 else ip


def new_id() -> str:
    return ''.join(secrets.choice(ALPHABET) for _ in range(10))


# ---------------------------------------------------------------- the page that plays a video

PAGE_TEXT = {
    'fr': {'by': 'Partagée avec Zak', 'gone': 'Cette vidéo n’est plus partagée.', 'get': 'Découvrir Zak',
           'tagline': 'Le navigateur calme', 'views1': '{n} vue', 'views': '{n} vues', 'lang': 'fr'},
    'en': {'by': 'Shared with Zak', 'gone': 'This video is no longer shared.', 'get': 'Get Zak',
           'tagline': 'The calm browser', 'views1': '{n} view', 'views': '{n} views', 'lang': 'en'},
}

PAGE = """<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{title}</title>
<meta property="og:type" content="video.other">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{by}">
<meta property="og:url" content="{url}">
{og_image}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>
@font-face{{font-family:'DM Sans';src:url('/assets/dm-sans.woff2') format('woff2');font-weight:100 1000;font-display:swap}}
@font-face{{font-family:Fraunces;src:url('/assets/fraunces.woff2') format('woff2');font-weight:100 900;font-display:swap}}
:root{{--frame:#2E1F2D;--text:#F3EBF1;--sub:#A8929F;--panel:#F3EDEA;--ink:#2A1A26;--accent:#C67AFB}}
*{{box-sizing:border-box}}
html,body{{margin:0;min-height:100%;background:var(--frame);color:var(--text);font-family:'DM Sans',system-ui,sans-serif}}
main{{max-width:1120px;margin:0 auto;padding:24px 16px 40px}}
header{{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:18px}}
header a{{display:flex}}
header img{{height:34px;width:auto}}
.cta{{color:var(--panel);text-decoration:none;font-size:14px;border:1px solid rgba(243,237,234,.35);border-radius:999px;padding:8px 16px;transition:background .18s cubic-bezier(.2,.8,.2,1)}}
.cta:hover{{background:rgba(243,237,234,.1)}}
.player{{background:#000;border-radius:14px;overflow:hidden;aspect-ratio:16/9}}
video{{display:block;width:100%;height:100%;background:#000}}
h1{{font-family:Fraunces,Georgia,serif;font-weight:500;font-size:clamp(20px,3vw,28px);margin:20px 0 6px;overflow-wrap:anywhere}}
p{{margin:0;color:var(--sub);font-size:14px}}
.gone{{background:var(--panel);color:var(--ink);border-radius:14px;padding:64px 24px;text-align:center;font-size:17px}}
</style>
</head>
<body>
<main>
<header>
<a href="/{home}" aria-label="Zak"><img src="/v/logo.svg" alt="Zak"></a>
<a class="cta" href="/{home}">{get}</a>
</header>
{body}
</main>
</body>
</html>
"""

PLAYER = """<div class="player"><video id="v" controls playsinline preload="metadata" poster="{poster}" src="{src}"></video></div>
<h1>{title}</h1>
<p>{by} · {when}{views}</p>
<script>
(function(){{var sent=false;document.getElementById('v').addEventListener('play',function(){{if(sent)return;sent=true;
fetch('/api/share/videos/{id}/view',{{method:'POST',keepalive:true}}).catch(function(){{}})}})}})();
</script>"""


def page_lang(accept: str) -> str:
    return 'fr' if (accept or '').lower().lstrip().startswith('fr') else 'en'


# ---------------------------------------------------------------- HTTP

class Api(BaseHTTPRequestHandler):
    server_version = 'zakshare'
    cfg: dict
    store: Store
    r2: R2

    # Quiet: Caddy keeps the (anonymised) access log.
    def log_message(self, *args) -> None:  # noqa: D401
        pass

    # -- helpers

    def client_ip(self) -> str:
        forwarded = self.headers.get('X-Forwarded-For')
        return forwarded.split(',')[0].strip() if forwarded else self.client_address[0]

    def send(self, status: int, data, kind='application/json', extra: dict | None = None) -> None:
        body = data if isinstance(data, bytes) else (json.dumps(data).encode() if kind == 'application/json' else data.encode())
        self.send_response(status)
        self.send_header('Content-Type', kind + ('' if kind.startswith('image') else '; charset=utf-8'))
        self.send_header('Content-Length', str(len(body)))
        extra = {'Cache-Control': 'no-store', **(extra or {})}
        for k, v in extra.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def error(self, status: int, code: str, **more) -> None:
        self.send(status, {'error': code, **more})

    def body(self) -> dict:
        length = int(self.headers.get('Content-Length') or 0)
        if length > 64 * 1024:
            raise ValueError('too large')
        raw = self.rfile.read(length) if length else b'{}'
        data = json.loads(raw or b'{}')
        if not isinstance(data, dict):
            raise ValueError('not an object')
        return data

    def device(self, db: sqlite3.Connection, create: bool) -> str | None:
        """The calling installation (SHA-256 of its key), registered on first use."""
        auth = self.headers.get('Authorization') or ''
        if not auth.startswith('Bearer '):
            return None
        key = auth[7:].strip()
        if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', key):
            return None
        key_hash = hashlib.sha256(key.encode()).hexdigest()
        if db.execute('SELECT 1 FROM devices WHERE key_hash = ?', (key_hash,)).fetchone():
            return key_hash
        if not create:
            return None
        origin = hashlib.sha256(mask_ip(self.client_ip()).encode()).hexdigest()[:16]
        recent = db.execute('SELECT COUNT(*) FROM devices WHERE origin = ? AND created_at > ?',
                            (origin, int(time.time()) - 86400)).fetchone()[0]
        if recent >= self.cfg['new_devices_per_day']:
            raise PermissionError('too_many_devices')
        db.execute('INSERT INTO devices (key_hash, created_at, origin) VALUES (?, ?, ?)', (key_hash, int(time.time()), origin))
        return key_hash

    def live_count(self, db: sqlite3.Connection, device: str) -> int:
        """Videos that take a place: shared, or being uploaded (not too long ago)."""
        since = int(time.time()) - self.cfg['pending_seconds']
        return db.execute("SELECT COUNT(*) FROM videos WHERE device = ? AND (status = 'ready' OR created_at > ?)",
                          (device, since)).fetchone()[0]

    def quota(self, db: sqlite3.Connection, device: str | None) -> dict:
        return {
            'used': self.live_count(db, device) if device else 0,
            'limit': self.cfg['free_videos'],
            'maxSeconds': self.cfg['max_seconds'],
            'maxBytes': self.cfg['max_bytes'],
        }

    def link(self, video_id: str) -> str:
        return f"{self.cfg['public_base'].rstrip('/')}/v/{video_id}"

    def media(self, key: str) -> str:
        if self.cfg.get('media_base'):
            return f"{self.cfg['media_base'].rstrip('/')}/{key}"
        return self.r2.presign('GET', key, 6 * 3600)

    def views(self, db: sqlite3.Connection, video_id: str) -> int:
        return db.execute('SELECT COUNT(*) FROM views WHERE video = ?', (video_id,)).fetchone()[0]

    # -- routes

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        path = self.path.split('?', 1)[0]
        try:
            if path == '/v/logo.svg':
                with open(os.path.join(HERE, 'logo-reverse.svg'), 'rb') as f:
                    return self.send(200, f.read(), 'image/svg+xml', {'Cache-Control': 'public, max-age=86400'})
            if path == '/api/share/health':
                return self.send(200, {'ok': True})
            if path == '/api/share/quota':
                with self.store.db() as db:
                    return self.send(200, self.quota(db, self.device(db, False)))
            if path == '/api/share/videos':
                with self.store.db() as db:
                    device = self.device(db, False)
                    rows = db.execute("SELECT id FROM videos WHERE device = ? AND status = 'ready'", (device,)).fetchall() if device else []
                    return self.send(200, {
                        'quota': self.quota(db, device),
                        'videos': [{'id': r['id'], 'url': self.link(r['id']), 'views': self.views(db, r['id'])} for r in rows],
                    })
            m = re.fullmatch(r'/v/([A-Za-z0-9]{10})(?:/(video|poster\.jpg))?/?', path)
            if m:
                return self.video_page(m.group(1), m.group(2))
            self.error(404, 'not_found')
        except Exception as err:  # noqa: BLE001
            print('GET', path, repr(err), file=sys.stderr)
            self.error(500, 'server_error')

    def video_page(self, video_id: str, part: str | None) -> None:
        with self.store.db() as db:
            row = db.execute("SELECT * FROM videos WHERE id = ? AND status = 'ready'", (video_id,)).fetchone()
            text = PAGE_TEXT[page_lang(self.headers.get('Accept-Language', ''))]
            home = '' if text['lang'] == 'fr' else 'en/'
            if part:
                if not row or (part == 'poster.jpg' and not row['poster']):
                    return self.error(404, 'not_found')
                key = f"v/{video_id}.{row['ext']}" if part == 'video' else f'v/{video_id}.jpg'
                self.send_response(302)
                self.send_header('Location', self.media(key))
                self.send_header('Cache-Control', 'private, max-age=300')
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            if not row:
                body = f'<div class="gone">{html.escape(text["gone"])}</div>'
                page = PAGE.format(lang=text['lang'], title='Zak', by=html.escape(text['by']), url=self.link(video_id),
                                   og_image='', home=home, get=html.escape(text['get']), body=body)
                return self.send(404, page, 'text/html', {'X-Robots-Tag': 'noindex'})
            views = self.views(db, video_id)
            when = datetime.fromtimestamp(row['created_at'], timezone.utc).strftime('%d/%m/%Y' if text['lang'] == 'fr' else '%b %d, %Y')
            views_text = (' · ' + (text['views1'] if views == 1 else text['views']).format(n=views)) if views else ''
            base = self.link(video_id)
            poster = f'{base}/poster.jpg' if row['poster'] else ''
            title = html.escape(row['title'])
            body = PLAYER.format(poster=html.escape(poster), src=html.escape(f'{base}/video'), title=title,
                                 by=html.escape(text['by']), when=when, views=html.escape(views_text), id=video_id)
            og_image = f'<meta property="og:image" content="{html.escape(poster)}">' if poster else ''
            page = PAGE.format(lang=text['lang'], title=title, by=html.escape(text['by']), url=base, og_image=og_image,
                               home=home, get=html.escape(text['get']), body=body)
            self.send(200, page, 'text/html', {'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer'})

    def do_POST(self) -> None:
        path = self.path.split('?', 1)[0]
        try:
            if path == '/api/share/videos':
                return self.create()
            m = re.fullmatch(r'/api/share/videos/([A-Za-z0-9]{10})/(complete|view)', path)
            if m and m.group(2) == 'complete':
                return self.complete(m.group(1))
            if m:
                return self.view(m.group(1))
            self.error(404, 'not_found')
        except PermissionError as err:
            self.error(429, str(err))
        except ValueError:
            self.error(400, 'bad_request')
        except Exception as err:  # noqa: BLE001
            print('POST', path, repr(err), file=sys.stderr)
            self.error(500, 'server_error')

    def do_DELETE(self) -> None:
        path = self.path.split('?', 1)[0]
        try:
            m = re.fullmatch(r'/api/share/videos/([A-Za-z0-9]{10})', path)
            if not m:
                return self.error(404, 'not_found')
            with self.store.db() as db:
                device = self.device(db, False)
                row = db.execute('SELECT * FROM videos WHERE id = ?', (m.group(1),)).fetchone()
                if not device or not row or row['device'] != device:
                    return self.error(404, 'not_found')
                remove_files(self.r2, row)
                db.execute('DELETE FROM videos WHERE id = ?', (row['id'],))
                db.execute('DELETE FROM views WHERE video = ?', (row['id'],))
                return self.send(200, {'quota': self.quota(db, device)})
        except Exception as err:  # noqa: BLE001
            print('DELETE', path, repr(err), file=sys.stderr)
            self.error(500, 'server_error')

    def create(self) -> None:
        data = self.body()
        title = str(data.get('title') or 'Zak')[:200]
        mime = data.get('mime')
        size = data.get('size')
        duration = data.get('duration')
        poster_size = data.get('posterSize') or 0
        if mime not in MIME or not isinstance(size, int) or not isinstance(duration, (int, float)) or not isinstance(poster_size, int):
            raise ValueError
        cfg = self.cfg
        with self.store.lock, self.store.db() as db:
            device = self.device(db, True)
            if not device:
                return self.error(401, 'no_key')
            quota = self.quota(db, device)
            if duration > cfg['max_seconds'] + 1:
                return self.error(403, 'too_long', quota=quota)
            if size <= 0 or size > cfg['max_bytes'] or poster_size < 0 or poster_size > 2 * 1024 * 1024:
                return self.error(403, 'too_large', quota=quota)
            if quota['used'] >= quota['limit']:
                return self.error(403, 'quota', quota=quota)
            video_id = new_id()
            ext = MIME[mime]
            db.execute('INSERT INTO videos (id, device, title, ext, duration, size, poster, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                       (video_id, device, title, ext, int(round(duration)), size, 1 if poster_size else 0, 'pending', int(time.time())))
            upload = self.r2.presign('PUT', f'v/{video_id}.{ext}', 3600, {'Content-Length': str(size), 'Content-Type': mime})
            poster = self.r2.presign('PUT', f'v/{video_id}.jpg', 3600, {'Content-Length': str(poster_size), 'Content-Type': 'image/jpeg'}) if poster_size else None
            quota['used'] += 1
            self.send(200, {'id': video_id, 'upload': upload, 'poster': poster, 'url': self.link(video_id), 'quota': quota})

    def complete(self, video_id: str) -> None:
        with self.store.db() as db:
            device = self.device(db, False)
            row = db.execute('SELECT * FROM videos WHERE id = ?', (video_id,)).fetchone()
            if not device or not row or row['device'] != device:
                return self.error(404, 'not_found')
            if row['status'] != 'ready':
                size = self.r2.head(f"v/{video_id}.{row['ext']}")
                if size is None:
                    return self.error(409, 'not_uploaded')
                if size > self.cfg['max_bytes']:
                    remove_files(self.r2, row)
                    db.execute('DELETE FROM videos WHERE id = ?', (video_id,))
                    return self.error(403, 'too_large')
                poster = 1 if row['poster'] and self.r2.head(f'v/{video_id}.jpg') is not None else 0
                db.execute("UPDATE videos SET status = 'ready', size = ?, poster = ? WHERE id = ?", (size, poster, video_id))
            self.send(200, {'id': video_id, 'url': self.link(video_id), 'views': self.views(db, video_id), 'quota': self.quota(db, device)})

    def view(self, video_id: str) -> None:
        ua = self.headers.get('User-Agent', '')
        day = datetime.now(timezone.utc).strftime('%Y-%m-%d')
        viewer = hashlib.sha256(f"{day}|{mask_ip(self.client_ip())}|{ua}|{self.cfg['secret_access_key'][:8]}".encode()).hexdigest()[:24]
        with self.store.db() as db:
            if db.execute("SELECT 1 FROM videos WHERE id = ? AND status = 'ready'", (video_id,)).fetchone():
                db.execute('INSERT OR IGNORE INTO views (video, viewer, day, at) VALUES (?, ?, ?, ?)', (video_id, viewer, day, int(time.time())))
        self.send(204, b'')


def remove_files(r2: R2, row: sqlite3.Row) -> None:
    r2.delete(f"v/{row['id']}.{row['ext']}")
    if row['poster'] or row['status'] != 'ready':
        r2.delete(f"v/{row['id']}.jpg")


def sweep(cfg: dict, store: Store, r2: R2) -> int:
    """Forgets the uploads never finished, and their files if any."""
    since = int(time.time()) - cfg['pending_seconds']
    with store.db() as db:
        rows = db.execute("SELECT * FROM videos WHERE status = 'pending' AND created_at <= ?", (since,)).fetchall()
        for row in rows:
            try:
                remove_files(r2, row)
            except Exception as err:  # noqa: BLE001
                print('sweep', row['id'], repr(err), file=sys.stderr)
                continue
            db.execute('DELETE FROM videos WHERE id = ?', (row['id'],))
    return len(rows)


def serve(cfg: dict) -> None:
    store = Store(cfg)
    r2 = R2(cfg)
    Api.cfg, Api.store, Api.r2 = cfg, store, r2

    def sweeper() -> None:
        while True:
            time.sleep(600)
            try:
                sweep(cfg, store, r2)
            except Exception as err:  # noqa: BLE001
                print('sweep', repr(err), file=sys.stderr)

    threading.Thread(target=sweeper, daemon=True).start()
    server = ThreadingHTTPServer(('127.0.0.1', int(cfg['port'])), Api)
    server.daemon_threads = True
    print(f"zakshare on 127.0.0.1:{cfg['port']}", file=sys.stderr, flush=True)
    server.serve_forever()


if __name__ == '__main__':
    command = sys.argv[1] if len(sys.argv) > 1 else 'serve'
    config = load_config()
    if command == 'serve':
        serve(config)
    elif command == 'sweep':
        print(sweep(config, Store(config), R2(config)))
    else:
        sys.exit(__doc__)
