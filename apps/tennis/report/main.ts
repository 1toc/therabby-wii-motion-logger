import "./style.css";
import sheetCSS from "./style.css?inline";
import {
  recordedGraphics,
  graphicsLabel,
  recordedAdvice,
  adviceLabel,
  recordedPresentation,
} from "../../../shared/tennis-presentation.js";
import {
  ZONES,
  zoneLabel,
  exclusionLabel,
  spatialStats,
  median,
  observationCSV,
  screenCSV,
  type TennisAssessment,
  type TennisObservation,
} from "../../../shared/tennis-spatial.js";

const root = document.querySelector<HTMLDivElement>("#report-app")!;
const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const pct = (n: number, d: number) =>
  d ? `${Math.round((100 * n) / d)}%` : "—";
const num = (v: number | null, digits = 0) =>
  v === null ? "—" : v.toFixed(digits);
const labels: Record<string, string> = {
  screen: "画面ボタン",
  keyboard: "キーボード",
  wii_dpad: "リモコン十字キー",
  left: "左",
  right: "右",
  unspecified: "未設定",
  seated: "座位",
  standing: "立位",
  independent: "介助なし",
  supported: "介助あり",
  complete: "保存完了",
  incomplete: "中断記録",
  recording: "記録中／終了未確認",
  easy: "やさしい",
  normal: "ふつう",
  hard: "むずかしい",
  hit: "返球",
  missed: "見送り",
  interrupted: "途中終了",
  answered: "回答あり",
  timeout: "無回答",
  not_requested: "通常配球",
};
type Session = Pick<
  TennisAssessment,
  "sessionId" | "dataSource" | "startedAt" | "state" | "difficulty" | "context"
> & { trials: number; playMode?: "rally" | "prediction" };
let sessions: Session[] = [],
  current: TennisAssessment | null = null;
