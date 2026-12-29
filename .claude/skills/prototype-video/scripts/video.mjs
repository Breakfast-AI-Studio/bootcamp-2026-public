#!/usr/bin/env node
// プロトタイプの説明動画を作る道具。使い方は ../SKILL.md。
//   node video.mjs setup          道具を入れる（最初の1回だけ）
//   node video.mjs key            API キーを確かめる。無ければ .env を作ってテキストエディターで開く
//   node video.mjs new   <名前>   台本のひな形を作る
//   node video.mjs shoot <名前>   台本のとおりに画面を操作して、スクリーンショットを撮る
//   node video.mjs voice <名前>   ナレーションを作る（--draft: キーなしで、無音の仮の音声を置く）
//   node video.mjs render <名前>  動画を書き出し、確かめる用の画像も作る
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { composition, plan } from "./compose.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const git = (...args) => spawnSync("git", args, { encoding: "utf8" });
const top = git("rev-parse", "--show-toplevel");
const ROOT = top.status === 0 ? resolve(top.stdout.trim()) : process.cwd();
const WORK = join(ROOT, "video-work");
const TOOLS = join(WORK, ".tools");
const ENV = join(ROOT, ".env");
const KEY = "GEMINI_API_KEY";
const PLACEHOLDER = "ここに貼り付けてください";
const API = process.env.GEMINI_API_BASE ?? "https://generativelanguage.googleapis.com/v1beta";
const MODEL = "gemini-3.8-flash-tts";

const fail = (message) => {
  console.error(`\n✕ ${message}`);
  process.exit(1);
};
const run = (cmd, args, opt = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opt });
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const saveJson = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

// ---- 道具 ------------------------------------------------------------------------------

/** HyperFrames が使うものを、すべて作業フォルダの中に収める。 */
const toolEnv = () => {
  const require = createRequire(join(TOOLS, "package.json"));
  return {
    ...process.env,
    HYPERFRAMES_FFMPEG_PATH: require("ffmpeg-static"),
    HYPERFRAMES_FFPROBE_PATH: require("@ffprobe-installer/ffprobe").path,
    HYPERFRAMES_CONFIG_DIR: join(TOOLS, ".hf/config"),
    HYPERFRAMES_CACHE_DIR: join(TOOLS, ".hf/cache"),
    PLAYWRIGHT_BROWSERS_PATH: join(TOOLS, ".browsers"),
    HYPERFRAMES_NO_TELEMETRY: "1",
    DO_NOT_TRACK: "1",
    HYPERFRAMES_NO_UPDATE_CHECK: "1",
    HYPERFRAMES_NO_AUTO_INSTALL: "1",
    HYPERFRAMES_SKIP_SKILLS: "1",
  };
};
const hyperframes = (args, opt = {}) => {
  const pkg = join(TOOLS, "node_modules/hyperframes");
  return run(process.execPath, [join(pkg, readJson(join(pkg, "package.json")).bin.hyperframes), ...args], { env: toolEnv(), ...opt });
};
const ready = () => existsSync(join(TOOLS, "ready"));
const needTools = () => ready() || fail("道具がまだ入っていません。先に setup を動かしてください。");

/** .env と作業フォルダが GitHub に上がらないようにする。 */
function protect() {
  if (top.status !== 0) return;
  if (git("-C", ROOT, "ls-files", ".env").stdout.trim()) fail(".env が Git に記録されています。このままだと API キーが公開されます。Takumu Hanatsuka さんに知らせてください。");
  for (const path of [".env", ".env.txt", "video-work/"])
    if (git("-C", ROOT, "check-ignore", "-q", path).status !== 0) appendFileSync(join(ROOT, ".gitignore"), `\n${path === "video-work/" ? path : ".env*"}\n`);
}

