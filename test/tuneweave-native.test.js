import { expect, test } from "bun:test"
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rm, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { nativeCpuFingerprint, nativeHostFingerprint } from "../../../lib/native-cpu.ts"
import { nativeSourcePin } from "../../../lib/native-source-pins.ts"
import { TuneWeaveService } from "../services/tuneweave/service.ts"

test("source installs verify their own digest and rebuild only the selected dependency", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lotus-tune-native-"))
  const cpu = { platform: "linux", arch: "x64", known: true, system: "glibc:2.39", features: ["sse2"] }
  const version = "1.0.0-beta.4"
  const manifest = { version, api_version: "v1", compatibility_profiles: ["tuneweave-http-v1"], artifacts: [{
    platform: "linux", architecture: "x86_64", download_url: `https://github.com/MOPELotus/TuneWeave/releases/download/v${version}/fixture`,
    verification: { algorithm: "sha256", checksum_url: `https://github.com/MOPELotus/TuneWeave/releases/download/v${version}/fixture.sha256` },
  }] }
  let builds = 0
  const root = join(dir, "instance"), cache = join(dir, "cache"), candidate = join(dir, "candidate")
  await writeFile(candidate, "synthetic-built-binary")
  const service = new TuneWeaveService({ root, nativeCacheRoot: cache, platform: "linux", arch: "x64", cpu: async () => cpu,
    fetch: async () => { throw Error("source path must not download a prebuilt binary") },
    buildNative: async options => { builds++; expect(options.component).toBe("tuneweave"); expect(options.version).toBe(version); return candidate },
  })
  try {
    await mkdir(join(root, "bin"), { recursive: true })
    await writeFile(join(root, "bin", "tuneweave"), "previous-prebuilt")
    expect(await service.verifyInstalled(manifest)).toBe(false)
    expect(builds).toBe(0)
    const release = await service.downloadRelease({ ...manifest, artifacts: [] })
    await mkdir(join(root, "bin"), { recursive: true })
    await copyFile(release.file, join(root, "bin", "tuneweave"))
    expect(await service.verifyInstalled(manifest)).toBe(true)
    expect(builds).toBe(1)
    expect(await service.verifyInstalled({ ...manifest, version: "1.0.0-beta.5" })).toBe(false)
    await writeFile(join(root, "bin", "tuneweave"), "corrupted")
    expect(await service.verifyInstalled(manifest)).toBe(false)
    expect((await readdir(cache)).sort()).toEqual(["modes"])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test.each(["1.1.0", "1.2.0"])("reviewed %s runtime pin replaces the unpatched stable build and survives checksum checks", async version => {
  const dir = await mkdtemp(join(tmpdir(), "lotus-tune-reviewed-"))
  const cpu = { platform: "linux", arch: "x64", known: true, system: "glibc:2.39", features: ["sse2", "avx", "avx2"] }
  const sourcePin = nativeSourcePin("tuneweave", version, cpu)
  const root = join(dir, "instance"), cache = join(dir, "cache"), candidate = join(dir, "artifact", "binary")
  const built = "synthetic-reviewed-runtime", future = "synthetic-next-stable"
  const digest = value => createHash("sha256").update(value).digest("hex")
  const receipt = { format: 2, component: "tuneweave", version, repository: sourcePin.repository,
    revision: sourcePin.revision, sourceSha256: sourcePin.sourceSha256, host: nativeHostFingerprint(cpu), sha256: digest(built) }
  const manifest = version => ({ version, api_version: "v1", compatibility_profiles: ["tuneweave-http-v1"], artifacts: [{
    platform: "linux", architecture: "x86_64", download_url: `https://github.com/MOPELotus/TuneWeave/releases/download/v${version}/fixture`,
    verification: { algorithm: "sha256", checksum_url: `https://github.com/MOPELotus/TuneWeave/releases/download/v${version}/fixture.sha256` },
  }] })
  let builds = 0
  const downloads = []
  const service = new TuneWeaveService({ root, nativeCacheRoot: cache, platform: "linux", arch: "x64", cpu: async () => cpu,
    fetch: async address => {
      downloads.push(address)
      expect(address).toContain("/v1.1.1/")
      return new Response(address.endsWith(".sha256") ? digest(future) + " fixture" : future)
    },
    buildNative: async options => {
      builds++
      expect(options.sourcePin).toEqual(sourcePin)
      await mkdir(join(dir, "artifact"), { recursive: true })
      await writeFile(candidate, built)
      await writeFile(join(dir, "artifact", "build.json"), JSON.stringify(receipt))
      return candidate
    },
  })
  try {
    await mkdir(join(root, "bin"), { recursive: true })
    await writeFile(service.executable, "previous-official-stable")
    expect(await service.verifyInstalled(manifest(version))).toBe(false)
    expect(downloads).toEqual([])
    const selected = await service.downloadRelease(manifest(version))
    await copyFile(selected.file, service.executable)
    const installedPath = join(cache, "modes", `tuneweave-${nativeCpuFingerprint(cpu)}-installed.json`)
    expect(JSON.parse(await readFile(installedPath, "utf8"))).toEqual(receipt)
    expect(await service.verifyInstalled(manifest(version))).toBe(true)
    expect(downloads).toEqual([])
    expect(builds).toBe(1)
    expect(await readdir(join(cache, "modes"))).toEqual([`tuneweave-${nativeCpuFingerprint(cpu)}-installed.json`])
    for (const tampered of [
      { ...receipt, revision: "0".repeat(40) }, { ...receipt, sourceSha256: "0".repeat(64) },
      { ...receipt, host: "another-host" }, { ...receipt, format: 1 },
    ]) {
      await writeFile(installedPath, JSON.stringify(tampered))
      expect(await service.verifyInstalled(manifest(version))).toBe(false)
    }
    await writeFile(installedPath, JSON.stringify(receipt))
    await writeFile(service.executable, "changed-after-install")
    expect(await service.verifyInstalled(manifest(version))).toBe(false)
    const next = await service.downloadRelease(manifest("1.1.1"))
    await copyFile(next.file, service.executable)
    expect(await service.verifyInstalled(manifest("1.1.1"))).toBe(true)
    expect(builds).toBe(1)
    expect(downloads.length).toBe(3)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test("reviewed runtime build requires a matching source receipt before installation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lotus-tune-receipt-"))
  const cpu = { platform: "linux", arch: "x64", known: true, system: "glibc:2.39", features: ["avx", "avx2"] }
  const candidate = join(dir, "candidate")
  await writeFile(candidate, "synthetic-unverified-build")
  const service = new TuneWeaveService({ root: join(dir, "instance"), nativeCacheRoot: join(dir, "cache"), cpu: async () => cpu,
    buildNative: async () => candidate, fetch: async () => { throw Error("must not fetch stable fallback") } })
  try {
    await expect(service.downloadRelease({ version: "1.1.0", api_version: "v1", compatibility_profiles: ["tuneweave-http-v1"], artifacts: [] })).rejects.toThrow()
    expect(await readdir(dir)).toEqual(["candidate"])
  } finally { await rm(dir, { recursive: true, force: true }) }
})