root.innerHTML = `<nav class="toolbar"><a href="/tennis/">← テニスへ</a><label>表示<select id="source-filter"><option value="LIVE">LIVEのみ</option><option value="all">すべて（模擬データを含む）</option></select></label><label class="session-select">記録<select id="sessions"></select></label><button id="reload">更新</button></nav><div id="status" role="status">記録を読み込んでいます…</div><div id="exports" class="toolbar" hidden><button id="print">印刷・PDF保存</button><button id="sheet-html">シートを保存（HTML）</button><button id="trial-csv">配球・回答CSV</button><button id="screen-csv">画面位置CSV</button><a id="raw-csv" download>元の動作CSV</a><a id="raw-json" download>元の条件JSON</a><a id="observation-json" download>配球記録JSON</a></div><main id="sheet" hidden></main>`;
const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id)! as T;
async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`読み込みに失敗しました（${r.status}）`);
  return r.json();
}
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function svg(content: string, label: string, width = 600, height = 160) {
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">${content}</svg>`;
}
function rallyStats(trials: TennisObservation[]) {
  return ZONES.map((zone) => {
    const rows = trials.filter(
      (t) =>
        t.flight.zone === zone &&
        !t.flight.exclusions.length &&
        ["hit", "missed"].includes(t.flight.result),
    );
    return {
      zone,
      total: rows.length,
      answered: rows.length,
      correct: rows.filter((t) => t.flight.result === "hit").length,
      noResponse: 0,
      medianMs: median(
        rows.flatMap((t) => (t.swings.length ? [t.swings[0].timingMs] : [])),
      ),
    };
  });
}
function court(trials: TennisObservation[], rally = false) {
  const stats = rally ? rallyStats(trials) : spatialStats(trials);
  return svg(
    stats
      .map(
        (s, i) =>
          `<g><rect x="${12 + i * 193}" y="12" width="188" height="158" rx="8" fill="${s.answered ? `hsl(171 43% ${95 - (40 * s.correct) / s.answered}%)` : "#f0f3f5"}" stroke="#b9d1cf"/><text x="${106 + i * 193}" y="41" class="zone">${zoneLabel(s.zone)}</text><text x="${106 + i * 193}" y="77" class="value">${pct(s.correct, s.answered)}</text><text x="${106 + i * 193}" y="104">${rally ? "返球" : "正答"} ${s.correct} / ${rally ? "配球" : "回答"} ${s.answered}</text><text x="${106 + i * 193}" y="128">${rally ? `見送り ${s.total - s.correct}` : `無回答 ${s.noResponse}`} / 対象 ${s.total}</text><text x="${106 + i * 193}" y="153">${rally ? "振りのずれ" : "回答中央値"} ${num(s.medianMs)}ms</text></g>`,
      )
      .join(""),
    rally
      ? "場所別の返球率と最初のスイングのずれの中央値"
      : "場所別の予測正答率と回答時間。無回答は正答率の分母から分けて表示",
    600,
    184,
  );
}
function matrix(trials: TennisObservation[]) {
  const s = spatialStats(trials);
  return `<table class="matrix"><caption>行＝実際の落下位置 ／ 列＝選んだ位置</caption><thead><tr><th>実際 ＼ 選択</th>${ZONES.map((z) => `<th>${zoneLabel(z)}</th>`).join("")}<th>無回答</th></tr></thead><tbody>${s.map((r) => `<tr><th>${zoneLabel(r.zone)}</th>${r.choices.map((n, i) => `<td class="${ZONES[i] === r.zone ? "diagonal" : ""}">${n}</td>`).join("")}<td>${r.noResponse}</td></tr>`).join("")}</tbody></table>`;
}
function rallyTable(trials: TennisObservation[]) {
  return `<table class="matrix"><caption>予想の質問は実施していません</caption><thead><tr><th>落下位置</th><th>配球</th><th>返球</th><th>振りのずれ中央値</th></tr></thead><tbody>${rallyStats(
    trials,
  )
    .map(
      (r) =>
        `<tr><th>${zoneLabel(r.zone)}</th><td>${r.total}</td><td>${r.correct}</td><td>${num(r.medianMs)}ms</td></tr>`,
    )
    .join("")}</tbody></table>`;
}
function plot(trials: TennisObservation[], kind: "timing" | "acceleration") {
  const rows = trials.filter((t) => t.swings.length),
    isTime = kind === "timing";
  if (!rows.length)
    return `<p class="empty-chart">スイングの記録がありません</p>`;
  const values = rows.map((t) =>
    isTime ? t.swings[0].timingMs : t.swings[0].impulseG,
  );
  const limit = isTime
      ? Math.max(500, ...values.map(Math.abs))
      : Math.max(1, ...values),
    min = isTime ? -limit : 0;
  const y = (v: number) => 125 - ((v - min) / (limit - min)) * 100,
    x = (n: number) => 50 + ((n - 1) / Math.max(1, trials.length - 1)) * 520;
  return svg(
    `<line x1="50" x2="570" y1="${y(0)}" y2="${y(0)}" stroke="#7b8c98"/>${[
      min,
      0,
      limit,
    ]
      .filter((v, i, a) => a.indexOf(v) === i)
      .map(
        (v) =>
          `<text x="42" y="${y(v) + 4}" class="axis">${num(v, isTime ? 0 : 1)}</text>`,
      )
      .join(
        "",
      )}${rows.map((t, i) => `<circle cx="${x(t.flight.index)}" cy="${y(values[i])}" r="5" fill="${t.flight.probe ? "#ce7d26" : "#007d78"}" stroke="${t.swings[0].hit ? "none" : "#102b4b"}" stroke-width="2"><title>${t.flight.index}球目 ${zoneLabel(t.flight.zone)} ${num(values[i], isTime ? 0 : 2)}${isTime ? "ms" : "g"}</title></circle>`).join("")}<text x="50" y="150">1球目</text><text x="550" y="150">${trials.length}球目</text>`,
    isTime
      ? "各球の最初のスイングのタイミング。負は早め、正は遅め"
      : "各球の最初のスイング検出時の加速度差分。筋力ではありません",
  );
}
const presentation = (a: TennisAssessment) =>
  a.trials.some((t) => t.flight.exclusions.includes("graphics_changed"))
    ? "mixed"
    : recordedGraphics(a.trials.flatMap((t) => t.samples));
const coaching = (a: TennisAssessment) =>
  a.trials.some((t) => t.flight.exclusions.includes("advice_changed"))
    ? "mixed"
    : recordedAdvice(a.trials.flatMap((t) => t.samples));
const revision = (a: TennisAssessment) =>
  recordedPresentation(a.trials.flatMap((t) => t.samples));
