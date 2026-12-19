// Opslag van Twinfield-gegevens per gebruiker en per omgeving (Azure Table Storage).
//
// Tabel TwinfieldGebruikers: PartitionKey = omgeving, RowKey = Entra object-ID (oid).
//   naam, email, modus ("persoonlijk" | "algemeen"), username,
//   passwordEnc, sleutelEnc (versleuteld), bijgewerktOp, bijgewerktDoor, laatstGezien
//   De algemene inlog (voor alle omgevingen) staat in dezelfde tabel onder
//   PartitionKey "_algemeen", RowKey "algemeen". Zolang die er niet is, gelden de
//   app settings TWINFIELD_USERNAME / _PASSWORD / _TOTP_SECRET.
// Tabel TwinfieldLogboek: wie wat wanneer heeft ingesteld, getoond of gewist.
//
// Voor tests kan een andere opslag worden ingesteld met zetOpslag().

const crypto = require("node:crypto");
const { versleutel, ontsleutel } = require("./kluis");

const STANDAARD_MODUS = "persoonlijk";

// ---------- Table Storage ----------
function tableOpslag() {
  const { TableClient } = require("@azure/data-tables");
  const verbinding = process.env.TWINFIELD_STORAGE;
  if (!verbinding) throw new Error("TWINFIELD_STORAGE ontbreekt.");

  // http alleen voor lokaal testen (Azurite); in Azure altijd https.
  const lokaal = /TableEndpoint=http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(verbinding);
  const opties = lokaal ? { allowInsecureConnection: true } : {};
  const gebruikers = TableClient.fromConnectionString(verbinding, "TwinfieldGebruikers", opties);
  const logboek = TableClient.fromConnectionString(verbinding, "TwinfieldLogboek", opties);
  let aangemaakt = null;

  const klaar = () => {
    aangemaakt ??= Promise.all([
      gebruikers.createTable().catch(() => {}),
      logboek.createTable().catch(() => {})
    ]);
    return aangemaakt;
  };

  return {
    async lees(omgeving, oid) {
      await klaar();
      try {
        return await gebruikers.getEntity(omgeving, oid);
      } catch (error) {
        if (error.statusCode === 404) return null;
        throw error;
      }
    },
    async schrijf(omgeving, oid, velden) {
      await klaar();
      await gebruikers.upsertEntity({ partitionKey: omgeving, rowKey: oid, ...velden }, "Merge");
    },
    async lijst(omgeving) {
      await klaar();
      const uit = [];
      const filter = `PartitionKey eq '${omgeving.replace(/'/g, "''")}'`;
      for await (const e of gebruikers.listEntities({ queryOptions: { filter } })) uit.push(e);
      return uit;
    },
    async log(regel) {
      await klaar();
      const omgekeerd = String(9_999_999_999_999 - Date.now()).padStart(13, "0");
      await logboek.createEntity({
        partitionKey: "log",
        rowKey: `${omgekeerd}-${crypto.randomUUID()}`,
        ...regel
      });
    },
    async logboek(aantal) {
      await klaar();
      const uit = [];
      for await (const e of logboek.listEntities()) {
        uit.push(e);
        if (uit.length >= aantal) break;
      }
      return uit;
    }
  };
}

let opslag = null;
const backend = () => (opslag ??= tableOpslag());

function zetOpslag(nieuw) {
  opslag = nieuw;
}

// ---------- Functies ----------
function samenvatting(oid, e) {
  return {
    oid,
    naam: e?.naam || "",
    email: e?.email || "",
    modus: e?.modus || STANDAARD_MODUS,
    username: e?.username || "",
    heeftWachtwoord: !!e?.passwordEnc,
    heeftSleutel: !!e?.sleutelEnc,
    bijgewerktOp: e?.bijgewerktOp || null,
    bijgewerktDoor: e?.bijgewerktDoor || null,
    laatstGezien: e?.laatstGezien || null
  };
}

async function haalGebruiker(omgeving, oid) {
  const e = await backend().lees(omgeving, oid);
  const s = samenvatting(oid, e);
  return {
    ...s,
    // Sleutel is optioneel: zonder sleutel vult de gebruiker de code zelf in.
    ingesteld: !!(s.username && s.heeftWachtwoord),
    password: () => ontsleutel(e?.passwordEnc),
    sleutel: () => ontsleutel(e?.sleutelEnc)
  };
}

async function lijstGebruikers(omgeving) {
  return (await backend().lijst(omgeving)).map(e => samenvatting(e.rowKey, e));
}

