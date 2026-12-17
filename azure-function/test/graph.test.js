// Tests voor graph.js met een nagebootste managed identity en Graph.
const test = require("node:test");
const assert = require("node:assert");

process.env.IDENTITY_ENDPOINT = "http://mi.local/token";
process.env.IDENTITY_HEADER = "geheim";

let tokenAanvragen = [];
let oudTokenGeweigerd = true;

global.fetch = async (url, opties = {}) => {
  const u = new URL(url);
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

  if (u.host === "mi.local") {
    const resource = u.searchParams.get("resource");
    tokenAanvragen.push(resource);
    // Zonder slash: oud token uit de cache (zonder rechten). Met slash: nieuw token.
    return json(200, { access_token: resource.endsWith("/") ? "nieuw" : "oud", expires_on: String(Math.floor(Date.now() / 1000) + 3600) });
  }

  const token = opties.headers.Authorization.split(" ")[1];
  if (token === "oud" && oudTokenGeweigerd) {
    return json(403, { error: { code: "Authorization_RequestDenied", message: "Insufficient privileges to complete the operation." } });
  }

  const pad = u.pathname.replace("/v1.0", "");
  if (pad === "/servicePrincipals" && u.searchParams.get("$filter").includes("onbekend")) return json(200, { value: [] });
  if (pad === "/servicePrincipals") return json(200, { value: [{ id: "sp1" }] });
  if (pad === "/servicePrincipals/sp1/appRoleAssignedTo") {
    return json(200, { value: [{ principalType: "User", principalId: "u1" }, { principalType: "Group", principalId: "g1" }] });
  }
  if (pad === "/users/u1") return json(200, { id: "u1", displayName: "Anna", mail: "anna@vanhier.nl" });
  if (pad === "/groups/g1/transitiveMembers") {
    if (!u.searchParams.get("$skiptoken")) {
      return json(200, {
        value: [
          { "@odata.type": "#microsoft.graph.user", id: "u2", displayName: "Bob", userPrincipalName: "bob@vanhier.nl" },
          { "@odata.type": "#microsoft.graph.group", id: "g2", displayName: "Subgroep" }
        ],
        "@odata.nextLink": "https://graph.microsoft.com/v1.0/groups/g1/transitiveMembers?$skiptoken=2"
      });
    }
    return json(200, { value: [{ "@odata.type": "#microsoft.graph.user", id: "u3", displayName: "Carla", mail: "carla@vanhier.nl" }] });
  }
  return json(404, { error: { code: "NotFound", message: pad } });
};

const { gebruikersMetToegang } = require("../src/lib/graph");

test("oud token geweigerd -> nieuw token via andere resource, lijst compleet", async () => {
  const g = await gebruikersMetToegang("app-id");
  assert.deepEqual([...g.keys()].sort(), ["u1", "u2", "u3"], "direct + groep (met paginering), geen subgroep");
  assert.equal(g.get("u2").email, "bob@vanhier.nl");
  assert.deepEqual(tokenAanvragen, ["https://graph.microsoft.com", "https://graph.microsoft.com/"]);
});

test("onbekende app geeft duidelijke fout", async () => {
  await assert.rejects(gebruikersMetToegang("onbekend"), /niet gevonden/);
});

test("echte weigering geeft melding met Graph-foutcode", async () => {
  // Beide tokens geweigerd
  const oud = global.fetch;
  global.fetch = async (url, opties) => {
    if (new URL(url).host === "mi.local") return oud(url, opties);
    return { ok: false, status: 403, json: async () => ({ error: { code: "Authorization_RequestDenied", message: "Insufficient privileges" } }) };
  };
  await assert.rejects(gebruikersMetToegang("app-id"), /Graph HTTP 403 \(Authorization_RequestDenied: Insufficient privileges\)/);
  global.fetch = oud;
});