function setup() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 19)) fail(`Node.js 22.19 以上が必要です（今は ${process.versions.node}）。https://nodejs.org/ja から新しい版を入れてください。`);
  protect();
  mkdirSync(TOOLS, { recursive: true });
  rmSync(join(TOOLS, "ready"), { force: true });
  for (const f of ["package.json", "package-lock.json"]) copyFileSync(join(HERE, f), join(TOOLS, f));
  if (run("npm", ["ci", "--no-fund", "--no-audit"], { cwd: TOOLS, shell: process.platform === "win32" }).status !== 0) fail("道具を入れられませんでした。ネットワークを確かめて、もう一度 setup を動かしてください。");
  const ffmpeg = join(TOOLS, "node_modules/ffmpeg-static");
  // npm の設定によっては、入れたあとの処理が止められていて本体が無い
  if (!existsSync(createRequire(join(TOOLS, "package.json"))("ffmpeg-static"))) run(process.execPath, ["install.js"], { cwd: ffmpeg });
  // 撮影と書き出しで、それぞれの道具に合った版のブラウザーを使う（書き出し用は、撮影の道具からは動かない）
  const shooter = run(process.execPath, [join(TOOLS, "node_modules/playwright-core/cli.js"), "install", "--only-shell", "chromium"], { env: toolEnv() });
  if (shooter.status !== 0 || hyperframes(["browser", "ensure"]).status !== 0) fail("ブラウザーを入れられませんでした。もう一度 setup を動かしてください。");
  writeFileSync(join(TOOLS, "ready"), "");
  console.log("\n✓ 道具が入りました。");
}

// ---- API キー ----------------------------------------------------------------------------

const KEY_LINE = new RegExp(`^\\s*(?:export\\s+)?${KEY}\\s*[=＝](.*)$`);

/** .env のキーを読む。シェルに残っている古いキーより、参加者が貼ったものを優先する。 */
function readKey() {
  protect();
  const lines = existsSync(ENV) ? readFileSync(ENV, "utf8").split(/\r?\n/) : [];
  const clean = (v) => v.replaceAll(PLACEHOLDER, "").replace(/["'“”‘’「」\s]/g, "");
  const written = clean(lines.map((l) => l.match(KEY_LINE)?.[1]).findLast((v) => v !== undefined) ?? "");
  // 「=」の右ではなく、次の行や、中身を全部消したところに貼った場合
  const loose = lines.map((l) => l.trim()).find((l) => /^[\w.-]{20,}$/.test(l));
  return written || loose || process.env[KEY] || "";
}

function openEditor(file) {
  if (process.env.VIDEO_NO_OPEN) return;
  if (process.platform === "darwin") run("open", ["-e", file]);
  else if (process.platform === "win32") spawnSync("cmd", ["/c", "start", "", "notepad", file]);
  else run("xdg-open", [file]);
}

function askForKey(reason) {
  protect();
  const now = existsSync(ENV) ? readFileSync(ENV, "utf8") : "";
  if (!now.split(/\r?\n/).some((l) => KEY_LINE.test(l))) {
    const guide = [
      "# いちばん下の行の「=」の右側を消して、もらった API キーに置きかえてください。",
      "# 貼り付けたら、保存（Mac は command + S）して、この画面を閉じます。",
      "# このファイルは自分のパソコンの中だけに置かれ、GitHub には上がりません。",
      `${KEY}=${PLACEHOLDER}`,
      "",
    ].join("\n");
    writeFileSync(ENV, now ? `${now.replace(/\n*$/, "\n\n")}${guide}` : guide);
    if (process.platform !== "win32") chmodSync(ENV, 0o600);
  }
  openEditor(ENV);
  console.log(`
${reason}

1. キーを持っていなければ、Takumu Hanatsuka さんに、次の文を個別のメッセージで送ってください。

   ────────────────────────────────
   Takumu Hanatsuka さん
   ブートキャンプの動画にナレーションを付けるので、
   Google（Gemini）の API キーをください。
   ────────────────────────────────

2. 届いたら、開いたテキストエディターのいちばん下の「${PLACEHOLDER}」だけを消して、そこに貼り付けます。
3. 保存（Mac は command + S）します。

ファイルの場所: ${ENV}
※ API キーは、Claude との会話には貼り付けないでください。`);
  process.exit(2);
}

async function checkKey() {
  const value = readKey();
  if (!value) askForKey("Google（Gemini）の API キーが、まだ入っていません。");
  if (!/^[\x21-\x7e]+$/.test(value)) askForKey("API キーに、日本語などの余分な文字が混ざっています。");
  const res = await fetch(`${API}/models?pageSize=1`, { headers: { "x-goog-api-key": value } }).catch(() => fail("Google につながりませんでした。ネットワークを確かめてください。"));
  if ([400, 401, 403].includes(res.status)) askForKey("この API キーは使えませんでした。途中で切れていないか確かめて、貼り直してください。");
  if (!res.ok) fail(`Google から正しい返事がありませんでした（${res.status}）。少し待って、もう一度動かしてください。`);
  return value;
}

// ---- 台本 --------------------------------------------------------------------------------

function project(name) {
  if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name)) fail("動画の名前を、半角の英小文字・数字・ハイフンで付けてください（例: expense）。");
  const dir = join(WORK, name);
  return { name, dir, script: join(dir, "script.json") };
}

