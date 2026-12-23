# Clés d'accès (passkeys / WebAuthn)

État au 23/12/2026 : demande envoyée à Apple, réponse attendue. Sur macOS, Zak ne sait pas répondre à une demande de clé d'accès (Touch ID,
trousseau iCloud, téléphone). Sous Windows, Chromium passe la main à Windows Hello : Zak n'y touche pas.

## Ce que fait Zak en attendant

Sans rien, une demande (`navigator.credentials.get` / `create`) ne se terminait jamais dans Electron et
le bouton de la page tournait sans fin (constaté sur Meta Business Suite, reproduit sur une page de test).
`src/main/auth/Passkeys.ts` et `passkeyScript.ts` :

- demande à laquelle seuls l'ordinateur ou un téléphone peuvent répondre : refusée tout de suite
  (`NotAllowedError`, comme une fenêtre refermée dans Chrome), et un message sous la barre d'adresse l'explique ;
- demande à laquelle une clé de sécurité USB pourrait répondre : laissée ouverte, avec « Annuler la demande » ;
- clés proposées dans le remplissage automatique d'un champ (`mediation: 'conditional'`) : pas touchées.

Limites : un cadre d'un autre site (autre processus) n'est pas couvert. Les clés de sécurité USB
elles-mêmes n'ont pas été essayées avec du matériel.

## La vraie solution : l'autorisation d'Apple

`com.apple.developer.web-browser.public-key-credential` permet à un navigateur de demander des clés d'accès
pour n'importe quel site (macOS 13.3+) : trousseau iCloud, gestionnaires de mots de passe, téléphone, clés
de sécurité. Les clés du gestionnaire de mots de passe de Google n'en font pas partie.

Conditions d'après la [documentation d'Apple](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.web-browser.public-key-credential) :

| Condition | Zak |
|---|---|
| Demande faite par le **titulaire** (Account Holder) d'un compte développeur d'**organisation** | ✅ compte de l'organisation Baltazare |
| `http` et `https` déclarés dans l'Info.plist | ✅ `electron-builder.yml` (`CFBundleURLTypes`) |
| Au lancement : champ d'adresse, recherche ou favoris | ✅ barre d'adresse, page Nouvel onglet, favoris |
| Une adresse http(s) ouvre directement la page demandée, avec le contenu attendu | ✅, à une réserve près : le bloqueur de pubs et la réponse aux bandeaux de cookies sont actifs par défaut |
| Avertissement permis pour les sites dangereux | ✅ `src/main/safety/` |

### Faire la demande

1. developer.apple.com → Certificates, Identifiers & Profiles → Identifiers : vérifier que l'App ID
   **explicite** `app.zak.browser` existe (macOS), sinon le créer.
2. Connecté en titulaire du compte, ouvrir <https://developer.apple.com/contact/request/macos-browsers-passkeys/>.
3. Remplir avec les réponses ci-dessous. App Store URL et App Apple ID restent vides (Zak n'est pas sur
   l'App Store), les trois questions « App Details » sont à « Yes », et les liens et la description vont dans
   le dernier champ. Sans l'App ID de l'étape 1, le formulaire refuse l'identifiant.

| Élément | Réponse |
|---|---|
| App name | Zak |
| Bundle ID | `app.zak.browser` |
| Platform | macOS |
| Website | https://hellozak.com |
| Download link | https://github.com/guillaumevergano/zak/releases/latest/download/Zak-mac-arm64.dmg (Intel: `Zak-mac-x64.dmg`) |
| Source code | https://github.com/guillaumevergano/zak |
| Distribution | Outside the Mac App Store, Developer ID |
| Supports WebAuthn | Yes: the Chromium engine implements it. Passkey requests are declined on macOS until this entitlement is granted. |

Description à coller :

> Zak is a free, open-source desktop web browser for macOS and Windows, built on the Chromium engine
> (Electron). It is a general-purpose browser: tabs, an address bar with search, bookmarks, history,
> downloads, private windows, and it can be set as the default browser.
>
> We request com.apple.developer.web-browser.public-key-credential so that people can use their
> passkeys and security keys on any website they visit in Zak, through the system passkey sheet
> (AuthenticationServices). Today a site that asks for a passkey, such as Meta or Google, cannot be
> answered on macOS: Zak has to decline the request and people must switch to another browser.
>
> How Zak meets the web browser criteria:
> - It declares the http and https URL schemes in its Info.plist.
> - On launch it shows an address bar that accepts a URL or a search, and the user's bookmarks.
> - Opening an http or https URL navigates directly to that address and renders the page with Chromium.
>   Zak does not redirect users to other destinations.
> - It shows a warning page for sites on public phishing and malware lists; users can continue anyway.
> - By default Zak blocks ads and trackers from public filter lists and answers cookie consent banners.
>   It does not add content to pages.
>
> Passkey requests would be made only for the site shown in the tab, using the origin reported by the
> browser engine, never one supplied by the page.

### Une fois l'autorisation accordée

Ne pas ajouter l'entitlement avant : macOS refuse de lancer une app qui en déclare un sans profil qui l'accorde.

1. Activer la capacité sur l'App ID, puis créer un profil **Developer ID** pour `app.zak.browser` avec le
   certificat utilisé pour les versions.
2. `electron-builder.yml` : `mac.provisioningProfile`, et l'entitlement (avec
   `com.apple.application-identifier` et l'identifiant d'équipe) pour l'app seule, pas pour ses processus
   auxiliaires (`entitlementsInherit` à part). Le profil passe par un secret de la CI, comme le certificat.
3. Côté code, à vérifier : `app.configureWebAuthn({ platformPasskeys: true })` d'Electron est documenté pour
   les seuls domaines associés à l'app. S'il ne suffit pas avec cette autorisation, passer par
   AuthenticationServices avec un module natif (exemple : [pingdotgg/t3code#16952](https://github.com/pingdotgg/t3code/pull/16952)).
4. Remplacer le refus de `Passkeys.ts` par la fenêtre du système, et tester sur Google, Meta et GitHub avec
   un build signé.
