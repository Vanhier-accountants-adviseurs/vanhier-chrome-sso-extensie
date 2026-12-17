// Versleuteling van wachtwoorden en sleutels (AES-256-GCM).
// De sleutel staat alleen in de app setting TWINFIELD_VERSLEUTELING (base64, 32 bytes).
const crypto = require("node:crypto");

function sleutel() {
  const ruw = Buffer.from(process.env.TWINFIELD_VERSLEUTELING || "", "base64");
  if (ruw.length !== 32) {
    throw new Error("TWINFIELD_VERSLEUTELING ontbreekt of is geen 32 bytes (base64).");
  }
  return ruw;
}

function versleutel(tekst) {
  if (tekst == null || tekst === "") return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", sleutel(), iv);
  const data = Buffer.concat([cipher.update(String(tekst), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

function ontsleutel(waarde) {
  if (!waarde) return "";
  const ruw = Buffer.from(waarde, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", sleutel(), ruw.subarray(0, 12));
  decipher.setAuthTag(ruw.subarray(12, 28));
  return Buffer.concat([decipher.update(ruw.subarray(28)), decipher.final()]).toString("utf8");
}

module.exports = { versleutel, ontsleutel };