function load(name) {
  const p = project(name);
  if (!existsSync(p.script)) fail(`台本がありません: ${p.script}\n  先に new ${name} を動かしてください。`);
  let s;
  try {
    s = readJson(p.script);
  } catch (e) {
    fail(`台本の書き方が正しくありません: ${e.message}`);
  }
  if (!s.title || !s.intro?.speech || !s.outro?.speech || !Array.isArray(s.scenes) || !s.scenes.length) fail("台本に、title / intro.speech / scenes / outro.speech が必要です。");
  const ids = s.scenes.map((x) => x.id);
  for (const x of s.scenes) if (!/^[a-z][a-z0-9-]*$/.test(x.id ?? "") || !x.caption || !x.speech) fail(`場面「${x.id ?? "?"}」に、id（半角の英小文字で始める）・caption・speech が必要です。`);
  for (const x of s.scenes) if (x.caption.length > 60) fail(`場面「${x.id}」の字幕が長すぎます（${x.caption.length}字）。20字くらいまでにしてください。`);
  for (const x of s.scenes) if (x.image && typeof x.mark === "string") fail(`場面「${x.id}」は手で撮った画像なので、mark は [左, 上, 幅, 高さ]（px）で書いてください。`);
  if (new Set([...ids, "intro", "outro"]).size !== ids.length + 2) fail("場面の id が重なっています（intro と outro は使えません）。");
  return { ...p, s, lines: [["intro", s.intro.speech], ...s.scenes.map((x) => [x.id, x.speech]), ["outro", s.outro.speech]] };
}

function create(name) {
  const p = project(name);
  protect();
  if (existsSync(p.script)) fail(`もう台本があります: ${p.script}`);
  mkdirSync(join(p.dir, "images"), { recursive: true });
  copyFileSync(join(HERE, "script-example.json"), p.script);
  console.log(`✓ 台本のひな形を作りました: ${p.script}`);
}

const digest = (...v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
/** 撮り直しが要る変更（画面・操作・囲む所）だけで変わる値。 */
const shotHash = (s) => digest(s.source, s.screen, s.scenes.map((x) => [x.id, x.do, x.mark, x.image]));
const voiceOf = (s) => [s.voice ?? "Charon", s.style ?? "落ち着いて、はっきりと、初めて聞く人に説明するように"];

// ---- 撮影 --------------------------------------------------------------------------------

const SCREENS = {
  desktop: { viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 780 }, deviceScaleFactor: 3, hasTouch: true },
};

