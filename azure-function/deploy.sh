#!/usr/bin/env bash
# =====================================================================
# Vanhier SSO - Twinfield Function App deployen (macOS)
#
# Gebruik (vanuit de map azure-function):
#   ./deploy.sh                 alles aanmaken/bijwerken en code deployen
#   ./deploy.sh --gegevens      ook de Twinfield-gegevens opnieuw invoeren
#   ./deploy.sh --alleen-code   alleen de code opnieuw deployen
#   ./deploy.sh --altijd-klaar  één instantie altijd warm houden (geen koude start,
#                               ca. $5 per maand bij 512 MB)
#   ./deploy.sh --koud          terug naar standaard (alleen betalen per gebruik)
#
# Nodig: Azure CLI (brew install azure-cli), Node.js 20+ (brew install node), zip.
# Rechten: Contributor op rg-vanhier-tools, en in Entra: app-registraties
# aanmaken en admin consent geven (bijv. Cloud Application Administrator).
# Voor de Graph-rechten van de managed identity (gebruikerslijst in het
# beheerscherm) is Privileged Role Administrator of Global Administrator nodig.
#
# Het script is veilig om opnieuw te draaien: bestaande onderdelen worden
# hergebruikt en bijgewerkt.
# =====================================================================
set -euo pipefail

# ---------- Instellingen ----------
SUBSCRIPTION_ID="bcbc7cbb-6f38-45e7-ace5-8809fa4eed43"
TENANT_ID="790e3646-e472-40af-b3ee-1ce89d1472c3"
RESOURCE_GROUP="rg-vanhier-tools"
REGION="westeurope"

# Naam moet wereldwijd uniek zijn en met "func-" beginnen (zie extension/manifest.json).
FUNCTION_APP="${FUNCTION_APP:-func-vanhier-sso}"
# 3-24 tekens, alleen kleine letters en cijfers, wereldwijd uniek.
STORAGE_ACCOUNT="${STORAGE_ACCOUNT:-stvanhiersso}"

EXTENSION_ID="lbdoddiodjjbglpdolhoindidpmfmhjj"
REDIRECT_URI="https://${EXTENSION_ID}.chromiumapp.org/entra"

APP_VANHIER="Twinfield - Vanhier"
APP_KAAPHOORN="Twinfield - Kaap Hoorn"
APP_BEHEER="Twinfield - Beheer"

PAGES_ORIGIN="https://vanhier-accountants-adviseurs.github.io"
REDIRECT_BEHEER="$PAGES_ORIGIN/vanhier-chrome-sso-extensie/twinfield-beheer/"

# Optioneel: Entra-groepen die toegang krijgen (weergavenaam). Leeg = later zelf toewijzen.
GROEP_VANHIER="${GROEP_VANHIER:-}"
GROEP_KAAPHOORN="${GROEP_KAAPHOORN:-}"
# Beheerders van het Twinfield-beheerscherm.
GROEP_BEHEER="${GROEP_BEHEER:-}"

# Graph-rechten (application) voor de managed identity van de Function:
# toegewezen gebruikers en groepsleden opvragen voor het beheerscherm.
GRAPH_ROLLEN="9a5d68dd-52b0-4cc2-bd40-abcf44ac3a30 98830695-27a2-44f7-8c18-0c3ebc9698f6 df021288-bdef-4463-88db-98f22de89214"
# Application.Read.All, GroupMember.Read.All, User.Read.All

GRAPH="https://graph.microsoft.com/v1.0"
GRAPH_APP_ID="00000003-0000-0000-c000-000000000000"
GRAPH_OPENID="37f7f235-527c-4136-accd-4a02d197296e"
GRAPH_PROFILE="14dad69e-099b-42c9-810b-d002981feec1"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

GEGEVENS_OPNIEUW=false
ALLEEN_CODE=false
ALTIJD_KLAAR=""
for arg in "$@"; do
  case "$arg" in
    --gegevens) GEGEVENS_OPNIEUW=true ;;
    --alleen-code) ALLEEN_CODE=true ;;
    --altijd-klaar) ALTIJD_KLAAR=aan ;;
    --koud) ALTIJD_KLAAR=uit ;;
    *) echo "Onbekende optie: $arg"; exit 1 ;;
  esac
done

stap() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
fout() { printf '\033[1;31mFOUT: %s\033[0m\n' "$*" >&2; exit 1; }

