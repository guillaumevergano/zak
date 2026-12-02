# Partage des vidéos : hellozak.com/v/ (service zak-share)

Les enregistrements d'écran de Zak (CLAUDE.md §6.8) se partagent par un lien, comme Loom. La vidéo
va directement de Zak au bucket Cloudflare R2 `zak-videos` par une adresse signée : elle ne passe
pas par le VPS. Le service `zak-share` (`server/share/zakshare.py`, Python sans dépendance) dit oui
ou non (quota), signe les adresses, sert la page de lecture et compte les vues.

| Chemin | Rôle |
|---|---|
| `/opt/zak/share/zakshare.py`, `logo-reverse.svg` | le service (`server/share/`), sur 127.0.0.1:8098 |
| `/opt/zak/share/config.json` | réglages (non versionné, `chmod 600`, propriétaire `caddy`) : `account_id`, `bucket`, `access_key_id`, `secret_access_key` (jeton R2 limité au bucket, *Object Read & Write*), `public_base`, `data_dir`, `media_base` (domaine du bucket, facultatif), `free_videos` (5), `max_seconds` (300), `max_bytes` |
| `/opt/zak/share/data/share.db` | SQLite : installations (empreinte SHA-256 de leur clé), vidéos, vues |
| `/etc/systemd/system/zak-share.service` | le service (`server/share/zak-share.service`), en tant que `caddy` |
| bloc `hellozak.com` du Caddyfile | `/api/share/*` et `/v/*` → 127.0.0.1:8098 |

API (`Authorization: Bearer <clé de l'installation>`, une clé aléatoire que Zak crée seul, enregistrée
au premier envoi ; 5 nouvelles installations par adresse masquée et par jour) :
`GET /api/share/quota`, `GET /api/share/videos` (liens et vues), `POST /api/share/videos`
(`{title, mime, size, duration, posterSize}` → adresses d'envoi signées, refus `quota`, `too_long`,
`too_large`), `POST /api/share/videos/<id>/complete`, `DELETE /api/share/videos/<id>`. Publiques :
`GET /v/<id>` (la page), `/v/<id>/video` et `/v/<id>/poster.jpg` (redirection vers R2),
`POST /api/share/videos/<id>/view` (une vue par lecteur, par vidéo et par jour, comptée au
lancement de la lecture ; lecteur = empreinte de l'adresse masquée et du navigateur, salée par jour).
Un envoi jamais terminé libère sa place au bout de 2 h (et ses fichiers sont supprimés).

Mettre à jour : copier `zakshare.py` dans `/opt/zak/share/`, puis `systemctl restart zak-share`.
Changer la clé R2 (après « Roll » dans Cloudflare) : `ssh -t root@72.61.104.113 /opt/zak/share/set-key`
(`server/share/set-key` : demande la clé sans l'afficher, l'écrit dans `config.json`, relance le service). Journal : `journalctl -u zak-share`.
