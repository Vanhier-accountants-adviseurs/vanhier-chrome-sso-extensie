# Vanhier SSO – Function App

Levert de Twinfield-gegevens aan de Chrome-extensie "Vanhier Microsoft Login"
en de API voor het Twinfield-beheerscherm.

- Function App: `func-vanhier-sso` in `rg-vanhier-tools` (Flex Consumption, Node 22)
- Beheerscherm: https://vanhier-accountants-adviseurs.github.io/vanhier-chrome-sso-extensie/twinfield-beheer/

## Endpoints

| Endpoint | Voor | Wat |
| --- | --- | --- |
| `GET /api/GetTwinfieldLogin?omgeving=…&onderdeel=login\|otp\|status` | extensie | gegevens of code voor de ingelogde gebruiker; `409` als persoonlijke gegevens nog niet zijn ingevuld |
| `POST /api/TwinfieldGegevens?omgeving=…` | extensie | gebruiker slaat eigen gegevens op |
| `GET/POST /api/beheer/{gebruikers,modus,gegevens,tonen,wissen,logboek}` | beheerscherm | beheer per gebruiker en omgeving |

## Persoonlijk of algemeen

Per gebruiker en per omgeving (Vanhier BV, Kaap Hoorn):

- **Persoonlijk** (standaard): de gebruiker vult bij de eerste keer zelf gebruikersnaam,
  wachtwoord en (optioneel) de authenticator-sleutel in op de startpagina. Zonder sleutel
  vult de extensie alles in behalve de verificatiecode; die typt de gebruiker zelf over. Wijzigen kan via
  `…/start-twinfield-vanhier/?wijzigen=1`, of door een beheerder.
- **Algemeen**: het gedeelde account, voor beide omgevingen. In te stellen in het
  beheerscherm (blok "Algemene inlog"); zolang dat niet is gedaan, gelden de app settings
  `TWINFIELD_USERNAME`, `TWINFIELD_PASSWORD` en `TWINFIELD_TOTP_SECRET`.

Groepen: alleen **directe** leden van een toegewezen groep hebben toegang. Entra ondersteunt
geen geneste groepen bij toewijzing aan applicaties; wijs subgroepen daarom apart toe.

## Beveiliging

- Drie app-registraties met "Toewijzing vereist": **Twinfield - Vanhier**, **Twinfield - Kaap Hoorn**
  (gebruikers) en **Twinfield - Beheer** (beheerders). Het aanmeldlogboek in Entra laat per
  omgeving zien wie er inlogt.
- De Function controleert per endpoint het token van de juiste registratie (audience, tenant,
  scope, handtekening).
- Persoonlijke wachtwoorden en sleutels staan versleuteld (AES-256-GCM) in Table Storage;
  de versleutelsleutel staat alleen in de app settings. Authenticator-sleutels verlaten de
  server nooit richting de extensie; de extensie krijgt alleen de code van dat moment.
- In het beheerscherm staan wachtwoord en sleutel verborgen; **Tonen** wordt gelogd, net als
  elke wijziging (tabel `TwinfieldLogboek`).

## Deployen (Mac)

```bash
brew install azure-cli node   # eenmalig
cd azure-function
./deploy.sh                   # alles aanmaken of bijwerken + code deployen
./deploy.sh --gegevens        # Twinfield-gegevens wijzigen
./deploy.sh --alleen-code     # alleen nieuwe code deployen
./deploy.sh --altijd-klaar    # één instantie altijd warm (geen koude start, ca. $5/maand)
./deploy.sh --koud            # terug naar alleen betalen per gebruik
```

Optioneel kun je direct groepen toewijzen:

```bash
GROEP_VANHIER="Twinfield Vanhier" GROEP_KAAPHOORN="Twinfield Kaap Hoorn" GROEP_BEHEER="Twinfield Beheer" ./deploy.sh
```

Voor de gebruikerslijst in het beheerscherm krijgt de managed identity van de Function
Graph-rechten (Application.Read.All, GroupMember.Read.All, User.Read.All). Daarvoor moet
degene die het script draait Privileged Role Administrator of Global Administrator zijn.

Het script werkt `extension/config.js` en `extension/manifest.json` bij met de client
ID's en de URL van de Function. Commit en push die wijzigingen daarna.

## App settings

| Naam | Inhoud |
| --- | --- |
| `TENANT_ID` | Entra-tenant |
| `TWINFIELD_VANHIER_CLIENT_ID` | client ID van "Twinfield - Vanhier" |
| `TWINFIELD_KAAPHOORN_CLIENT_ID` | client ID van "Twinfield - Kaap Hoorn" |
| `TWINFIELD_BEHEER_CLIENT_ID` | client ID van "Twinfield - Beheer" |
| `TWINFIELD_USERNAME`, `TWINFIELD_PASSWORD`, `TWINFIELD_TOTP_SECRET` | het algemene account |
| `TWINFIELD_STORAGE` | verbinding met Table Storage |
| `TWINFIELD_VERSLEUTELING` | versleutelsleutel (base64, 32 bytes). **Nooit vervangen**: dan zijn alle persoonlijke gegevens onleesbaar. |

## Testen

```bash
npm install && npm test
```