# ---------- Controles ----------
stap "Benodigdheden controleren"
command -v az >/dev/null || fout "Azure CLI ontbreekt. Installeer met: brew install azure-cli"
command -v node >/dev/null || fout "Node.js ontbreekt. Installeer met: brew install node"
command -v npm >/dev/null || fout "npm ontbreekt. Installeer met: brew install node"
command -v zip >/dev/null || fout "zip ontbreekt."
info "Alles aanwezig."

stap "Aanmelden bij Azure"
# Controleer of er echt geldige tokens zijn, voor Azure én Microsoft Graph.
# Een oude sessie (bijv. na een wachtwoordwijziging) wordt vervangen door een nieuwe login.
if ! az account get-access-token --tenant "$TENANT_ID" --only-show-errors >/dev/null 2>&1 ||
   ! az account get-access-token --tenant "$TENANT_ID" --resource-type ms-graph --only-show-errors >/dev/null 2>&1; then
  info "Geen geldige Azure-sessie, opnieuw aanmelden..."
  az logout --only-show-errors >/dev/null 2>&1 || true
  az login --tenant "$TENANT_ID" --only-show-errors >/dev/null || fout "Aanmelden mislukt."
  az account get-access-token --tenant "$TENANT_ID" --resource-type ms-graph --only-show-errors >/dev/null 2>&1 ||
    fout "Aanmelden bij Microsoft Graph mislukt."
fi
az account set --subscription "$SUBSCRIPTION_ID"
info "Abonnement: $(az account show --query name -o tsv)"
info "Aangemeld als: $(az account show --query user.name -o tsv)"

