// Microsoft Graph via de managed identity van de Function App.
// Rechten (application): Application.Read.All, GroupMember.Read.All, User.Read.All.
// Deze worden gegeven door deploy.sh.

const GRAPH = "https://graph.microsoft.com/v1.0";

let token = null;

async function graphToken() {
  if (token && token.verlooptOp > Date.now() + 60_000) return token.waarde;

  const endpoint = process.env.IDENTITY_ENDPOINT;
  const header = process.env.IDENTITY_HEADER;
  if (!endpoint || !header) throw new Error("Geen managed identity beschikbaar.");

  const url = `${endpoint}?resource=${encodeURIComponent("https://graph.microsoft.com")}&api-version=2019-08-01`;
  const response = await fetch(url, { headers: { "X-IDENTITY-HEADER": header } });
  if (!response.ok) throw new Error(`Managed identity token HTTP ${response.status}`);

  const data = await response.json();
  token = { waarde: data.access_token, verlooptOp: Number(data.expires_on) * 1000 };
  return token.waarde;
}

async function graphAlles(pad) {
  const uit = [];
  let url = pad.startsWith("http") ? pad : `${GRAPH}${pad}`;

  while (url) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${await graphToken()}` } });
    if (!response.ok) throw new Error(`Graph HTTP ${response.status} op ${pad}`);
    const data = await response.json();
    uit.push(...(data.value || []));
    url = data["@odata.nextLink"] || null;
  }

  return uit;
}

// Alle gebruikers die (direct of via een groep) zijn toegewezen aan de
// bedrijfsapplicatie met deze client ID. Map: oid -> { naam, email }.
async function gebruikersMetToegang(clientId) {
  const sps = await graphAlles(`/servicePrincipals?$filter=appId eq '${clientId}'&$select=id`);
  if (!sps.length) return new Map();

  const toewijzingen = await graphAlles(`/servicePrincipals/${sps[0].id}/appRoleAssignedTo?$top=999`);
  const gebruikers = new Map();
  const voegToe = (u) => gebruikers.set(u.id, {
    naam: u.displayName || "",
    email: u.mail || u.userPrincipalName || ""
  });

  for (const t of toewijzingen) {
    if (t.principalType === "User") {
      const [u] = await graphAlles(`/users?$filter=id eq '${t.principalId}'&$select=id,displayName,mail,userPrincipalName`);
      if (u) voegToe(u);
    } else if (t.principalType === "Group") {
      const leden = await graphAlles(
        `/groups/${t.principalId}/transitiveMembers/microsoft.graph.user?$select=id,displayName,mail,userPrincipalName&$top=999`
      );
      leden.forEach(voegToe);
    }
  }

  return gebruikers;
}

module.exports = { gebruikersMetToegang };