async function zetGezien(omgeving, oid, naam, email) {
  await backend().schrijf(omgeving, oid, {
    naam: naam || "",
    email: email || "",
    laatstGezien: new Date().toISOString()
  });
}

async function zetModus(omgeving, oid, modus, door, info = {}) {
  if (!["persoonlijk", "algemeen"].includes(modus)) throw new Error("Ongeldige modus");
  await backend().schrijf(omgeving, oid, { ...schoonInfo(info), modus });
  await log({ actie: "modus", omgeving, oid, door, details: modus });
}

// Lege velden laten de bestaande waarde staan.
async function zetGegevens(omgeving, oid, { username, password, sleutel }, door, info = {}) {
  const velden = { ...schoonInfo(info), bijgewerktOp: new Date().toISOString(), bijgewerktDoor: door };
  const gewijzigd = [];

  if (username) { velden.username = username; gewijzigd.push("gebruikersnaam"); }
  if (password) { velden.passwordEnc = versleutel(password); gewijzigd.push("wachtwoord"); }
  if (sleutel) { velden.sleutelEnc = versleutel(sleutel); gewijzigd.push("sleutel"); }

  await backend().schrijf(omgeving, oid, velden);
  await log({ actie: "gegevens", omgeving, oid, door, details: gewijzigd.join(", ") });
}

async function wisGegevens(omgeving, oid, door) {
  await backend().schrijf(omgeving, oid, {
    username: "", passwordEnc: "", sleutelEnc: "",
    bijgewerktOp: new Date().toISOString(), bijgewerktDoor: door
  });
  await log({ actie: "gewist", omgeving, oid, door, details: "" });
}

async function log(regel) {
  await backend().log({ tijd: new Date().toISOString(), ...regel });
}

async function logboek(aantal = 200) {
  return (await backend().logboek(aantal)).map(e => ({
    tijd: e.tijd, actie: e.actie, omgeving: e.omgeving, oid: e.oid, door: e.door, details: e.details
  }));
}

// ---------- Algemene inlog ----------
const ALGEMEEN = ["_algemeen", "algemeen"];

async function haalAlgemeen() {
  const e = await backend().lees(...ALGEMEEN);

  if (e && e.username && e.passwordEnc) {
    return {
      bron: "beheer",
      username: e.username,
      heeftWachtwoord: true,
      heeftSleutel: !!e.sleutelEnc,
      bijgewerktOp: e.bijgewerktOp || null,
      bijgewerktDoor: e.bijgewerktDoor || null,
      password: () => ontsleutel(e.passwordEnc),
      sleutel: () => ontsleutel(e.sleutelEnc)
    };
  }

  const env = process.env;
  return {
    bron: "appsettings",
    username: env.TWINFIELD_USERNAME || "",
    heeftWachtwoord: !!env.TWINFIELD_PASSWORD,
    heeftSleutel: !!env.TWINFIELD_TOTP_SECRET,
    bijgewerktOp: null,
    bijgewerktDoor: null,
    password: () => env.TWINFIELD_PASSWORD || "",
    sleutel: () => env.TWINFIELD_TOTP_SECRET || ""
  };
}

// Lege velden laten de bestaande waarde staan. De eerste keer wordt aangevuld
// met de waarden uit de app settings, zodat de algemene inlog compleet blijft.
async function zetAlgemeen({ username, password, sleutel }, door) {
  const huidig = await haalAlgemeen();
  const gewijzigd = [];

  const velden = {
    username: username || huidig.username,
    passwordEnc: versleutel(password || huidig.password()),
    sleutelEnc: versleutel(sleutel || huidig.sleutel()),
    bijgewerktOp: new Date().toISOString(),
    bijgewerktDoor: door
  };

  if (username) gewijzigd.push("gebruikersnaam");
  if (password) gewijzigd.push("wachtwoord");
  if (sleutel) gewijzigd.push("sleutel");

  await backend().schrijf(...ALGEMEEN, velden);
  await log({ actie: "algemeen", omgeving: "alle", oid: "", door, details: gewijzigd.join(", ") });
}

function schoonInfo({ naam, email }) {
  const uit = {};
  if (naam) uit.naam = String(naam).slice(0, 200);
  if (email) uit.email = String(email).slice(0, 200);
  return uit;
}

module.exports = {
  STANDAARD_MODUS,
  zetOpslag, haalGebruiker, lijstGebruikers, zetGezien, zetModus,
  zetGegevens, wisGegevens, log, logboek, haalAlgemeen, zetAlgemeen
};
