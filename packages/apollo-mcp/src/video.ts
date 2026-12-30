import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  isFinalizedH264Mp4,
  isJpeg,
  MAX_CHAT_VIDEO_BYTES,
  MAX_CHAT_VIDEO_DURATION_SECONDS,
  MAX_STORY_VIDEO_BYTES,
  MAX_STORY_VIDEO_DURATION_SECONDS,
  readMp4Duration,
  validateVideoFile,
  validateVideoPreview,
} from "@blahajcoding/apollo-client";

const MAX_CONVERSION_INPUT_BYTES = 80 * 1024 * 1024;

function run(command: string, args: string[], timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(path.basename(command) + " timed out."));
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 1_000_000) stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 8_000) stderr += chunk.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(path.basename(command) + " failed: " + (stderr.trim().slice(-500) || "exit code " + code)));
    });
  });
}

async function available(command: string): Promise<boolean> {
  try {
    await run(command, ["-version"], 5_000);
    return true;
  } catch {
    return false;
  }
}

async function temp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "apollo-video-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function decodeBase64(value: string, label: string): Buffer {
  if (!value.length) throw new Error(label + " base64 must be a non-empty string.");
  if (value.length > Math.ceil(MAX_CONVERSION_INPUT_BYTES / 3) * 4 + 4) {
    throw new Error(label + " exceeds the input size limit of 80 MiB.");
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error(label + " must be valid base64.");
  }
  return Buffer.from(value, "base64");
}

export async function readVideoInput(input: {
  videoBase64?: string;
  filePath?: string;
}): Promise<Buffer> {
  if ((input.videoBase64 !== undefined) === (input.filePath !== undefined)) {
    throw new Error("Provide exactly one of videoBase64 or filePath.");
  }
  if (input.videoBase64 !== undefined) return decodeBase64(input.videoBase64, "Video");
  const handle = await fs.open(input.filePath!, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("filePath must be a regular file.");
    if (stat.size > MAX_CONVERSION_INPUT_BYTES) throw new Error("Video file exceeds the input size limit of 80 MiB.");
    const data = await handle.readFile();
    if (data.length > MAX_CONVERSION_INPUT_BYTES) throw new Error("Video file exceeds the input size limit of 80 MiB.");
    return data;
  } finally {
    await handle.close();
  }
}

export async function readPreviewInput(input: {
  previewBase64?: string;
  previewPath?: string;
}): Promise<Buffer | undefined> {
  if (input.previewBase64 !== undefined && input.previewPath !== undefined) {
    throw new Error("Provide only one of previewBase64 or previewPath.");
  }
  if (input.previewBase64 !== undefined) return decodeBase64(input.previewBase64, "Preview");
  if (input.previewPath !== undefined) {
    const data = await fs.readFile(input.previewPath);
    if (data.length > MAX_CONVERSION_INPUT_BYTES) throw new Error("Preview file is too large.");
    return data;
  }
  return undefined;
}

export interface PreparedVideo {
  video: Buffer;
  preview: Buffer;
  converted: boolean;
  duration?: number;
}

interface Probe {
  streams?: Array<{ codec_type?: string; codec_name?: string }>;
  format?: { duration?: string };
}

async function probeDuration(ffprobe: string, source: string): Promise<number | undefined> {
  if (!(await available(ffprobe))) return undefined;
  const raw = await run(ffprobe, [
    "-v", "error",
    "-protocol_whitelist", "file,pipe",
    "-show_entries", "format=duration",
    "-of", "json",
    source,
  ]);
  const probe = JSON.parse(raw) as Probe;
  const duration = Number(probe.format?.duration);
  return Number.isFinite(duration) && duration > 0 ? duration : undefined;
}

async function h264Encoder(ffmpeg: string): Promise<string> {
  const listing = await run(ffmpeg, ["-hide_banner", "-encoders"], 10_000);
  if (/\blibx264\b/.test(listing)) return "libx264";
  if (/\blibopenh264\b/.test(listing)) return "libopenh264";
  throw new Error("ffmpeg has no H.264 encoder (libx264 or libopenh264).");
}

async function makePreview(ffmpeg: string, source: string, output: string): Promise<Buffer> {
  await run(ffmpeg, [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
    "-protocol_whitelist", "file,pipe",
    "-i", source,
    "-frames:v", "1",
    "-vf", "scale='min(720,iw)':-2",
    "-q:v", "4",
    output,
  ]);
  const preview = await fs.readFile(output);
  return validateVideoPreview(preview);
}

