import { spawn } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  decodeAudioBase64,
  isMp4Audio,
  MAX_VOICE_DURATION_SECONDS,
  readMp4Duration,
  validateVoiceAudio,
} from "@blahajcoding/apollo-client";

const MAX_CONVERSION_INPUT_BYTES = 20 * 1024 * 1024;

function run(command: string, args: string[], timeoutMs = 30_000): Promise<string> {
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "apollo-voice-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export async function readVoiceInput(input: { audioBase64?: string; filePath?: string }): Promise<Buffer> {
  if ((input.audioBase64 !== undefined) === (input.filePath !== undefined)) {
    throw new Error("Provide exactly one of audioBase64 or filePath.");
  }
  if (input.audioBase64 !== undefined) return decodeAudioBase64(input.audioBase64, MAX_CONVERSION_INPUT_BYTES);
  const handle = await fs.open(input.filePath!, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("filePath must be a regular file.");
    if (stat.size > MAX_CONVERSION_INPUT_BYTES) throw new Error("Audio file exceeds the size limit of 20 MiB.");
    const data = await handle.readFile();
    if (data.length > MAX_CONVERSION_INPUT_BYTES) throw new Error("Audio file exceeds the size limit of 20 MiB.");
    return data;
  } finally {
    await handle.close();
  }
}

interface Probe {
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    profile?: string;
    sample_rate?: string;
    channels?: number;
  }>;
  format?: { duration?: string };
}

/** Pass through compatible M4A audio; convert other audio with ffmpeg when available. */
export async function prepareVoiceAudio(input: Buffer): Promise<{ audio: Buffer; converted: boolean }> {
  if (!input.length) throw new Error("Audio is empty.");
  const container = isMp4Audio(input);
  const ffmpeg = process.env.APOLLO_FFMPEG || "ffmpeg";
  const ffprobe = process.env.APOLLO_FFPROBE || "ffprobe";

  if (!(await available(ffmpeg))) {
    if (!container) throw new Error("Audio must be MP4 or M4A. Install ffmpeg on the MCP server to send other audio formats.");
    return { audio: validateVoiceAudio(input), converted: false };
  }

  return temp(async (dir) => {
    const source = path.join(dir, "input");
    const output = path.join(dir, "voice.m4a");
    await fs.writeFile(source, input);

    let duration = container ? readMp4Duration(input) : undefined;
    let compatible = false;
    if (await available(ffprobe)) {
      const raw = await run(ffprobe, [
        "-v", "error",
        "-protocol_whitelist", "file,pipe",
        "-show_entries", "stream=codec_type,codec_name,profile,sample_rate,channels:format=duration",
        "-of", "json",
        source,
      ]);
      const probe = JSON.parse(raw) as Probe;
      const streams = probe.streams ?? [];
      const first = streams.find((s) => s.codec_type === "audio");
      if (!first) throw new Error("The input does not contain an audio stream.");
      const probed = Number(probe.format?.duration);
      if (Number.isFinite(probed) && probed > 0) duration = probed;
      compatible =
        container &&
        streams.length === 1 &&
        first.codec_name === "aac" &&
        first.profile === "LC" &&
        first.sample_rate === "24000" &&
        first.channels === 1;
    }

    if (duration !== undefined && duration > MAX_VOICE_DURATION_SECONDS + 0.5) {
      throw new Error("Voice audio is " + duration.toFixed(1) + " seconds; the maximum is 60 seconds.");
    }
    if (compatible) return { audio: validateVoiceAudio(input), converted: false };

    await run(ffmpeg, [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-protocol_whitelist", "file,pipe",
      "-i", source,
      "-map", "0:a:0", "-vn",
      "-t", "62",
      "-c:a", "aac", "-profile:a", "aac_low",
      "-ac", "1", "-ar", "24000", "-b:a", "48k",
      "-brand", "M4A ", "-movflags", "+faststart",
      "-f", "ipod", output,
    ]);
    return { audio: validateVoiceAudio(await fs.readFile(output)), converted: true };
  });
}

const TRANSCRIBE_SCRIPT = [
  "import json, sys",
  "from faster_whisper import WhisperModel",
  "model = WhisperModel(sys.argv[1], device='cpu', compute_type='int8', cpu_threads=2, download_root=sys.argv[2], local_files_only=True)",
  "segments, info = model.transcribe(sys.argv[3], beam_size=1)",
  "print(json.dumps({'transcript': ' '.join(s.text.strip() for s in segments).strip(), 'language': info.language}))",
].join(String.fromCharCode(10));

export interface VoiceTranscription {
  transcript: string;
  language: string;
}

let transcriptionQueue: Promise<unknown> = Promise.resolve();

/** Transcribe locally with faster-whisper. The model must already be installed on this machine. */
export async function transcribeVoice(audio: Uint8Array): Promise<VoiceTranscription> {
  const base = process.env.APOLLO_WHISPER_DIR || path.join(os.homedir(), ".local", "share", "apollo-voice");
  const python = path.join(base, "venv", "bin", "python");
  try {
    await fs.access(python, constants.X_OK);
  } catch {
    throw new Error("Local transcription is not installed on this MCP server.");
  }
  const task = transcriptionQueue.then(() =>
    temp(async (dir) => {
      const file = path.join(dir, "voice.m4a");
      await fs.writeFile(file, audio);
      const output = await run(
        python,
        ["-I", "-c", TRANSCRIBE_SCRIPT, process.env.APOLLO_WHISPER_MODEL || "base", path.join(base, "models"), file],
        90_000,
      );
      return JSON.parse(output.trim().split(String.fromCharCode(10)).pop()!) as VoiceTranscription;
    }),
  );
  transcriptionQueue = task.catch(() => undefined);
  return task;
}
