# Serveur de hellozak.com : statistiques

Le site est statique (`/opt/zak/site`, déployé par `.github/workflows/pages.yml`). À côté, sur le
même VPS (partagé avec d'autres projets : ne toucher qu'à `/opt/zak`, au bloc `hellozak.com` du
Caddyfile, à `/etc/cron.d/zak-stats` et à `/etc/systemd/system/zak-share.service`) :

| Chemin | Rôle |
|---|---|
| `/opt/zak/logs/access.log` | journal d'accès de hellozak.com écrit par Caddy, **anonymisé** : adresse IP tronquée (`ip_mask 24 48`), en-têtes `Authorization`, `Cookie`, `X-Forwarded-For` supprimés ; 50 Mio × 30 fichiers au plus |
| `/opt/zak/stats/zakstats.py` | `collect` (toutes les heures) : lit les nouvelles lignes du journal, relève GitHub Releases, le dépôt et le Discord, écrit `stats.db` (SQLite) et `/opt/zak/admin/data.json` ; `recap` : le récap de la veille dans le salon `📊・stats` du Discord, une fois par jour dès 9 h (Paris) |
| `/opt/zak/stats/config.json` | réglages (non versionné, `chmod 600`) : `webhook_url` (webhook Discord du salon stats), `discord_invite` (invitation permanente, pour compter les membres), `repo` |
| `/opt/zak/admin-page/` | la page `hellozak.com/admin/` (`server/admin/` : connexion avec le logo, puis tableau de bord), publique : elle ne contient aucun chiffre |
| `/opt/zak/admin/` | `data.json`, servi en `/admin/data/data.json` seulement avec le bon identifiant (`basic_auth` de Caddy, empreinte bcrypt dans le Caddyfile ; l'en-tête `WWW-Authenticate` est retiré pour que le navigateur n'ouvre pas sa propre fenêtre) |
| `/etc/cron.d/zak-stats` | la tâche horaire (`server/stats/zak-stats.cron`), lancée en tant que `caddy` |

Le bloc Caddy versionné est `server/caddy/hellozak.com.caddy` (l'empreinte du mot de passe n'y est
pas). Pour changer le mot de passe : `caddy hash-password`, remplacer l'empreinte dans le bloc
`hellozak.com` de `/etc/caddy/Caddyfile` (après l'avoir sauvegardé), `caddy validate`, puis
`systemctl reload caddy`.

Ce qui est compté (détail sur la page elle-même) : visiteurs uniques par jour (empreinte de l'IP
tronquée et du navigateur, salée par jour), pages vues, provenance, langues, systèmes, navigateurs,
appareils, lectures du film, mods téléchargés, aperçus de partage, moteurs et IA, 404, trafic ;
téléchargements GitHub par version et par fichier (installations `.dmg`/`.exe`, mises à jour `.zip`,
vérifications `latest*.yml`) ; étoiles, forks, issues, PR, contributeurs ; membres Discord.
Pas de cookie, pas de script de mesure dans les pages, rien envoyé à un tiers.

# Partage des vidéos : hellozak.com/v/

Service `zak-share` (`server/share/`, installé dans `/opt/zak/share`) : voir `server/share/README.md`.