async function transcode(ffmpeg: string, source: string, output: string, maxBytes: number, maxSeconds: number): Promise<void> {
  const attempts = [
    { scale: "1280:720", crf: "23", audio: "128k" },
    { scale: "960:540", crf: "26", audio: "96k" },
    { scale: "640:480", crf: "28", audio: "64k" },
    { scale: "480:360", crf: "32", audio: "48k" },
  ];
  let last: Buffer | undefined;
  const encoder = await h264Encoder(ffmpeg);
  for (const attempt of attempts) {
    await run(ffmpeg, [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-protocol_whitelist", "file,pipe",
      "-i", source,
      "-t", String(maxSeconds),
      "-map", "0:v:0", "-map", "0:a:0?",
      "-vf", "scale=" + attempt.scale + ":force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
      "-c:v", encoder,
      ...(encoder === "libx264" ? ["-profile:v", "high", "-preset", "veryfast", "-crf", attempt.crf] : ["-b:v", attempt.crf === "23" ? "1500k" : attempt.crf === "26" ? "900k" : attempt.crf === "28" ? "500k" : "300k"]),
      "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", attempt.audio, "-ac", "2",
      "-movflags", "+faststart",
      "-f", "mp4", output,
    ]);
    last = await fs.readFile(output);
    if (last.length <= maxBytes && isFinalizedH264Mp4(last)) return;
  }
  throw new Error(
    "Could not fit this video into " + maxBytes + " bytes" +
      (last ? " (smallest result was " + last.length + " bytes)" : "") +
      ". Try a shorter clip.",
  );
}

/** Prepare a finalized H.264/AAC MP4 and a JPEG preview within the chat or story limits. */
export async function prepareVideo(
  input: Buffer,
  kind: "chat" | "story",
  previewInput?: Buffer,
): Promise<PreparedVideo> {
  if (!input.length) throw new Error("Video is empty.");
  const maxBytes = kind === "chat" ? MAX_CHAT_VIDEO_BYTES : MAX_STORY_VIDEO_BYTES;
  const maxSeconds = kind === "chat" ? MAX_CHAT_VIDEO_DURATION_SECONDS : MAX_STORY_VIDEO_DURATION_SECONDS;
  const label = kind === "chat" ? "Chat video" : "Story video";
  const ffmpeg = process.env.APOLLO_FFMPEG || "ffmpeg";
  const ffprobe = process.env.APOLLO_FFPROBE || "ffprobe";
  const hasFfmpeg = await available(ffmpeg);

  if (previewInput && !isJpeg(previewInput) && !hasFfmpeg) {
    throw new Error("Preview must be a JPEG. Install ffmpeg on the MCP server to convert other image formats.");
  }

  if (!hasFfmpeg) {
    const video = validateVideoFile(input, { maxBytes, maxSeconds, label });
    if (!previewInput) throw new Error("A JPEG preview is required when ffmpeg is not installed.");
    return { video, preview: validateVideoPreview(previewInput), converted: false, duration: readMp4Duration(video) };
  }

  return temp(async (dir) => {
    const source = path.join(dir, "input");
    const output = path.join(dir, "video.mp4");
    const previewPath = path.join(dir, "preview.jpg");
    await fs.writeFile(source, input);

    let duration = readMp4Duration(input) ?? (await probeDuration(ffprobe, source));
    if (duration !== undefined && duration > maxSeconds + 0.5) {
      throw new Error(label + " is " + duration.toFixed(1) + " seconds; the maximum is " + maxSeconds + " seconds.");
    }

    let video = input;
    let converted = false;
    const compatible = isFinalizedH264Mp4(input) && input.length <= maxBytes;
    if (!compatible) {
      await transcode(ffmpeg, source, output, maxBytes, maxSeconds);
      video = await fs.readFile(output);
      converted = true;
    }
    video = validateVideoFile(video, { maxBytes, maxSeconds, label });

    let preview: Buffer;
    if (previewInput) {
      if (isJpeg(previewInput)) preview = validateVideoPreview(previewInput);
      else {
        const previewSource = path.join(dir, "preview-input");
        await fs.writeFile(previewSource, previewInput);
        await run(ffmpeg, [
          "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
          "-protocol_whitelist", "file,pipe",
          "-i", previewSource,
          "-frames:v", "1",
          "-q:v", "4",
          previewPath,
        ]);
        preview = validateVideoPreview(await fs.readFile(previewPath));
        converted = true;
      }
    } else {
      preview = await makePreview(ffmpeg, converted ? output : source, previewPath);
    }
    return { video, preview, converted, duration: readMp4Duration(video) ?? duration };
  });
}
