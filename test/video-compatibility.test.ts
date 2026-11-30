import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareVideo } from "../services/media/video.ts";

const available = Boolean(Bun.which("ffmpeg") && Bun.which("ffprobe"));
async function command(name: string, args: string[]) {
  const child = Bun.spawn([name, ...args], { stdout: "pipe", stderr: "pipe" });
  const [output, error, status] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  if (status) throw Error(`${name}: ${error}`);
  return output;
}

test.skipIf(!available)("video preparation converts high-bit-depth streams to playable eight-bit AVC", async () => {
  const root = await mkdtemp(join(tmpdir(), "lotus-video-compatibility-"));
  try {
    for (const [encoder, pixels] of [["libx264", "yuv420p10le"], ["libx265", "yuv420p10le"], ["libx264", "yuv420p"]]) {
      const source = join(root, `${encoder}-${pixels}.mp4`);
      await command("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=size=64x64:rate=5", "-frames:v", "2",
        "-c:v", encoder!, "-pix_fmt", pixels!, "-threads", "1",
        ...(encoder === "libx265" ? ["-x265-params", "pools=1:frame-threads=1:log-level=error"] : []), source]);
      const prepared = await prepareVideo(source);
      const result = JSON.parse(await command("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,pix_fmt,codec_tag_string", "-of", "json", prepared.file]));
      expect(result.streams[0]).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", codec_tag_string: "avc1" });
      expect(prepared.file === source).toBe(encoder === "libx264" && pixels === "yuv420p");
      expect((await Bun.file(source).stat()).size).toBeGreaterThan(0);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);
