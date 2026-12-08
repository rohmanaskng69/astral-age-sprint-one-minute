// main.ts — Astral Age Sprint: One Minute of Star Magic (REBUILD)
// ---------------------------------------------------------------------------
// Written fresh in this session by the rebuild builder. This is the program
// make.fun runs in its sandbox (Node 22, standard library only, no network,
// 60 s): it hands in the entry's sheet — keyframes.jpg, the 8-still sheet
// made from video.mp4 with the exact ffmpeg commands in the competition
// rules — by copying it to /output/entry.png and printing that path.
//
// The video itself was made before entry, on the builder's machine, by
// build-video.mjs in this same repository (deterministic procedural
// renderer + synthesized soundtrack, encoded with ffmpeg). video.mp4 and
// keyframes.jpg ship in the repo alongside this file.

import { copyFileSync, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SHEET_NAME = "keyframes.jpg";

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const sheetPath = join(here, SHEET_NAME);
  if (!existsSync(sheetPath)) {
    throw new Error(`sheet not found: ${sheetPath}`);
  }
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const outPath = join(outDir, "entry.png");
  copyFileSync(sheetPath, outPath);
  // Gate check (rules): /output/entry.png must be at most 1 MiB.
  const bytes = statSync(outPath).size;
  if (bytes > 1048576) {
    throw new Error(`entry.png is ${bytes} bytes, over the 1 MiB gate`);
  }
  console.log(`entry.png: ${bytes} bytes`);
  console.log(outPath);
}

main();