async function shoot(name) {
  needTools();
  const p = load(name);
  const scenes = p.s.scenes.filter((x) => !x.image);
  if (!scenes.length) return console.log("撮る場面はありません（すべて image で画像を指定しています）。");
  if (!p.s.source) fail("台本の source に、プロトタイプのファイルか URL を書いてください。");
  const screen = SCREENS[p.s.screen ?? "desktop"] ?? fail("screen は desktop か phone にしてください。");
  const toUrl = (v) => {
    if (/^https?:\/\//.test(v)) return v;
    const file = isAbsolute(v) ? v : join(ROOT, v);
    return existsSync(file) ? pathToFileURL(file).href : fail(`プロトタイプが見つかりません: ${file}`);
  };
  process.env.PLAYWRIGHT_BROWSERS_PATH = toolEnv().PLAYWRIGHT_BROWSERS_PATH;
  const { chromium } = createRequire(join(TOOLS, "package.json"))("playwright-core");
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ ...screen, locale: "ja-JP", timezoneId: "Asia/Tokyo" })).newPage();
  page.setDefaultTimeout(8000);
  page.on("dialog", (d) => d.accept());
  const marks = {};
  mkdirSync(join(p.dir, "images"), { recursive: true });
  rmSync(join(p.dir, "images", "_error.png"), { force: true });
  let at = "最初の画面";
  try {
    await page.goto(toUrl(p.s.source), { waitUntil: "load" });
    for (const x of p.s.scenes) {
      at = `場面「${x.id}」`;
      for (const step of x.do ?? []) {
        const [[act, v]] = Object.entries(step);
        const loc = (sel) => page.locator(sel).first();
        if (act === "click") await loc(v).click();
        else if (act === "fill") await loc(v[0]).fill(v[1]);
        else if (act === "select") await loc(v[0]).selectOption(v[1]);
        else if (act === "upload") await loc(v[0]).setInputFiles(isAbsolute(v[1]) ? v[1] : join(ROOT, v[1]));
        else if (act === "press") await page.keyboard.press(v);
        else if (act === "scroll") await loc(v).evaluate((el) => el.scrollIntoView({ block: "center" }));
        else if (act === "goto") await page.goto(toUrl(v), { waitUntil: "load" });
        else if (act === "wait") await page.waitForTimeout(v);
        else throw new Error(`do に書けない操作です: ${act}`);
      }
      if (x.image) continue;
      await page.waitForTimeout(600);
      if (typeof x.mark === "string") {
        const el = page.locator(x.mark).first();
        await el.scrollIntoViewIfNeeded();
        const b = await el.boundingBox();
        const { width: w, height: h } = screen.viewport;
        marks[x.id] = [b.x / w, b.y / h, b.width / w, b.height / h];
      }
      await page.screenshot({ path: join(p.dir, "images", `${x.id}.png`) });
      console.log(`✓ ${x.id}.png`);
    }
  } catch (e) {
    await page.screenshot({ path: join(p.dir, "images", "_error.png") }).catch(() => {});
    await browser.close();
    fail(`${at}で止まりました。操作する所か、囲む所が見つからなかった可能性があります。\n  くわしい内容: ${e.message.split("\n").slice(0, 3).join(" ")}\n  止まったときの画面: ${join(p.dir, "images/_error.png")}`);
  }
  await browser.close();
  saveJson(join(p.dir, "marks.json"), { hash: shotHash(p.s), marks });
  console.log(`\n画像の場所: ${join(p.dir, "images")}`);
}

// ---- ナレーション ------------------------------------------------------------------------

function wavSeconds(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF") fail("Google から届いた音声の形が、想定と違います（WAV ではありません）。");
  let rate = 0;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === "fmt ") rate = buf.readUInt32LE(at + 16);
    if (id === "data" && rate) return Math.min(size, buf.length - at - 8) / rate;
    at += 8 + size + (size % 2);
  }
  return fail("音声の長さを読めませんでした。もう一度 voice を動かしてください。");
}

