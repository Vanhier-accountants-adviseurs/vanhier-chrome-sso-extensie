// Microsoft Graph via de managed identity van de Function App.
// Rechten (application): Application.Read.All, GroupMember.Read.All, User.Read.All.
// Deze worden gegeven door deploy.sh (of handmatig door een Global Administrator).

const GRAPH = "https://graph.microsoft.com/v1.0";

// Azure bewaart tokens van een managed identity een tijd. Na het toekennen van
// nieuwe rechten kan het oude token (zonder die rechten) nog terugkomen. Een
// andere schrijfwijze van de resource geeft een apart, nieuw token; die wordt
// gebruikt als het eerste token wordt geweigerd.
const RESOURCES = ["https://graph.microsoft.com", "https://graph.microsoft.com/"];
let resourceIndex = 0;
const tokens = {};

async function graphToken(resource) {
  const t = tokens[resource];
  if (t && t.verlooptOp > Date.now() + 60_000) return t.waarde;

  const endpoint = process.env.IDENTITY_ENDPOINT;
  const header = process.env.IDENTITY_HEADER;
  if (!endpoint || !header) throw new Error("Geen managed identity beschikbaar in de Function App.");

  const url = `${endpoint}?resource=${encodeURIComponent(resource)}&api-version=2019-08-01`;
  const response = await fetch(url, { headers: { "X-IDENTITY-HEADER": header } });
  if (!response.ok) {
    throw new Error(`Token van managed identity mislukt (HTTP ${response.status}): ${(await response.text()).slice(0, 200)}`);
  }

  const data = await response.json();
  tokens[resource] = { waarde: data.access_token, verlooptOp: Number(data.expires_on) * 1000 };
  return data.access_token;
}

async function graphGet(url) {
  for (let poging = 0; poging < RESOURCES.length; poging++) {
    const resource = RESOURCES[(resourceIndex + poging) % RESOURCES.length];
    const response = await fetch(url, { headers: { Authorization: `Bearer ${await graphToken(resource)}` } });

    if (response.ok) {
      resourceIndex = RESOURCES.indexOf(resource);
      return response.json();
    }

    let detail = "";
    try {
      const fout = (await response.json()).error;
      detail = `${fout.code}: ${fout.message}`;
    } catch {}

    // Geweigerd: mogelijk een oud token zonder de nieuwe rechten -> andere variant proberen.
    if ((response.status === 401 || response.status === 403) && poging < RESOURCES.length - 1) {
      delete tokens[resource];
      continue;
    }

    throw new Error(`Graph HTTP ${response.status}${detail ? ` (${detail})` : ""}`);
  }
}

async function graphAlles(pad) {
  const uit = [];
  let url = `${GRAPH}${pad}`;

  while (url) {
    const data = await graphGet(url);
    uit.push(...(data.value || []));
    url = data["@odata.nextLink"] || null;
  }

  return uit;
}

// Alle gebruikers die zijn toegewezen aan de bedrijfsapplicatie met deze client ID:
// direct, of als DIRECT lid van een toegewezen groep. Leden van subgroepen tellen
// niet mee, want Entra geeft die ook geen toegang (geneste groepen worden bij
// toewijzing aan applicaties niet ondersteund). Map: oid -> { naam, email }.
async function gebruikersMetToegang(clientId) {
  const sps = await graphAlles(`/servicePrincipals?$filter=appId eq '${clientId}'&$select=id`);
  if (!sps.length) throw new Error(`Bedrijfsapplicatie met client ID ${clientId} niet gevonden.`);

  const toewijzingen = await graphAlles(`/servicePrincipals/${sps[0].id}/appRoleAssignedTo`);
  const gebruikers = new Map();
  const voegToe = (u) => gebruikers.set(u.id, {
    naam: u.displayName || "",
    email: u.mail || u.userPrincipalName || ""
  });

  for (const t of toewijzingen) {
    if (t.principalType === "User") {
      voegToe(await graphGet(`${GRAPH}/users/${t.principalId}?$select=id,displayName,mail,userPrincipalName`));
    } else if (t.principalType === "Group") {
      const leden = await graphAlles(
        `/groups/${t.principalId}/members?$select=id,displayName,mail,userPrincipalName`
      );
      leden.filter(l => l["@odata.type"] === "#microsoft.graph.user").forEach(voegToe);
    }
  }

  return gebruikers;
}

module.exports = { gebruikersMetToegang };
