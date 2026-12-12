import { createTranslator as createTextTranslator } from "../../../../packages/i18n/index.ts";
import messageCatalog from "../../i18n/zh-CN.json";
const $t = createTextTranslator("media", messageCatalog.messages);
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadGlobalConfig } from "../../core/config/global.ts";
import { ToolInstallerService, type ToolsConfig } from "./installer.ts";
import { TuneWeaveService } from "../tuneweave/service.ts";
import type { TaskProgressHandler } from "../progress.ts";

/** Only explicit initialization installs missing binaries. */
export async function prepareMediaEnvironment(root: URL, signal: AbortSignal, onTaskProgress?: TaskProgressHandler) {
  const config = await loadGlobalConfig(root);
  const tools = config.tools as ToolsConfig;
  const directory = fileURLToPath(root);
  const checked = await new ToolInstallerService({ config: { ...tools,
    dir: resolve(directory, tools.dir || "data/tools"), bin_dir: resolve(directory, tools.bin_dir || "data/tools/bin") },
  }).ensureAll({ signal, onTaskProgress });
  if (!checked.ok) throw new Error(checked.items.filter(item => !item.ok).map(item => item.reason).join("；"));
  signal.throwIfAborted();
  const tune = new TuneWeaveService({ root: resolve(directory, "data/tuneweave"), config: config.tuneweave });
  const result = await tune.initialize({ signal, platform: "netease", onTaskProgress });
  if (!result.ok) throw new Error(result.message || $t("services.tools.initialize.text_ee13a6993e"));
}

// Called only by the host update schedule. Keep failures independent of the Git update.
export async function updateManagedMedia(root: URL, signal: AbortSignal) {
  const config = await loadGlobalConfig(root)
  const directory = fileURLToPath(root)
  const tools = config.tools as ToolsConfig
  const tune = new TuneWeaveService({ root: resolve(directory, "data/tuneweave"), config: config.tuneweave })
  const installer = new ToolInstallerService({ config: { ...tools,
    dir: resolve(directory, tools.dir || "data/tools"), bin_dir: resolve(directory, tools.bin_dir || "data/tools/bin") } })
  const results: Record<string, string> = {}
  for (const [name, check] of [
    ["TuneWeave", async (active: AbortSignal) => {
      const result = await tune.updateIfRequired({ signal: active })
      return "reason" in result ? result.reason : "updated"
    }],
    ["FFmpeg", (active: AbortSignal) => installer.updateManaged(active)],
  ] as const) {
    signal.throwIfAborted()
    try {
      results[name] = await check(AbortSignal.any([signal, AbortSignal.timeout(600_000)]))
    } catch {
      signal.throwIfAborted()
      results[name] = "failed"
    }
  }
  return results
}