function silence(seconds) {
  const size = Math.round(seconds * 24000) * 2;
  const b = Buffer.alloc(44 + size);
  b.write("RIFF", 0); b.writeUInt32LE(36 + size, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(size, 40);
  return b;
}

async function speak(key, text, voice, style) {
  const body = JSON.stringify({
    model: MODEL,
    input: [{ type: "user_input", content: [{ type: "text", text, annotations: [{ type: "speech_metadata", style }] }] }],
    response_format: { type: "audio" },
    generation_config: { speech_config: [{ voice }] },
  });
  for (let n = 1; ; n++) {
    const res = await fetch(`${API}/interactions`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, body }).catch(() => null);
    if (res?.ok) {
      const parts = ((await res.json()).steps ?? []).filter((x) => x.type === "model_output").flatMap((x) => x.content ?? []);
      const data = parts.filter((x) => x.type === "audio").at(-1)?.data;
      if (data) return Buffer.from(data, "base64");
    } else if (res && res.status < 500 && res.status !== 429) {
      fail(`ナレーションを作れませんでした（${res.status}）: ${(await res.text()).slice(0, 300)}`);
    }
    if (n === 4) fail(res?.status === 429 ? "Google の利用回数の上限に当たりました。数分待って、もう一度 voice を動かしてください（できた分は残っています）。" : "ナレーションを作れませんでした。少し待って、もう一度 voice を動かしてください。");
    console.log("  もう一度試します…");
    await new Promise((r) => setTimeout(r, n * 5000));
  }
}

async function voice(name, draft) {
  const p = load(name);
  const key = draft ? "" : await checkKey();
  const dir = join(p.dir, "voice");
  mkdirSync(dir, { recursive: true });
  const file = join(p.dir, "voice.json");
  const old = existsSync(file) ? readJson(file) : {};
  const [who, style] = voiceOf(p.s);
  const made = {};
  for (const [id, text] of p.lines) {
    const wav = join(dir, `${id}.wav`);
    const hash = digest(MODEL, who, style, text);
    // 文も声も変わっていない行は作り直さない
    if (old[id]?.hash === hash && existsSync(wav) && (draft || !old[id].draft)) {
      made[id] = old[id];
      continue;
    }
    const audio = draft ? silence(Math.max(1.5, text.length / 6.5)) : await speak(key, text, who, style);
    writeFileSync(wav, audio);
    made[id] = { hash, seconds: Number(wavSeconds(audio).toFixed(3)), ...(draft ? { draft: true } : {}) };
    saveJson(file, { ...old, ...made });
    console.log(`✓ ${id}: ${made[id].seconds.toFixed(1)}秒${draft ? "（無音の仮の音声）" : ""}`);
  }
  saveJson(file, made);
  console.log(`\nナレーションの合計: ${Object.values(made).reduce((a, x) => a + x.seconds, 0).toFixed(1)}秒`);
}

// ---- 書き出し ----------------------------------------------------------------------------