# ---------- App-registraties ----------
# Maakt of werkt een app-registratie bij en geeft de client ID terug (op stdout).
registratie() {
  # Draait in een subshell: bij elke fout expliciet stoppen met "|| return 1".
  local naam="$1" groep="$2" redirect="$3"
  local app_id obj_id scope_id sp_id groep_id body aantal

  aantal="$(az ad app list --display-name "$naam" --query "length([?displayName=='$naam'])" -o tsv)" || return 1
  [[ "$aantal" =~ ^[0-9]+$ ]] || return 1
  if (( aantal > 1 )); then
    echo "Er zijn $aantal app-registraties met de naam '$naam'. Verwijder de dubbele en probeer opnieuw." >&2
    return 1
  fi

  app_id="$(az ad app list --display-name "$naam" --query "[?displayName=='$naam'] | [0].appId" -o tsv)" || return 1

  if [[ -z "$app_id" ]]; then
    info "Aanmaken: $naam" >&2
    app_id="$(az ad app create --display-name "$naam" --sign-in-audience AzureADMyOrg --query appId -o tsv)" || return 1
  else
    info "Bestaat al: $naam ($app_id)" >&2
  fi

  [[ "$app_id" =~ ^[0-9a-f-]{36}$ ]] || return 1
  obj_id="$(az ad app show --id "$app_id" --query id -o tsv)" || return 1

  az ad app update --id "$app_id" --identifier-uris "api://$app_id" --only-show-errors >/dev/null || return 1

  scope_id="$(az ad app show --id "$app_id" --query "api.oauth2PermissionScopes[?value=='access_as_user'].id | [0]" -o tsv)" || return 1
  if [[ -z "$scope_id" ]]; then
    scope_id="$(uuidgen | tr '[:upper:]' '[:lower:]')"
  fi

  # API-scope, v2-tokens en de redirect van de Chrome-extensie.
  body="$(cat <<JSON
{
  "api": {
    "requestedAccessTokenVersion": 2,
    "oauth2PermissionScopes": [{
      "id": "$scope_id",
      "value": "access_as_user",
      "type": "User",
      "isEnabled": true,
      "adminConsentDisplayName": "$naam gebruiken",
      "adminConsentDescription": "Hiermee kan de Vanhier Chrome-extensie namens de gebruiker inloggen bij $naam.",
      "userConsentDisplayName": "$naam gebruiken",
      "userConsentDescription": "Inloggen bij $naam via de Vanhier Chrome-extensie."
    }]
  },
  "spa": { "redirectUris": ["$redirect"] },
  "notes": "Beheerd door azure-function/deploy.sh in vanhier-chrome-sso-extensie."
}
JSON
)"
  az rest --method PATCH --uri "$GRAPH/applications/$obj_id" \
    --headers "Content-Type=application/json" --body "$body" --only-show-errors >/dev/null || return 1

  # Rechten: de eigen API-scope plus openid/profile.
  body="$(cat <<JSON
{
  "requiredResourceAccess": [
    { "resourceAppId": "$app_id", "resourceAccess": [{ "id": "$scope_id", "type": "Scope" }] },
    { "resourceAppId": "$GRAPH_APP_ID", "resourceAccess": [
      { "id": "$GRAPH_OPENID", "type": "Scope" },
      { "id": "$GRAPH_PROFILE", "type": "Scope" }
    ]}
  ]
}
JSON
)"
  az rest --method PATCH --uri "$GRAPH/applications/$obj_id" \
    --headers "Content-Type=application/json" --body "$body" --only-show-errors >/dev/null || return 1

  # Bedrijfsapplicatie met "Toewijzing vereist": alleen toegewezen gebruikers krijgen een token.
  sp_id="$(az ad sp list --filter "appId eq '$app_id'" --query "[0].id" -o tsv)" || return 1
  if [[ -z "$sp_id" ]]; then
    sp_id="$(az ad sp create --id "$app_id" --query id -o tsv)" || return 1
    sleep 10
  fi
  az rest --method PATCH --uri "$GRAPH/servicePrincipals/$sp_id" \
    --headers "Content-Type=application/json" \
    --body '{"appRoleAssignmentRequired": true, "tags": ["WindowsAzureActiveDirectoryIntegratedApp", "HideApp"]}' \
    --only-show-errors >/dev/null || return 1

  # Admin consent, zodat gebruikers geen toestemmingsscherm krijgen.
  local poging
  for poging in 1 2 3 4 5; do
    if az ad app permission admin-consent --id "$app_id" --only-show-errors >/dev/null 2>&1; then
      break
    fi
    if [[ $poging == 5 ]]; then
      echo "Admin consent voor $naam mislukt. Geef het handmatig in Entra (API-machtigingen) of controleer je rechten." >&2
      return 1
    fi
    sleep 10
  done

  if [[ -n "$groep" ]]; then
    groep_id="$(az ad group show --group "$groep" --query id -o tsv 2>/dev/null || true)"
    if [[ -z "$groep_id" ]]; then
      info "Groep '$groep' niet gevonden, toewijzing overgeslagen." >&2
    else
      az rest --method POST --uri "$GRAPH/servicePrincipals/$sp_id/appRoleAssignedTo" \
        --headers "Content-Type=application/json" \
        --body "{\"principalId\":\"$groep_id\",\"resourceId\":\"$sp_id\",\"appRoleId\":\"00000000-0000-0000-0000-000000000000\"}" \
        --only-show-errors >/dev/null 2>&1 || true
      info "Groep '$groep' toegewezen aan $naam." >&2
    fi
  fi

  echo "$app_id"
}

