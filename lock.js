// Keys that can change a store are kept encrypted on the phone. The password itself is never kept.
const ROUNDS = 600_000;

const toText = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const toBytes = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
// ۱۲۳, ١٢٣ and 123 are the same password, whatever keyboard is open.
const plain = (password) => password.normalize("NFKC").replace(/[۰-۹٠-٩]/g, (digit) => digit.charCodeAt(0) & 15);

export const SHORTEST = 6;
export const samePassword = (a, b) => plain(a) === plain(b);
export const newSalt = () => toText(crypto.getRandomValues(new Uint8Array(16)));

/** The encryption key that belongs to a password. It can't be read out again. */
export async function keyFrom(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(plain(password)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: toBytes(salt), iterations: ROUNDS }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: toText(iv), data: toText(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)))) };
}

/** What was sealed, or null when the key is wrong. */
export async function unseal(key, { iv, data }) {
  const buffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toBytes(iv) }, key, toBytes(data)).catch(() => null);
  return buffer && JSON.parse(new TextDecoder().decode(buffer));
}