const pngSize = (file) => {
  const b = readFileSync(file);
  if (b.toString("latin1", 1, 4) !== "PNG") fail(`PNG の画像にしてください: ${file}`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

function render(name) {
  needTools();
  const p = load(name);
  const voices = existsSync(join(p.dir, "voice.json")) ? readJson(join(p.dir, "voice.json")) : {};
  const shot = existsSync(join(p.dir, "marks.json")) ? readJson(join(p.dir, "marks.json")) : { marks: {} };
  if (p.s.scenes.some((x) => !x.image) && shot.hash !== shotHash(p.s)) fail("台本の画面・操作・囲む所が、撮った画像と合っていません。先に shoot を動かしてください。");
  const { marks } = shot;
  const missing = p.lines.filter(([id, text]) => voices[id]?.hash !== digest(MODEL, ...voiceOf(p.s), text)).map(([id]) => id);
  if (missing.length) fail(`ナレーションが無いか、台本の文と合っていない場面があります: ${missing.join(", ")}。先に voice を動かしてください（キーがまだなら --draft を付けます）。`);
  const out = join(p.dir, "page");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyFileSync(join(TOOLS, "node_modules/gsap/dist/gsap.min.js"), join(out, "gsap.min.js"));
  for (const [id] of p.lines) copyFileSync(join(p.dir, "voice", `${id}.wav`), join(out, `${id}.wav`));
  const scenes = p.s.scenes.map((x) => {
    const src = join(p.dir, "images", x.image ?? `${x.id}.png`);
    if (!existsSync(src)) fail(`場面「${x.id}」の画像がありません: ${src}`);
    const size = pngSize(src);
    copyFileSync(src, join(out, `${x.id}.png`));
    // 手で撮った画像の mark は、画像の左上から数えた [横, 縦, 幅, 高さ]（px）
    const mark = Array.isArray(x.mark) ? [x.mark[0] / size.w, x.mark[1] / size.h, x.mark[2] / size.w, x.mark[3] / size.h] : marks[x.id];
    if (typeof x.mark === "string" && !mark) fail(`場面「${x.id}」の囲む場所が分かりません。もう一度 shoot を動かしてください。`);
    return { ...x, ...size, mark: x.mark ? mark : undefined };
  });
  const times = plan(p.lines.map(([id]) => ({ id, seconds: voices[id].seconds })));
  writeFileSync(join(out, "index.html"), composition({ ...p.s, scenes }, times));

  const draft = Object.values(voices).some((v) => v.draft);
  const mp4 = join(p.dir, `${name}${draft ? "-draft" : ""}.mp4`);
  if (hyperframes(["render", "--output", mp4, "--quiet", "--strict"], { cwd: out }).status !== 0 || !existsSync(mp4)) fail("動画を書き出せませんでした。上のメッセージを確かめてください。");

  // 場面ごとに1枚、拡大と囲みが終わった時点の画像を切り出す
  const { HYPERFRAMES_FFMPEG_PATH: ffmpeg } = toolEnv();
  const check = join(p.dir, "check");
  rmSync(check, { recursive: true, force: true });
  mkdirSync(check);
  times.forEach((t, i) => {
    const sec = t.start + t.duration * 0.75;
    spawnSync(ffmpeg, ["-v", "error", "-ss", String(sec), "-i", mp4, "-frames:v", "1", "-vf", "scale=1280:-1", join(check, `${String(i).padStart(2, "0")}-${t.id}.png`)]);
  });
  const info = spawnSync(ffmpeg, ["-hide_banner", "-i", mp4, "-af", "volumedetect", "-vn", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const peak = Number(info.match(/max_volume: (-?[\d.]+) dB/)?.[1] ?? -91);
  const shots = readdirSync(check).length;
  console.log(`\n✓ 動画: ${mp4}\n  長さ: ${times.at(-1).end.toFixed(1)}秒 / 確かめる用の画像: ${check}（${shots}枚）`);
  if (shots !== times.length) fail("確かめる用の画像が足りません。動画が途中で切れているかもしれません。");
  if (draft) console.log("  ※ ナレーションは、まだ無音の仮の音声です。キーが届いたら voice → render をもう一度動かしてください。");
  else if (peak < -40) fail("動画に音が入っていません。voice をもう一度動かしてください。");
}

// ---- 入口 --------------------------------------------------------------------------------

const [command, name, ...flags] = process.argv.slice(2);
if (command === "setup") setup();
else if (command === "key") {
  await checkKey();
  console.log("✓ API キーは使えます。");
} else if (command === "new") create(name);
else if (command === "shoot") await shoot(name);
else if (command === "voice") await voice(name, flags.includes("--draft"));
else if (command === "render") render(name);
else fail("使い方: node video.mjs setup | key | new <名前> | shoot <名前> | voice <名前> [--draft] | render <名前>");