if [[ "$ALLEEN_CODE" == false ]]; then
  stap "App-registraties in Entra"
  CLIENT_ID_VANHIER="$(registratie "$APP_VANHIER" "$GROEP_VANHIER" "$REDIRECT_URI")" ||
    fout "App-registratie '$APP_VANHIER' mislukt (zie de melding hierboven)."
  CLIENT_ID_KAAPHOORN="$(registratie "$APP_KAAPHOORN" "$GROEP_KAAPHOORN" "$REDIRECT_URI")" ||
    fout "App-registratie '$APP_KAAPHOORN' mislukt (zie de melding hierboven)."
  CLIENT_ID_BEHEER="$(registratie "$APP_BEHEER" "$GROEP_BEHEER" "$REDIRECT_BEHEER")" ||
    fout "App-registratie '$APP_BEHEER' mislukt (zie de melding hierboven)."
  info "$APP_VANHIER:   $CLIENT_ID_VANHIER"
  info "$APP_KAAPHOORN: $CLIENT_ID_KAAPHOORN"
  info "$APP_BEHEER:    $CLIENT_ID_BEHEER"

  # ---------- Storage + Function App ----------
  stap "Storage account $STORAGE_ACCOUNT"
  if ! az storage account show -g "$RESOURCE_GROUP" -n "$STORAGE_ACCOUNT" --only-show-errors >/dev/null 2>&1; then
    az storage account create -g "$RESOURCE_GROUP" -n "$STORAGE_ACCOUNT" -l "$REGION" \
      --sku Standard_LRS --kind StorageV2 --allow-blob-public-access false \
      --min-tls-version TLS1_2 --only-show-errors >/dev/null
    info "Aangemaakt."
  else
    info "Bestaat al."
  fi

  stap "Function App $FUNCTION_APP (Flex Consumption, Node 22)"
  if ! az functionapp show -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" --only-show-errors >/dev/null 2>&1; then
    az functionapp create -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
      --storage-account "$STORAGE_ACCOUNT" --flexconsumption-location "$REGION" \
      --runtime node --runtime-version 22 --only-show-errors >/dev/null
    info "Aangemaakt."
  else
    info "Bestaat al."
  fi

  az functionapp update -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" --set httpsOnly=true \
    --only-show-errors >/dev/null 2>&1 || true

  az functionapp cors add -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --allowed-origins "chrome-extension://$EXTENSION_ID" --only-show-errors >/dev/null 2>&1 || true
  # Beheerscherm op GitHub Pages
  az functionapp cors add -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --allowed-origins "$PAGES_ORIGIN" --only-show-errors >/dev/null 2>&1 || true

  # ---------- Managed identity + Graph ----------
  stap "Managed identity en Graph-rechten (voor de gebruikerslijst in het beheerscherm)"
  MI_ID="$(az functionapp identity assign -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --query principalId -o tsv --only-show-errors)" || fout "Managed identity aanzetten mislukt."
  GRAPH_SP_ID="$(az ad sp show --id "$GRAPH_APP_ID" --query id -o tsv --only-show-errors)" ||
    fout "Microsoft Graph niet gevonden in Entra."
  BESTAAND="$(az rest --method GET --uri "$GRAPH/servicePrincipals/$MI_ID/appRoleAssignments" \
    --query "value[].appRoleId" -o tsv --only-show-errors 2>/dev/null || true)"
  graph_ok=true
  for rol in $GRAPH_ROLLEN; do
    if grep -q "$rol" <<<"$BESTAAND"; then continue; fi
    if ! az rest --method POST --uri "$GRAPH/servicePrincipals/$MI_ID/appRoleAssignments" \
         --headers "Content-Type=application/json" \
         --body "{\"principalId\":\"$MI_ID\",\"resourceId\":\"$GRAPH_SP_ID\",\"appRoleId\":\"$rol\"}" \
         --only-show-errors >/dev/null 2>&1; then
      graph_ok=false
    fi
  done
  if [[ "$graph_ok" == true ]]; then
    info "In orde."
  else
    info "LET OP: Graph-rechten konden niet (allemaal) worden gegeven. Daarvoor is de rol"
    info "Privileged Role Administrator of Global Administrator nodig. Zonder deze rechten"
    info "toont het beheerscherm alleen gebruikers die al eens hebben ingelogd of zijn ingesteld."
  fi

  # ---------- App settings ----------
  stap "Instellingen"
  heeft_gegevens="$(az functionapp config appsettings list -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --query "[?name=='TWINFIELD_TOTP_SECRET'].name | [0]" -o tsv)"

  SETTINGS_FILE="$(mktemp)"
  chmod 600 "$SETTINGS_FILE"
  trap 'rm -f "$SETTINGS_FILE"' EXIT

  # Versleutelsleutel voor persoonlijke gegevens: alleen aanmaken als hij nog niet
  # bestaat. NOOIT vervangen: dan zijn alle opgeslagen persoonlijke gegevens onleesbaar.
  heeft_versleuteling="$(az functionapp config appsettings list -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --query "[?name=='TWINFIELD_VERSLEUTELING'].name | [0]" -o tsv)"
  NIEUWE_VERSLEUTELING=""
  if [[ -z "$heeft_versleuteling" ]]; then
    NIEUWE_VERSLEUTELING="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64"))')"
    info "Nieuwe versleutelsleutel aangemaakt voor persoonlijke gegevens."
  fi

  TWINFIELD_STORAGE_CS="$(az storage account show-connection-string -g "$RESOURCE_GROUP" -n "$STORAGE_ACCOUNT" \
    --query connectionString -o tsv --only-show-errors)" || fout "Verbindingsgegevens van de storage niet opgehaald."

  export TENANT_ID CLIENT_ID_VANHIER CLIENT_ID_KAAPHOORN CLIENT_ID_BEHEER TWINFIELD_STORAGE_CS NIEUWE_VERSLEUTELING

  if [[ -z "$heeft_gegevens" || "$GEGEVENS_OPNIEUW" == true ]]; then
    info "Voer de gegevens van het ALGEMENE Twinfield-account in (worden niet getoond of opgeslagen op deze Mac)."
    read -r -p "    Gebruikersnaam (e-mailadres): " TF_USER
    read -r -s -p "    Wachtwoord: " TF_PASS; echo
    read -r -s -p "    Authenticator-sleutel (base32): " TF_TOTP; echo
    [[ -n "$TF_USER" && -n "$TF_PASS" && -n "$TF_TOTP" ]] || fout "Alle drie de gegevens zijn verplicht."
    export TF_USER TF_PASS TF_TOTP
  else
    info "Algemene Twinfield-gegevens staan al in Azure (gebruik --gegevens om ze te wijzigen)."
  fi

  node -e '
    const e = process.env;
    const s = {
      TENANT_ID: e.TENANT_ID,
      TWINFIELD_VANHIER_CLIENT_ID: e.CLIENT_ID_VANHIER,
      TWINFIELD_KAAPHOORN_CLIENT_ID: e.CLIENT_ID_KAAPHOORN,
      TWINFIELD_BEHEER_CLIENT_ID: e.CLIENT_ID_BEHEER,
      TWINFIELD_STORAGE: e.TWINFIELD_STORAGE_CS
    };
    if (e.NIEUWE_VERSLEUTELING) s.TWINFIELD_VERSLEUTELING = e.NIEUWE_VERSLEUTELING;
    if (e.TF_USER) {
      s.TWINFIELD_USERNAME = e.TF_USER;
      s.TWINFIELD_PASSWORD = e.TF_PASS;
      s.TWINFIELD_TOTP_SECRET = e.TF_TOTP.replace(/\s+/g, "").toUpperCase();
    }
    require("fs").writeFileSync(process.argv[1], JSON.stringify(s));
  ' "$SETTINGS_FILE"
  unset TF_USER TF_PASS TF_TOTP TWINFIELD_STORAGE_CS NIEUWE_VERSLEUTELING

  az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --settings "@$SETTINGS_FILE" --only-show-errors >/dev/null
  rm -f "$SETTINGS_FILE"
  info "Opgeslagen."
