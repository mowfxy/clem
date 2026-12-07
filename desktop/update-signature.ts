import { execFile } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { createReadStream } from "node:fs";

/**
 * Clem's own signature on every Windows update. Clem's installers are not Authenticode-signed yet, so a code-signing
 * certificate cannot be what an update is trusted by; instead each release's latest.yml carries `clemSignature`, an
 * Ed25519 signature (made by scripts/sign-update.mjs with a private key that never leaves the release machine) over
 * the installer's version and SHA-512. An installed Clem accepts an update only when that signature verifies against
 * one of the public keys pinned below, and refuses it when the signature is missing, wrong, for another version, or
 * cannot be checked at all.
 *
 * Several keys may be pinned so the signing key can be rotated: ship a release that pins the new key next to the old
 * one, sign later releases with the new key, then drop the old key a few releases on.
 */
export const UPDATE_KEYS: readonly string[] = [
  // Ed25519, SPKI DER, base64. Private half: %USERPROFILE%\.clem\update-signing-key.pem on the release machine.
  "MCowBQYDK2VwAyEABOsiV947xn4GBYY1agzA/9mPcJ1e6eZ8/0WLCcW/o2E=",
];

/** What exactly is signed: a fixed label (so the key signs nothing else by accident), the version and the SHA-512. */
export const updateMessage = (version: string, sha512: string) => Buffer.from(`clem-update-v1\n${version}\n${sha512}\n`, "utf8");

/** SHA-512 of a file, base64, the same form latest.yml uses. */
export function fileSha512(path: string) {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha512");
    createReadStream(path).on("data", (d) => hash.update(d)).on("end", () => resolve(hash.digest("base64"))).on("error", reject);
  });
}

/** Signs a release (scripts/sign-update.mjs). */
export function signUpdate(privateKeyPem: string, version: string, sha512: string) {
  return sign(null, updateMessage(version, sha512), createPrivateKey(privateKeyPem)).toString("base64");
}

/** The pinned (SPKI, base64) form of a private key's public half. */
export const publicKeyOf = (privateKeyPem: string) => createPublicKey(createPrivateKey(privateKeyPem)).export({ type: "spki", format: "der" }).toString("base64");

/** Why an update must not be installed, or null when its Clem signature checks out. Never throws. */
export function updateSignatureProblem(update: { version?: unknown; sha512: string; signature?: unknown }, keys: readonly string[] = UPDATE_KEYS) {
  if (typeof update.version !== "string" || !/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(update.version)) return "The update names no valid version.";
  if (typeof update.signature !== "string" || !update.signature) return `Update ${update.version} carries no Clem signature.`;
  let signature: Buffer;
  try { signature = Buffer.from(update.signature, "base64"); } catch { return `Update ${update.version} has an unreadable signature.`; }
  if (signature.length !== 64) return `Update ${update.version} has an unreadable signature.`;
  const message = updateMessage(update.version, update.sha512);
  for (const key of keys) {
    try {
      if (verify(null, message, createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" }), signature)) return null;
    } catch { /* a malformed pinned key is skipped; another may still match */ }
  }
  return `Update ${update.version} is not signed by Clem.`;
}

/** The signer's subject when a file carries a valid Authenticode signature (Windows only), else null. The path goes
 *  through an environment variable, never through the command text. Fails closed: any error means "not signed". */
export function authenticodeSigner(path: string) {
  if (process.platform !== "win32") return Promise.resolve<string | null>(null);
  const command = "$s = Get-AuthenticodeSignature -LiteralPath $env:CLEM_SIGNED_FILE; if ($s.Status -eq 'Valid' -and $s.SignerCertificate) { $s.SignerCertificate.Subject }";
  return new Promise<string | null>((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-Command", command],
      { windowsHide: true, timeout: 30_000, env: { ...process.env, CLEM_SIGNED_FILE: path, PSModulePath: "" } },
      (error, stdout) => resolve(error ? null : String(stdout).trim() || null));
  });
}

/**
 * The whole decision for one downloaded installer: it must carry a valid Clem signature, and, when the running Clem
 * is itself Authenticode-signed, the installer must be validly signed by the same subject too (never signed → unsigned).
 * Returns why it is refused, or null to install.
 */
export async function updateProblem(file: string, info: { version?: unknown; clemSignature?: unknown } | undefined, runningSigner: Promise<string | null>, signerOf = authenticodeSigner, keys: readonly string[] = UPDATE_KEYS) {
  const problem = updateSignatureProblem({ version: info?.version, signature: info?.clemSignature, sha512: await fileSha512(file) }, keys);
  if (problem) return problem;
  const running = await runningSigner.catch(() => null);
  if (running && (await signerOf(file).catch(() => null)) !== running) return `Update ${String(info?.version)} is not code-signed by ${running}.`;
  return null;
}
