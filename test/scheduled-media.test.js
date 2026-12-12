import { expect, test } from "bun:test"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createHash } from "node:crypto"
import { TuneWeaveService } from "../services/tuneweave/service.ts"
import { ToolInstallerService } from "../services/tools/installer.ts"

test("scheduled TuneWeave compares with published manifest only for a live managed service", async () => {
  const root = await mkdtemp(join(tmpdir(), "scheduled-tune-"))
  try {
    const service = new TuneWeaveService({ root })
    const manifest = { version: "1.0.1" }
    let checks = 0
    service.releaseManifest = async () => { checks++; return manifest }
    service.status = async () => ({ reachable: true, version: "1.0.0-beta.4" })
    expect(await service.updateIfRequired()).toMatchObject({ reason: "unmanaged" })
    await writeFile(join(root, "process.json"), "{}")
    service.managedProcess = async () => ({ alive: false })
    expect(await service.updateIfRequired()).toMatchObject({ reason: "unmanaged" })
    expect(checks).toBe(0)
    service.managedProcess = async () => ({ alive: true })
    service.updateInstalled = async input => input
    expect(await service.updateIfRequired()).toMatchObject({ manifest, status: { version: "1.0.0-beta.4" } })
    expect(checks).toBe(1)
    const remote = new TuneWeaveService({ root, config: { api_url: "https://external.invalid/" } })
    remote.status = () => { throw Error("no access") }
    expect(await remote.updateIfRequired()).toMatchObject({ reason: "external" })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test("scheduled tools preserve unmanaged and locally replaced files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scheduled-tools-"))
  try {
    const bin_dir = join(dir, "bin")
    await mkdir(bin_dir)
    const installer = new ToolInstallerService({ platform: "linux", config: { dir, bin_dir } })
    let checks = 0
    installer.ensureTool = async () => { checks++; return { status: "installed" } }
    const signal = new AbortController().signal
    expect(await installer.updateManaged(signal)).toBe("unmanaged")
    const files = {}
    for (const name of ["ffmpeg", "ffprobe"]) {
      await writeFile(join(bin_dir, name), name)
      files[name] = createHash("sha256").update(name).digest("hex")
    }
    await writeFile(join(dir, "ffmpeg-install.json"), JSON.stringify({ repo: "BtbN/FFmpeg-Builds", files, assetId: 1 }))
    expect(await installer.updateManaged(signal)).toBe("installed")
    await writeFile(join(bin_dir, "ffprobe"), "custom")
    expect(await installer.updateManaged(signal)).toBe("modified")
    expect(checks).toBe(1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