fi

# ---------- Koude start ----------
if [[ "$ALTIJD_KLAAR" == "aan" ]]; then
  stap "Eén instantie altijd klaar zetten (512 MB)"
  az functionapp scale config set -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --instance-memory 512 --only-show-errors >/dev/null || fout "Instantiegrootte instellen mislukt."
  az functionapp scale config always-ready set -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --settings http=1 --only-show-errors >/dev/null || fout "Always ready instellen mislukt."
  info "Ingesteld. Kosten: ca. 512 MB x hele maand aan het basistarief."
elif [[ "$ALTIJD_KLAAR" == "uit" ]]; then
  stap "Always ready uitzetten"
  az functionapp scale config always-ready delete -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
    --setting-names http --only-show-errors >/dev/null || fout "Always ready uitzetten mislukt."
  info "Uitgezet."
fi

# ---------- Code deployen ----------
stap "Code bouwen en deployen"
BUILD_DIR="$(mktemp -d)"
cp -R "$SCRIPT_DIR/host.json" "$SCRIPT_DIR/package.json" "$SCRIPT_DIR/src" "$BUILD_DIR/"
( cd "$BUILD_DIR" && npm install --omit=dev --no-audit --no-fund --silent && zip -qr app.zip host.json package.json src node_modules )

poging=1
until az functionapp deployment source config-zip -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
        --src "$BUILD_DIR/app.zip" --only-show-errors >/dev/null; do
  (( poging >= 3 )) && fout "Deployen mislukt."
  info "Nog niet gelukt, opnieuw proberen over 20 seconden..."
  sleep 20
  poging=$((poging + 1))
done
rm -rf "$BUILD_DIR"
info "Gedeployd."

# Hostnaam opvragen. Nieuwe apps kunnen een unieke naam krijgen (bijv.
# naam-abc123.westeurope-01.azurewebsites.net), dus nooit aannemen.
HOST="$(az functionapp show -g "$RESOURCE_GROUP" -n "$FUNCTION_APP" \
  --query "defaultHostName || properties.defaultHostName || hostNames[0]" -o tsv 2>/dev/null || true)"