function comparable(a: TennisAssessment, b: TennisAssessment) {
  const methods = (data: TennisAssessment) => [
    ...new Set(
      data.trials
        .filter((t) => t.flight.answer !== null && !t.flight.exclusions.length)
        .map((t) => t.flight.answerMethod),
    ),
  ];
  const am = methods(a),
    bm = methods(b);
  const stable = (data: TennisAssessment) => {
    const first = data.trials[0]?.samples[0];
    return (
      !!first &&
      data.trials.every((t) =>
        t.samples.every(
          (s) => s.width === first.width && s.height === first.height,
        ),
      )
    );
  };
  const c = a.context,
    d = b.context,
    av = a.trials[0]?.samples[0],
    bv = b.trials[0]?.samples[0];
  return (
    a.state === "complete" &&
    b.state === "complete" &&
    a.protocol.mode === b.protocol.mode &&
    presentation(a) !== "mixed" &&
    presentation(a) !== "unknown" &&
    presentation(a) === presentation(b) &&
    coaching(a) !== "mixed" &&
    coaching(a) !== "unknown" &&
    coaching(a) === coaching(b) &&
    revision(a) !== "mixed" &&
    revision(a) !== "unknown" &&
    revision(a) === revision(b) &&
    (a.protocol.mode === "rally" ||
      (am.length === 1 && !!am[0] && bm.length === 1 && am[0] === bm[0])) &&
    !!c.code &&
    [c.hand, c.posture, c.assistance].every((v) => v !== "unspecified") &&
    !!av &&
    !!bv &&
    a.sessionId !== b.sessionId &&
    a.dataSource === b.dataSource &&
    a.deviceId === b.deviceId &&
    a.difficulty === b.difficulty &&
    a.protocol.version === b.protocol.version &&
    JSON.stringify(c) === JSON.stringify(d) &&
    av.width === bv.width &&
    av.height === bv.height &&
    stable(a) &&
    stable(b)
  );
}
async function previous(a: TennisAssessment) {
  if (!a.context.code) return null;
  const candidates = sessions
    .filter(
      (s) =>
        s.startedAt < a.startedAt &&
        s.context.code === a.context.code &&
        s.dataSource === a.dataSource,
    )
    .slice(0, 20);
  for (const s of candidates) {
    const b = await get<TennisAssessment>(
      `/recordings/${s.sessionId}-tennis.json`,
    );
    if (comparable(a, b)) return b;
  }
  return null;
}
function summary(a: TennisAssessment) {
  if (a.protocol.mode === "rally") {
    const s = rallyStats(a.trials);
    return {
      valid: s.reduce((n, r) => n + r.total, 0),
      answered: s.reduce((n, r) => n + r.total, 0),
      correct: s.reduce((n, r) => n + r.correct, 0),
      noResponse: 0,
      median: median(
        a.trials
          .filter(
            (t) =>
              !t.flight.exclusions.length &&
              ["hit", "missed"].includes(t.flight.result),
          )
          .flatMap((t) => (t.swings.length ? [t.swings[0].timingMs] : [])),
      ),
    };
  }
  const s = spatialStats(a.trials);
  return {
    valid: s.reduce((n, r) => n + r.total, 0),
    answered: s.reduce((n, r) => n + r.answered, 0),
    correct: s.reduce((n, r) => n + r.correct, 0),
    noResponse: s.reduce((n, r) => n + r.noResponse, 0),
    median: median(
      a.trials
        .filter(
          (t) =>
            t.flight.probe &&
            !t.flight.exclusions.length &&
            t.flight.responseMs !== null,
        )
        .map((t) => t.flight.responseMs!),
    ),
  };
}
function render(a: TennisAssessment, b: TennisAssessment | null) {
  const rally = a.protocol.mode === "rally";
  const s = summary(a),
    prev = b ? summary(b) : null,
    probes = a.trials.filter((t) => t.flight.probe),
    excluded = probes.filter(
      (t) =>
        t.flight.exclusions.length || t.flight.prediction === "interrupted",
    ).length;
  const context = `記録コード：${a.context.code || "未設定"}　使用手：${labels[a.context.hand]}　姿勢：${labels[a.context.posture]}　${labels[a.context.assistance]}`;
  const viewport = a.trials[0]?.samples[0];
  el("sheet").innerHTML =
    `<header class="sheet-title"><div><span class="wordmark">THERABBY TENNIS</span><h1>${rally ? "テニス・動作記録シート" : "コース予想 記録シート"}</h1></div><div class="source-badge ${a.dataSource === "SIMULATION" ? "simulation" : ""}">${a.dataSource}${a.dataSource === "SIMULATION" ? " ／ 模擬データ" : ""}</div></header>
  <p class="session-meta">${esc(new Date(a.startedAt).toLocaleString("ja-JP"))}　${esc(labels[a.state])}　難易度：${esc(labels[a.difficulty])} ／ 表示：${esc(graphicsLabel(presentation(a)))} ／ 助言：${esc(adviceLabel(coaching(a)))}<br/>${esc(context)}<br/><small>セッション：${esc(a.sessionId)} ／ 画面 ${viewport ? `${viewport.width}×${viewport.height}` : "未記録"} ／ 配球シード ${a.protocol.seed} ／ 演出版 ${esc(revision(a))}</small></p>
  <section class="stats"><div><span>保存済み配球</span><strong>${a.trials.length}<small>球</small></strong></div><div><span>${rally ? "完了配球（集計対象）" : "予測の集計対象"}</span><strong>${s.valid}<small>球</small></strong></div><div><span>${rally ? "返球／完了配球" : "正答／回答あり"}</span><strong>${s.correct}<small> / ${s.answered}</small></strong></div><div><span>${rally ? "配球中のスイング" : "無回答／対象"}</span><strong>${rally ? a.trials.reduce((n, t) => n + t.swings.length, 0) : s.noResponse}<small>${rally ? "回" : ` / ${s.valid}`}</small></strong></div></section>
  <p class="quality">${rally ? `予想質問なし。集計除外・途中終了 ${a.trials.length - s.valid}球。最初の振りのずれ中央値 ${num(s.median)}ms。` : `予測は全${probes.length}球、集計除外${excluded}球。回答時間の中央値 ${num(s.median)}ms。`}${rally ? "" : `回答入力：${esc([...new Set(a.trials.filter((t) => t.flight.answer !== null).map((t) => labels[t.flight.answerMethod ?? ""] ?? "未記録"))].join("／") || "未記録")}。`}無効センサーフレーム ${a.trials.reduce((n, t) => n + t.invalidFrames, 0)} / ${a.trials.reduce((n, t) => n + t.receivedFrames, 0)}、画面位置の省略 ${a.trials.reduce((n, t) => n + t.droppedSamples, 0)}件。${a.state !== "complete" ? "終了を確認できていない記録です。未保存・進行中の球は集計に含みません。" : ""}${a.trials.length >= 500 ? "保存上限500球に達しています。" : ""}</p>
  <section class="report-grid"><article><h2>${rally ? "落下位置ごとの返球" : "落下位置ごとの予測"}</h2>${court(a.trials, rally)}<p>${rally ? "返球率＝返球数÷集計対象の完了配球。" : "正答率＝正答数÷回答した数。無回答は別表示。"}試行0球は「—」。少数の試行では率が大きく変わるため、件数も確認してください。</p></article><article><h2>${rally ? "場所別の動作記録" : "どこを選んだか"}</h2>${rally ? rallyTable(a.trials) : matrix(a.trials)}</article><article><h2>スイングのタイミング <small>ms</small></h2>${plot(a.trials, "timing")}<p>各球の最初の振り。負＝早い、正＝遅い。● 通常配球${rally ? "" : '　<span class="probe-key">● 予測回答後</span>'} ／ 黒枠＝空振り</p></article><article><h2>スイング検出時の加速度差分 <small>g</small></h2>${plot(a.trials, "acceleration")}<p>大きさは握り方や動かす部位でも変わります。筋力・関節角度を表しません。</p></article></section>
  <section class="comparison"><h2>同じ条件の前回との比較</h2>${b && prev ? `<p>${esc(new Date(b.startedAt).toLocaleDateString("ja-JP"))}：${rally ? "返球" : "正答"} ${prev.correct}/${prev.answered} → 今回 ${s.correct}/${s.answered} ／ ${rally ? "振りのずれ中央値" : "回答時間の中央値"} ${num(prev.median)} → ${num(s.median)}ms</p>` : `<p>比較できる前回記録がありません。記録コード・使用手・姿勢・介助・難易度・機器・画面サイズ・回答入力・グラフィック・助言条件・演出版・データソースが一致し、途中の表示・助言切替がない記録だけを比較します。</p>`}</section>
  <section class="interpretation"><h2>読み取りの前提</h2><p>${rally ? "予想質問のない通常テニスの動作記録です。選手の移動や打球の合図を補助しているため、空間認知の評価には使えません。" : "画面内の落下位置の予測と、振るタイミングを分けた課題記録です。"}視線は計測していません。空間認知障害・半側空間無視の診断や、一般的な反応時間の評価には使えません。回答時間には表示・入力機器の遅延を含みます。標準化検査・観察と照合してください。</p><p>${rally ? "通常のラリーを中断せずに配球とスイングを記録しています。" : "3球ごとに予測。予測前は選手・自動移動・リング・打つ合図を隠し、飛球45%時点で球を隠して回答を求めます。回答後は通常の補助を再開します。"}休止・画面変更などの除外理由は下の明細とCSVに残ります。集計は画面側の記録（clientReported）です。</p></section>
  <section class="notes"><h2>セラピスト所見</h2><textarea id="therapist-note" aria-label="セラピスト所見" placeholder="課題理解、視覚条件、痛み・疲労、代償動作など。シート保存時に含まれます。"></textarea></section>
  <details class="trial-details"><summary>配球ごとの明細（${a.trials.length}球）</summary><div class="table-scroll"><table><thead><tr><th>球</th><th>落下</th><th>回答</th><th>回答ms</th><th>返球</th><th>除外理由</th></tr></thead><tbody>${a.trials.map((t) => `<tr><td>${t.flight.index}</td><td>${zoneLabel(t.flight.zone)}</td><td>${t.flight.answer ? zoneLabel(t.flight.answer) : (labels[t.flight.prediction] ?? "中断")}</td><td>${num(t.flight.responseMs)}</td><td>${labels[t.flight.result]}</td><td>${esc(t.flight.exclusions.map(exclusionLabel).join("、") || "—")}</td></tr>`).join("")}</tbody></table></div></details>`;
  el("sheet").hidden = el("exports").hidden = false;
  for (const [id, suffix] of [
    ["raw-csv", ".csv"],
    ["raw-json", ".json"],
    ["observation-json", "-tennis.json"],
  ])
    el<HTMLAnchorElement>(id).href = `/recordings/${a.sessionId}${suffix}`;
}
let generation = 0;
async function select(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) return;
  const token = ++generation;
  current = null;
  el("sheet").hidden = el("exports").hidden = true;
  el("status").textContent = "記録を読み込んでいます…";
  try {
    const a = await get<TennisAssessment>(`/recordings/${id}-tennis.json`),
      b = await previous(a);
    if (token !== generation) return;
    current = a;
    render(a, b);
    el("status").textContent = "";
    history.replaceState(null, "", `?session=${id}`);
  } catch (e) {
    el("status").textContent = String(e);
  }
}
function fill(preferred?: string) {
  const filter = el<HTMLSelectElement>("source-filter").value;
  const rows = sessions.filter(
    (s) => filter === "all" || s.dataSource === "LIVE",
  );
  const list = el<HTMLSelectElement>("sessions");
  list.replaceChildren(
    ...rows.map(
      (s) =>
        new Option(
          `${new Date(s.startedAt).toLocaleString("ja-JP")} · ${s.context.code || "コード未設定"} · ${s.playMode === "rally" ? "テニス" : "コース予想"} · ${s.dataSource} · ${s.trials}球`,
          s.sessionId,
        ),
    ),
  );
  if (rows.length) {
    list.value = rows.some((s) => s.sessionId === preferred)
      ? preferred!
      : rows[0].sessionId;
    void select(list.value);
  } else {
    generation++;
    current = null;
    el("sheet").hidden = el("exports").hidden = true;
    el("status").textContent =
      filter === "LIVE"
        ? "実機の配球記録はまだありません。模擬記録は「すべて」で確認できます。"
        : "配球記録はまだありません。テニスの設定でコース予想を有効にしてプレイしてください。";
  }
}
async function load() {
  try {
    sessions = await get<Session[]>("/api/tennis/sessions");
    const id = new URLSearchParams(location.search).get("session") ?? undefined;
    if (sessions.find((s) => s.sessionId === id)?.dataSource === "SIMULATION")
      el<HTMLSelectElement>("source-filter").value = "all";
    fill(id);
  } catch (e) {
    el("status").textContent = String(e);
  }
}
el("reload").onclick = () => void load();
el("source-filter").onchange = () => fill();
el("sessions").onchange = () =>
  void select(el<HTMLSelectElement>("sessions").value);
el("print").onclick = () => window.print();
el("trial-csv").onclick = () => {
  if (current)
    download(
      `${current.sessionId}-trials.csv`,
      observationCSV(current),
      "text/csv;charset=utf-8",
    );
};
el("screen-csv").onclick = () => {
  if (current)
    download(
      `${current.sessionId}-screen.csv`,
      screenCSV(current),
      "text/csv;charset=utf-8",
    );
};
el("sheet-html").onclick = () => {
  if (!current) return;
  const clone = el("sheet").cloneNode(true) as HTMLElement;
  const note = document.createElement("p");
  note.textContent = el<HTMLTextAreaElement>("therapist-note").value;
  clone.querySelector("textarea")?.replaceWith(note);
  download(
    `${current.sessionId}-sheet.html`,
    `<!doctype html><html lang="ja"><meta charset="utf-8"><title>Therabby Tennis 記録シート</title><style>${sheetCSS}</style><body>${clone.outerHTML}</body></html>`,
    "text/html;charset=utf-8",
  );
};
void load();
