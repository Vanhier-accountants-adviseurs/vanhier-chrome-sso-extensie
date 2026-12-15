# Vanhier SSO – Function App

Levert de Twinfield-gegevens aan de Chrome-extensie "Vanhier Microsoft Login".

- Function App: `func-vanhier-sso` in `rg-vanhier-tools` (Flex Consumption, Node 22)
- Endpoint: `GET /api/GetTwinfieldLogin?omgeving=vanhier|kaaphoorn&onderdeel=login|otp`

## Beveiliging

Elke omgeving heeft een eigen app-registratie in Entra: **Twinfield - Vanhier** en
**Twinfield - Kaap Hoorn**. Beide hebben "Toewijzing vereist" aan, zodat alleen
toegewezen gebruikers of groepen een token krijgen. In het aanmeldlogboek staat per
aanmelding welke omgeving is gebruikt.

De Function accepteert per omgeving alleen een token van de bijbehorende registratie
(audience, tenant, scope `access_as_user` en handtekening worden gecontroleerd).
De authenticator-sleutel blijft in de Function. De extensie krijgt alleen de code
van dat moment.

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
GROEP_VANHIER="Twinfield Vanhier" GROEP_KAAPHOORN="Twinfield Kaap Hoorn" ./deploy.sh
```

Het script werkt `extension/config.js` en `extension/manifest.json` bij met de client
ID's en de URL van de Function. Commit en push die wijzigingen daarna.

## App settings

| Naam | Inhoud |
| --- | --- |
| `TENANT_ID` | Entra-tenant |
| `TWINFIELD_VANHIER_CLIENT_ID` | client ID van "Twinfield - Vanhier" |
| `TWINFIELD_KAAPHOORN_CLIENT_ID` | client ID van "Twinfield - Kaap Hoorn" |
| `TWINFIELD_USERNAME` | gebruikersnaam van het Twinfield-account |
| `TWINFIELD_PASSWORD` | wachtwoord |
| `TWINFIELD_TOTP_SECRET` | authenticator-sleutel (base32) |

## Testen

```bash
npm install && npm test
```