if [[ -z "$HOST" || "$HOST" == "None" ]]; then
  SITE_ID="/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Web/sites/$FUNCTION_APP"
  HOST="$(az rest --method GET --uri "https://management.azure.com$SITE_ID?api-version=2024-04-01" \
    --query "properties.defaultHostName || properties.hostNames[0]" -o tsv 2>/dev/null || true)"
fi
[[ "$HOST" =~ ^[a-z0-9.-]+\.azurewebsites\.net$ ]] ||
  fout "Hostnaam van $FUNCTION_APP niet gevonden (kreeg: '$HOST'). Config is niet aangepast."
info "Hostnaam: $HOST"
FUNCTION_URL="https://$HOST/api/GetTwinfieldLogin"

# ---------- Extensie-config bijwerken ----------
if [[ "$ALLEEN_CODE" == false ]]; then
  stap "Extensie-config bijwerken"
  export FUNCTION_URL HOST CONFIG_JS="$REPO_DIR/extension/config.js" MANIFEST="$REPO_DIR/extension/manifest.json"
  export BEHEER_JS="$REPO_DIR/twinfield-beheer/config.js" CLIENT_ID_BEHEER
  node -e '
    const fs = require("fs");
    let c = fs.readFileSync(process.env.CONFIG_JS, "utf8");
    c = c.replace(/(twinfieldFunctionUrl:\s*")[^"]*(")/, `$1${process.env.FUNCTION_URL}$2`);
    c = c.replace(/(vanhier:\s*\{\s*clientId:\s*")[^"]*(")/, `$1${process.env.CLIENT_ID_VANHIER}$2`);
    c = c.replace(/(kaaphoorn:\s*\{\s*clientId:\s*")[^"]*(")/, `$1${process.env.CLIENT_ID_KAAPHOORN}$2`);
    fs.writeFileSync(process.env.CONFIG_JS, c);

    let m = fs.readFileSync(process.env.MANIFEST, "utf8");
    // Vervangt de func-...-host, of een lege "https:///*" van een eerdere mislukte run.
    m = m.replace(/https:\/\/(func-[^"]*\.azurewebsites\.net)?\/\*/, `https://${process.env.HOST}/*`);
    fs.writeFileSync(process.env.MANIFEST, m);

    let b = fs.readFileSync(process.env.BEHEER_JS, "utf8");
    b = b.replace(/(clientId:\s*")[^"]*(")/, `$1${process.env.CLIENT_ID_BEHEER}$2`);
    b = b.replace(/(apiBasis:\s*")[^"]*(")/, `$1https://${process.env.HOST}/api$2`);
    fs.writeFileSync(process.env.BEHEER_JS, b);
  '
  info "extension/config.js, extension/manifest.json en twinfield-beheer/config.js bijgewerkt."
fi

# ---------- Controle ----------
stap "Controle"
sleep 5
status="$(curl -s -o /dev/null -w '%{http_code}' "$FUNCTION_URL?omgeving=vanhier" || true)"
if [[ "$status" == "401" ]]; then
  info "Function reageert correct (401 zonder token)."
else
  info "Let op: verwacht 401, kreeg $status. De eerste start kan een minuut duren; probeer:"
  info "  curl -i \"$FUNCTION_URL?omgeving=vanhier\""
fi

cat <<EOF

Klaar.

  Function URL:        $FUNCTION_URL
  $APP_VANHIER:   ${CLIENT_ID_VANHIER:-(ongewijzigd)}
  $APP_KAAPHOORN: ${CLIENT_ID_KAAPHOORN:-(ongewijzigd)}
  $APP_BEHEER:    ${CLIENT_ID_BEHEER:-(ongewijzigd)}
  Beheerscherm:        $REDIRECT_BEHEER

Volgende stappen:
  1. Wijs gebruikers of groepen toe in Entra > Bedrijfsapplicaties >
     "$APP_VANHIER" en "$APP_KAAPHOORN" > Gebruikers en groepen.
  2. Wijs de beheerders (groep) toe aan "$APP_BEHEER".
  3. Commit en push de bijgewerkte extension/config.js, manifest.json en
     twinfield-beheer/config.js (git status laat zien wat er is gewijzigd).
EOF
