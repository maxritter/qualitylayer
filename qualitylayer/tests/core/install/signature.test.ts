// The release's SHA256SUMS carries an SSH signature (ssh-keygen -Y sign, namespace
// qualitylayer-release); `qualitylayer update` checks it in TypeScript against the key compiled
// in. The signatures here come from the real ssh-keygen with a throwaway key.

import { describe, expect, test } from "bun:test"
import {
  RELEASE_NAMESPACE,
  RELEASE_SIGNER,
  verifyReleaseSignature,
} from "../../../src/core/install/signature.ts"
import { makeSigner, sumsOf } from "../../helpers/releaseSigning.ts"

const SUMS = sumsOf({ "qualitylayer-linux-x64": "binary", "install.sh": "#!/bin/sh\n" })
const bytes = (text: string) => new TextEncoder().encode(text)

describe("verifyReleaseSignature", () => {
  const signer = makeSigner()
  const signature = signer.sign(SUMS)

  test("a SHA256SUMS signed with the key verifies against that key, also with Windows line endings", () => {
    expect(verifyReleaseSignature(bytes(SUMS), signature, signer.publicKey)).toBe(true)

    expect(
      verifyReleaseSignature(bytes(SUMS), signature.replace(/\n/g, "\r\n"), signer.publicKey),
    ).toBe(true)
  })

  test("a changed file, another key or namespace, a damaged signature and a wrong key all fail without throwing", () => {
    const changed = bytes(SUMS)
    changed[0] = changed[0] === 0x30 ? 0x31 : 0x30
    expect(verifyReleaseSignature(changed, signature, signer.publicKey)).toBe(false)

    const other = makeSigner()
    expect(verifyReleaseSignature(bytes(SUMS), other.sign(SUMS), signer.publicKey)).toBe(false)
    expect(verifyReleaseSignature(bytes(SUMS), signer.sign(SUMS, "file"), signer.publicKey)).toBe(
      false,
    )

    expect(verifyReleaseSignature(bytes(SUMS), "", signer.publicKey)).toBe(false)
    expect(verifyReleaseSignature(bytes(SUMS), "not a signature", signer.publicKey)).toBe(false)
    expect(
      verifyReleaseSignature(
        bytes(SUMS),
        signature.replace(/[A-Za-z0-9]{8}$/m, "AAAAAAAA"),
        signer.publicKey,
      ),
    ).toBe(false)

    const body = /-----BEGIN SSH SIGNATURE-----\n([\s\S]+?)\n-----END SSH SIGNATURE-----/.exec(
      signature,
    )?.[1]
    const grown = Buffer.concat([Buffer.from(body ?? "", "base64"), Buffer.from([0, 0, 0, 0])])
    const armored = `-----BEGIN SSH SIGNATURE-----\n${grown.toString("base64")}\n-----END SSH SIGNATURE-----\n`
    expect(verifyReleaseSignature(bytes(SUMS), armored, signer.publicKey)).toBe(false)

    const lines = signature.trim().split("\n")
    const cut = [lines[0], lines[1]?.slice(0, 40), lines[lines.length - 1]].join("\n")
    expect(verifyReleaseSignature(bytes(SUMS), cut, signer.publicKey)).toBe(false)

    expect(verifyReleaseSignature(bytes(SUMS), signature, "")).toBe(false)
    expect(verifyReleaseSignature(bytes(SUMS), signature, "ssh-rsa AAAAB3NzaC1yc2E")).toBe(false)
    expect(verifyReleaseSignature(bytes(SUMS), signature, "ssh-ed25519 AAAA")).toBe(false)
  })

  test("the key compiled in is the published release signer, in the release namespace", () => {
    expect(RELEASE_NAMESPACE).toBe("qualitylayer-release")
    expect(RELEASE_SIGNER).toBe(
      "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOvc89TsfxkzK1lxTNLr/FHwImLq1oUWYmmXQ1iYL2oU release@qualitylayer.dev",
    )
  })
})
