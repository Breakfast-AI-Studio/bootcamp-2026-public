// 台本と画像と音声の長さから、HyperFrames が読む HTML を組み立てる。
const W = 1920;
const H = 1080;
const VIEW = { w: 1440, h: 810, top: 56 }; // 画面を見せる枠の最大の大きさ
const LEAD = 0.6; // 場面が出てから話し始めるまで
const TAIL = 0.7; // 話し終わってから次の場面まで
const MAX_ZOOM = 1.6;

const r = (n) => Math.round(n * 1000) / 1000;
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("\n", "<br>");

/** ナレーションの長さから、各場面の始まりと終わりを決める。 */
export function plan(lines) {
  let at = 0;
  return lines.map(({ id, seconds }) => {
    const duration = r(Math.max(LEAD + seconds + TAIL, 3));
    const t = { id, start: r(at), speak: r(at + LEAD), seconds, duration, end: r(at + duration) };
    at = t.end;
    return t;
  });
}

/** 囲む場所が見やすい大きさになる拡大率と、画面からはみ出さない位置。 */
function zoomTo([x, y, w, h], view) {
  const m = { x: x * view.w, y: y * view.h, w: w * view.w, h: h * view.h };
  // 縦長の画面は、拡大すると横が切れて何の画面か分からなくなるので、拡大しない
  const k = Math.max(1, Math.min(view.w < view.h ? 1 : MAX_ZOOM, (view.w * 0.7) / m.w, (view.h * 0.7) / m.h));
  const clamp = (v, size) => Math.min(0, Math.max(size - size * k, v));
  const tx = clamp(view.w / 2 - (m.x + m.w / 2) * k, view.w);
  const ty = clamp(view.h / 2 - (m.y + m.h / 2) * k, view.h);
  const pad = 10;
  const left = Math.max(4, m.x * k + tx - pad);
  const topY = Math.max(4, m.y * k + ty - pad);
  return { k: r(k), tx: r(tx), ty: r(ty), left: r(left), top: r(topY), w: r(Math.min(view.w - 4, (m.x + m.w) * k + tx + pad) - left), h: r(Math.min(view.h - 4, (m.y + m.h) * k + ty + pad) - topY) };
}

export function composition(s, times) {
  const accent = s.accent ?? "#e8590c";
  const tweens = [];
  const clip = (t) => `data-start="${t.start}" data-duration="${t.duration}"`;
  const appear = (sel, at, y = 0, d = 0.5) => tweens.push(`tl.fromTo("${sel}", { opacity: 0, y: ${y} }, { opacity: 1, y: 0, duration: ${d}, ease: "power2.out" }, ${r(at)});`);
  const title = (t, big, small) => {
    appear(`#${t.id}-in`, t.start, 24, 0.6);
    return `
      <section id="${t.id}" class="clip title" ${clip(t)} data-track-index="1"><div id="${t.id}-in"><p class="big">${esc(big)}</p>${small ? `<p class="small">${esc(small)}</p>` : ""}</div></section>`;
  };

  const scenes = s.scenes.map((x, i) => {
    const t = times[i + 1];
    const fit = Math.min(VIEW.w / x.w, VIEW.h / x.h);
    const view = { w: Math.round(x.w * fit), h: Math.round(x.h * fit) };
    let mark = "";
    appear(`#${t.id}-in`, t.start, 0, 0.35);
    appear(`#${t.id}-cap`, t.start + 0.2, 14, 0.4);
    if (x.mark) {
      const z = zoomTo(x.mark, view);
      tweens.push(`tl.fromTo("#${t.id}-img", { x: 0, y: 0, scale: 1 }, { x: ${z.tx}, y: ${z.ty}, scale: ${z.k}, duration: 0.9, ease: "power2.inOut" }, ${r(t.start + 0.7)});`);
      appear(`#${t.id}-mark`, t.start + 1.6, 0, 0.3);
      mark = `<div id="${t.id}-mark" class="mark" style="left:${z.left}px;top:${z.top}px;width:${z.w}px;height:${z.h}px"></div>`;
    }
    return `
      <section id="${t.id}" class="clip" ${clip(t)} data-track-index="1"><div id="${t.id}-in" class="full">
        <div class="view" style="left:${(W - view.w) / 2}px;top:${VIEW.top + (VIEW.h - view.h) / 2}px;width:${view.w}px;height:${view.h}px"><img id="${t.id}-img" src="${x.id}.png" alt="" style="width:${view.w}px;height:${view.h}px">${mark}</div>
        <div class="caption"><p id="${t.id}-cap">${esc(x.caption)}</p></div></div></section>`;
  });

  const voices = times.map((t) => `
      <audio id="${t.id}-voice" class="clip" data-start="${t.speak}" data-duration="${t.seconds}" data-track-index="2" data-volume="1" src="${t.id}.wav"></audio>`);
  const local = (weight, names) => `@font-face { font-family: "Video JP"; font-weight: ${weight}; src: ${names.map((n) => `local("${n}")`).join(", ")}; }`;

  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8">
    <title>${esc(s.title)}</title>
    <script src="gsap.min.js"></script>
    <style>
      ${local(500, ["Hiragino Sans W5", "HiraginoSans-W5", "Yu Gothic Medium", "YuGothic-Medium", "Noto Sans CJK JP Medium", "Noto Sans JP Medium"])}
      ${local(700, ["Hiragino Sans W7", "HiraginoSans-W7", "Yu Gothic Bold", "YuGothic-Bold", "Noto Sans CJK JP Bold", "Noto Sans JP Bold"])}
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body, #root { width: ${W}px; height: ${H}px; overflow: hidden; background: #eef4f2; }
      #root { position: relative; color: #0f172a; font-family: "Video JP", sans-serif; word-break: auto-phrase; }
      section, .full { position: absolute; inset: 0; }
      .title { display: flex; align-items: center; justify-content: center; text-align: center; }
      .title > div { width: 1500px; }
      .big { font-size: 84px; font-weight: 700; line-height: 1.4; }
      .small { margin-top: 28px; font-size: 40px; font-weight: 500; line-height: 1.6; color: #4b5563; }
      .view { position: absolute; overflow: hidden; border-radius: 16px; background: #fff; box-shadow: 0 0 0 3px #0f172a, 0 18px 40px rgba(15, 23, 42, 0.16); }
      .view img { position: absolute; left: 0; top: 0; display: block; transform-origin: 0 0; }
      .mark { position: absolute; border: 6px solid ${esc(accent)}; border-radius: 14px; box-shadow: 0 0 0 4px rgba(255, 255, 255, 0.9); }
      .caption { position: absolute; left: 160px; right: 160px; top: 890px; height: 160px; display: flex; align-items: center; justify-content: center; text-align: center; font-size: 46px; font-weight: 700; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${times.at(-1).end}" data-width="${W}" data-height="${H}">${title(times[0], s.title, s.subtitle)}${scenes.join("")}${title(times.at(-1), s.outro.text ?? s.title, s.outro.subtext)}${voices.join("")}
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      const tl = gsap.timeline({ paused: true });
      ${tweens.join("\n      ")}
      window.__timelines.main = tl;
    </script>
  </body>
</html>
`;
}
