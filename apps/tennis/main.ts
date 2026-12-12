import { update, attribute, toggleClass } from "./dom.js";
import "./style.css";
import {
  isTennisGraphics,
  TENNIS_GRAPHICS,
  graphicsLabel,
  TENNIS_PRESENTATION_VERSION,
  type TennisGraphics,
} from "../../shared/tennis-presentation.js";
import { TennisScene } from "./scene.js";
import { TennisHub } from "./hub.js";
import { TennisAudio } from "./audio.js";
import { TennisFeedback } from "./feedback.js";
import { ObservationCapture } from "./observations.js";
import {
  readTennisContext,
  type Zone,
  type TennisObservation,
} from "../../shared/tennis-spatial.js";
import {
  SwingDetector,
  TennisGame,
  tennisAcceleration,
  tennisScore,
  tennisSettings,
  tennisResultCSV,
  tennisTiming,
  type TennisEvent,
  type TennisResult,
  type TennisOptions,
} from "../../shared/tennis-game.js";
import type { DeviceInfo } from "../../shared/types.js";

const root = document.querySelector<HTMLDivElement>("#tennis-app")!;
const gear =
  '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 3-1 3-3 1-2 3 2 2-1 3 3 2 3-1 2 3 3-2v-3l3-2-1-3-3-1-1-3Z"/><circle cx="11" cy="11" r="3"/></svg>';
root.innerHTML = `<div id="court"></div><header><a class="brand" href="/" id="back">THERABBY TENNIS</a><div class="scoreboard" aria-label="スコア"><span>YOU <b id="you">0</b></span><span>:</span><span><b id="com">0</b> COM</span></div><div class="header-tools"><div class="graphics-switch" role="group" aria-label="グラフィック">${TENNIS_GRAPHICS.map((mode) => `<button type="button" id="graphics-${mode}" aria-pressed="${mode === "modern"}">${graphicsLabel(mode)}</button>`).join("")}</div><button class="gear" id="settings-button" aria-label="設定">${gear}</button></div></header>
<main><section class="start-card" id="menu"><h1 id="mode-title">テニス</h1><div class="mode-picker" role="group" aria-label="遊び方"><button type="button" id="mode-rally" aria-pressed="true">テニス</button><button type="button" id="mode-prediction" aria-pressed="false">コース予想</button></div><p id="mode-description">移動は自動。ボールに合わせて振ろう。</p><label class="advice-setting"><input type="checkbox" id="start-advice"/>アドバイスモード</label><span class="advice-note">打つ合図や空振りのヒントを表示</span><button class="primary" id="start-live">実機で遊ぶ</button><button id="start-demo">デモで試す</button><small>デモはスペースキーでスイング</small><p class="connection-note" id="connection-note" role="status"></p></section>
<section id="prediction" hidden aria-label="落下位置の予想"><h2>どこに落ちる？</h2><div><button type="button" data-zone="left">← 左</button><button type="button" data-zone="center">↑ 中央</button><button type="button" data-zone="right">→ 右</button></div><small>リモコンの十字キーでも選べます</small></section><div id="shot-hud"></div><div class="point-feedback" id="feedback" aria-live="polite"></div><div class="match-controls" id="match-controls" hidden><button id="pause">一時停止</button><button id="finish">終了して保存</button></div>
<section class="result-card" id="result" hidden><h1 id="result-title">試合終了</h1><p id="result-score"></p><p id="result-stats"></p><p id="save-status" role="status"></p><div class="result-actions"><button class="primary" id="again">もう一度</button><button id="result-csv">結果CSVを保存</button><a class="button" id="motion-csv" download>動作CSV</a><a class="button" id="metadata" download>記録条件JSON</a><a class="button" id="report-link" href="/tennis/report/" target="_blank" rel="noopener">記録を詳しく見る</a><button id="retry-save" hidden>保存を再試行</button></div></section>
<div class="alert" id="notice" role="alert" hidden></div></main><footer><span class="source" id="source">未接続</span><div class="cue" id="cue" hidden></div><button id="demo-swing" class="primary" hidden>スイング（Space）</button></footer>
<dialog id="settings"><form method="dialog"><h2>テニスの設定</h2><label>難易度<select id="difficulty"><option value="easy">やさしい</option><option value="normal">ふつう</option><option value="hard">むずかしい</option></select></label><label class="advice-setting"><input type="checkbox" id="advice"/>アドバイスモード</label><span class="advice-note">打つ合図や空振りのヒントを表示</span><label class="sound-setting"><input id="sound" type="checkbox" checked/>打球音を鳴らす</label><details id="record-conditions"><summary>記録条件（セラピスト用）</summary><label>記録コード（任意）<input id="record-code" maxlength="40" autocomplete="off"/></label><label>使用手<select id="record-hand"><option value="unspecified">未設定</option><option value="left">左</option><option value="right">右</option></select></label><label>姿勢<select id="record-posture"><option value="unspecified">未設定</option><option value="seated">座位</option><option value="standing">立位</option></select></label><label>介助<select id="record-assistance"><option value="unspecified">未設定</option><option value="independent">介助なし</option><option value="supported">介助あり</option></select></label><p><a href="/tennis/report/" target="_blank" rel="noopener">セラピスト向けの記録を見る</a></p></details><p id="sound-note">音はプレイ開始後に鳴ります。</p><p>1ゲーム先取。0・15・30・40点、同点ではデュースです。</p><hr/><p id="hub-status"></p><button type="button" id="search">機器検索</button><select id="devices" aria-label="接続機器"></select><button type="button" id="connect">接続</button><button type="button" id="disconnect">切断</button><p>リモコンを振る前にストラップを装着し、周囲に十分な空間を確保してください。強く振りすぎる必要はありません。</p><p><a href="/" id="logger-link">Motion Loggerへ戻る</a></p><button class="primary" value="close">閉じる</button></form></dialog>`;
const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id)! as T;
const hub = new TennisHub(),
  detector = new SwingDetector(),
  audio = new TennisAudio(),
  shotFeedback = new TennisFeedback(el("shot-hud"));
const capture = new ObservationCapture();
let pendingTrials: TennisObservation[] = [];
let buttonNeutral = false,
  buttonSequence = -1;
let scene: TennisScene | null = null,
  game: TennisGame | null = null,
  result: TennisResult | null = null;
let busy = false,
  ending = false,
  saving = false,
  ownedId: string | null = null,
  source: "LIVE" | "SIMULATION" = "LIVE",
  deviceId = "",
  startedAt = "",
  warm = false;
let queue = Promise.resolve(),
  logError: string | null = null,
  feedback = "",
  feedbackUntil = 0,
  preferredPath = "",
  matchPath = "",
  lastRender = 0,
  lastUsable = -Infinity;
const settingsDialog = el<HTMLDialogElement>("settings"),
  difficulty = el<HTMLSelectElement>("difficulty"),
  sound = el<HTMLInputElement>("sound");
let playMode: "rally" | "prediction" = "rally";
let graphics: TennisGraphics = "modern";
let advice = false;
try {
  advice = localStorage.getItem("therabby.tennis.advice") === "on";
} catch {}
capture.advice = advice;
root.dataset.advice = advice ? "on" : "off";
for (const id of ["advice", "start-advice"]) {
  el<HTMLInputElement>(id).onchange = () => {
    if (busy || saving) {
      renderUI();
      return;
    }
    const enabled = el<HTMLInputElement>(id).checked;
    if (advice === enabled) return;
    advice = enabled;
    capture.advice = advice;
    root.dataset.advice = advice ? "on" : "off";
    shotFeedback.clear();
    feedback = "";
    feedbackUntil = 0;
    try {
      localStorage.setItem("therabby.tennis.advice", advice ? "on" : "off");
    } catch {}
    if (active()) {
      game!.excludeFlight("advice_changed");
      void log(
        `tennis_advice:${advice ? "on" : "off"}:ms=${Math.round(game!.activeMs)}:seq=${hub.frame.sequence}`,
      );
      capture.sample(scene, game!, hub.frame, performance.now(), true);
    }
    renderUI();
  };
}
try {
  const saved = localStorage.getItem("therabby.tennis.graphics");
  if (isTennisGraphics(saved)) graphics = saved;
} catch {}
root.dataset.graphics = graphics;
for (const mode of TENNIS_GRAPHICS) {
  el(`graphics-${mode}`).onclick = () => {
    if (busy || saving || graphics === mode) return;
    graphics = mode;
    scene?.setGraphics(mode);
    root.dataset.graphics = mode;
    try {
      localStorage.setItem("therabby.tennis.graphics", mode);
    } catch {}
    if (active()) {
      game!.excludeFlight("graphics_changed");
      void log(
        `tennis_graphics:${mode}:ms=${Math.round(game!.activeMs)}:seq=${hub.frame.sequence}`,
      );
      capture.sample(scene, game!, hub.frame, performance.now(), true);
    }
    renderUI();
  };
}
try {
  const d = localStorage.getItem("therabby.tennis.difficulty");
  if (["easy", "normal", "hard"].includes(d ?? "")) difficulty.value = d!;
  sound.checked = localStorage.getItem("therabby.tennis.sound") !== "off";
  const context = JSON.parse(
    localStorage.getItem("therabby.tennis.context") ?? "null",
  );
  if (context) {
    const c = readTennisContext(context);
    el<HTMLInputElement>("record-code").value = c.code;
    el<HTMLSelectElement>("record-hand").value = c.hand;
    el<HTMLSelectElement>("record-posture").value = c.posture;
    el<HTMLSelectElement>("record-assistance").value = c.assistance;
  }
} catch {}
for (const mode of ["rally", "prediction"] as const) {
  el(`mode-${mode}`).onclick = () => {
    if (game || busy || saving) return;
    playMode = mode;
    renderUI();
  };
}
audio.setEnabled(sound.checked);
sound.disabled = !audio.available;
if (!audio.available)
  el("sound-note").textContent =
    "この環境では打球音を再生できません。表示だけで遊べます。";
sound.onchange = () => {
  audio.setEnabled(sound.checked);
  if (sound.checked) void audio.unlock();
  try {
    localStorage.setItem("therabby.tennis.sound", sound.checked ? "on" : "off");
  } catch {}
};
function notice(message: string) {
  el("notice").textContent = message;
  el("notice").hidden = !message;
}
const active = () => !!game && !ending && game.phase !== "finished";
const owns = () => !!ownedId && hub.state?.recording.id === ownedId;
const otherRecording = () =>
  !owns() && ["recording", "paused"].includes(hub.state?.recording.state ?? "");
const reconnectingMatch = () =>
  owns() &&
  game?.phase === "paused" &&
  source === "LIVE" &&
  hub.state?.mode === "LIVE";
const fresh = () =>
  hub.online &&
  hub.state?.connected &&
  performance.now() - hub.receivedAt < 500 &&
  tennisAcceleration(hub.frame) !== null;
const same = () =>
  hub.frame.dataSource === source && hub.frame.deviceId === deviceId;
function log(text: string) {
  queue = queue
    .then(async () => {
      if (
        !owns() ||
        !["recording", "paused"].includes(hub.state!.recording.state)
      )
        throw new Error("試合の記録が終了または変更されました");
      await hub.command("marker", {
        sessionId: ownedId,
        text: text.slice(0, 100),
      });
    })
    .catch((e) => {
      logError = String(e);
      game?.pause("記録を確認できません。終了して保存状態を確認してください。");
      notice(logError);
    });
  return queue;
}
function pause(reason: string) {
  if (!game || ending || game.phase === "paused" || game.phase === "finished")
    return;
  game.pause(reason, performance.now());
  capture.pause();
  audio.stop();
  shotFeedback.clear();
  detector.reset();
  void log(`tennis_pause:ms=${Math.round(game.activeMs)}`);
}
async function flushTrials() {
  while (pendingTrials.length) {
    if (
      !owns() ||
      !["recording", "paused"].includes(hub.state?.recording.state ?? "")
    )
      throw new Error("配球記録の保存先が変わりました");
    await hub.command("tennis.trial", {
      sessionId: ownedId,
      observation: pendingTrials[0],
    });
    pendingTrials.shift();
  }
}
function uploadTrial(t: TennisObservation) {
  pendingTrials.push(t);
  queue = queue.then(flushTrials).catch((e) => {
    logError = String(e);
    pause("配球記録を保存できません。終了して保存を再試行してください。");
    notice(logError);
  });
}
function answerPrediction(
  zone: Zone,
  sequence: number | null = null,
  method: "screen" | "keyboard" | "wii_dpad" = sequence === null
    ? "screen"
    : "wii_dpad",
) {
  if (
    !game ||
    !fresh() ||
    !same() ||
    settingsDialog.open ||
    !owns() ||
    hub.state?.recording.state !== "recording"
  )
    return;
  events(game.answerPrediction(zone, performance.now(), sequence, method));
}
for (const b of Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-zone]"),
))
  b.onclick = () => answerPrediction(b.dataset.zone as Zone);
function events(items: TennisEvent[]) {
  for (const e of items) {
    if (game) {
      const t = capture.event(e, game, hub.frame, scene, performance.now());
      if (t) uploadTrial(t);
    }
    void log(
      `tennis_${e.type}:seq=${e.sequence ?? hub.frame.sequence}:ms=${Math.round(e.activeMs)}:side=${e.side ?? ""}:timing=${Math.round(e.timingMs ?? 0)}${e.receiver ? `:receiver=${e.receiver}` : ""}`,
    );
    if (e.type === "contact" && e.position) {
      scene?.showImpact(e.position, e.activeMs);
      audio.hit(e.power, tennisTiming(e.timingMs, true).kind === "perfect");
      if (advice) shotFeedback.show(e, e.position, performance.now());
    }
    if (e.type === "opponent_hit" && e.position) {
      scene?.showImpact(e.position, e.activeMs);
      audio.hit(0.4, false, true);
    }
    if (e.type === "bounce") audio.bounce(e.power);
    if (advice && e.type === "air" && game)
      shotFeedback.show(e, game.ball, performance.now());
    if (advice && e.type === "point") {
      feedback = e.side === "YOU" ? "YOU のポイント！" : "COM のポイント";
      feedbackUntil = performance.now() + 1200;
    }
    if (e.type === "prediction_prompt") {
      buttonNeutral = false;
      audio.stop();
      shotFeedback.clear();
      renderUI();
    }
    if (e.type === "prediction_answer") {
      detector.reset();
      renderUI();
    }
    if (e.type === "flight_start" && game!.flightCount > 500) {
      pause("配球の記録上限に達しました。終了して保存してください。");
    }
    if (e.type === "complete") void finish("completed");
  }
}
hub.onFrame = (f) => {
  if (!active()) return;
  capture.receive(f);
  if (!same() || !hub.online || !f.connection.connected || f.quality.stale) {
    warm = false;
    pause("接続が変わりました。設定から確認してください。");
    return;
  }
  if (tennisAcceleration(f)) lastUsable = performance.now();
  if (!f.buttons.valid) buttonNeutral = false;
  if (
    game?.phase === "predicting" &&
    f.buttons.valid &&
    f.sequence > buttonSequence
  ) {
    buttonSequence = f.sequence;
    const keys = [
      f.buttons.values.Left,
      f.buttons.values.Up,
      f.buttons.values.Right,
    ];
    if (!keys.some(Boolean)) buttonNeutral = true;
    else if (buttonNeutral && keys.filter(Boolean).length === 1) {
      buttonNeutral = false;
      answerPrediction(
        (["left", "center", "right"] as Zone[])[keys.findIndex(Boolean)],
        f.sequence,
      );
    }
  }
  const swing = detector.receive(f, performance.now());
  if (warm && detector.ready) {
    warm = false;
    game!.resume(performance.now());
  }
  if (swing && hub.state?.recording.state === "recording" && same()) {
    const event = game!.swing(swing);
    if (event) events([event]);
  }
};
hub.onChange = () => {
  if (hub.state?.mode === "LIVE" && hub.state.device)
    preferredPath = hub.state.device.path;
};
async function waitFresh(mode: string) {
  const start = performance.now();
  while (performance.now() - start < 3000) {
    if (fresh() && hub.frame.dataSource === mode) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("新しい加速度データを受信できません");
}
async function start(mode: "LIVE" | "SIMULATION") {
  if (busy || active() || otherRecording() || !scene?.ready) return;
  void audio.unlock();
  shotFeedback.clear();
  busy = true;
  notice("");
  result = null;
  ending = false;
  logError = null;
  queue = Promise.resolve();
  pendingTrials = [];
  capture.reset();
  buttonSequence = -1;
  try {
    if (hub.state?.mode !== mode) await hub.command("mode", { mode });
    if (!hub.state?.connected) {
      if (mode === "LIVE") {
        settingsDialog.showModal();
        throw new Error(
          "設定の「機器検索 → 接続」でリモコンを接続してください",
        );
      }
      await hub.command("connect");
    }
    if (mode === "SIMULATION")
      await hub.command("scenario", { scenario: "still" });
    await waitFresh(mode);
    const a = tennisAcceleration(hub.frame)!;
    if (Math.abs(Math.hypot(a.x, a.y, a.z) - 1) > 0.3)
      throw new Error("リモコンを静かに持ってから開始してください");
    source = mode;
    deviceId = hub.frame.deviceId;
    matchPath = hub.state?.device?.path ?? "";
    const options = {
        difficulty: difficulty.value as TennisOptions["difficulty"],
        spatial: playMode === "prediction",
        recordRally: playMode === "rally",
        seed: crypto.getRandomValues(new Uint32Array(1))[0],
      },
      config = tennisSettings(options);
    const context = readTennisContext({
      code: el<HTMLInputElement>("record-code").value.trim(),
      hand: el<HTMLSelectElement>("record-hand").value,
      posture: el<HTMLSelectElement>("record-posture").value,
      assistance: el<HTMLSelectElement>("record-assistance").value,
    });
    const state = await hub.command("record.start", {
      note: "Therabby Tennis / swing-tennis v1",
      conditions: JSON.stringify({
        game: "swing-tennis",
        input: "acceleration_swing",
        graphics,
        advice,
        presentationVersion: TENNIS_PRESENTATION_VERSION,
        ...config,
        context,
      }),
    });
    if (state.recording.state !== "recording" || !state.recording.id)
      throw new Error("記録を開始できません");
    hub.state = state;
    ownedId = state.recording.id;
    startedAt = new Date().toISOString();
    detector.reset();
    warm = true;
    lastUsable = performance.now();
    game = new TennisGame(options, performance.now());
    game.pause("リモコンを静かに持ってください");
    await log(`tennis_start:seq=${hub.frame.sequence}`);
    await log(`tennis_graphics:${graphics}:ms=0:seq=${hub.frame.sequence}`);
    await log(
      `tennis_advice:${advice ? "on" : "off"}:ms=0:seq=${hub.frame.sequence}`,
    );
    feedback = "";
    try {
      localStorage.setItem("therabby.tennis.difficulty", difficulty.value);
      localStorage.setItem("therabby.tennis.context", JSON.stringify(context));
    } catch {}
  } catch (e) {
    notice(String(e));
  } finally {
    busy = false;
    renderUI();
  }
}
async function finish(reason: TennisResult["reason"]) {
  if (!game || ending || !ownedId) return;
  ending = true;
  audio.stop();
  shotFeedback.clear();
  events(game.finish());
  result = {
    game: "swing-tennis",
    version: 1,
    sessionId: ownedId,
    dataSource: source,
    deviceId,
    startedAt,
    endedAt: new Date().toISOString(),
    settings: game.settings,
    activeMs: Math.round(game.activeMs),
    you: game.you,
    com: game.com,
    winner: game.winner,
    hitCount: game.hitCount,
    swingCount: game.swingCount,
    bestRally: game.bestRally,
    shots: [...game.shots],
    droppedShots: game.droppedShots,
    reason,
    motionRecordingSaved: false,
    eventLogError: null,
    ...(game.settings.spatialProtocol
      ? { observationTrialCount: Math.min(500, game.flightCount) }
      : {}),
  };
  await log(
    `tennis_end:${reason}:you=${game.you}:com=${game.com}:hits=${game.hitCount}`,
  );
  await save();
}
async function save() {
  if (!result || saving) return;
  saving = true;
  renderUI();
  try {
    await queue;
    await flushTrials();
    if (!owns())
      throw new Error("別の記録に変わりました。結果CSVを保存してください");
    if (["recording", "paused"].includes(hub.state!.recording.state)) {
      const { shots: _shots, ...summary } = result;
      summary.eventLogError = logError;
      const state = await hub.command("record.stop", {
        sessionId: ownedId,
        gameResult: summary,
      });
      hub.state = state;
      if (state.recording.state !== "stopped" || state.recording.error)
        throw new Error(state.recording.error ?? "保存を確認できません");
    } else if (hub.state!.recording.state === "error")
      throw new Error(hub.state!.recording.error ?? "保存エラー");
    result.motionRecordingSaved = true;
    result.eventLogError = logError;
  } catch (e) {
    result.eventLogError = String(e);
    notice(String(e));
  } finally {
    saving = false;
    renderUI();
  }
}
async function resume() {
  if (
    !game ||
    game.phase !== "paused" ||
    !fresh() ||
    !same() ||
    !scene?.ready ||
    !detector.ready ||
    logError
  )
    return;
  void audio.unlock();
  try {
    if (hub.state?.recording.state === "paused")
      hub.state = await hub.command("record.resume");
    if (!owns() || hub.state?.recording.state !== "recording")
      throw new Error("記録を確認してください");
    game.resume(performance.now());
    buttonNeutral = false;
    void log(`tennis_resume:ms=${Math.round(game.activeMs)}`);
  } catch (e) {
    notice(String(e));
  }
}
async function demoSwing() {
  if (
    !active() ||
    source !== "SIMULATION" ||
    game?.phase === "paused" ||
    game?.phase === "predicting" ||
    game?.concealPredictionCues ||
    settingsDialog.open
  )
    return;
  void audio.unlock();
  try {
    await hub.command("simulation.swing");
  } catch (e) {
    notice(String(e));
  }
}
el("start-live").onclick = () => void start("LIVE");
el("start-demo").onclick = () => void start("SIMULATION");
el("pause").onclick = () =>
  game?.phase === "paused"
    ? void resume()
    : pause("一時停止中です。再開を押してください。");
el("finish").onclick = () => void finish("manual");
el("demo-swing").onclick = () => void demoSwing();
el("retry-save").onclick = () => void save();
el("again").onclick = () => {
  if (result && !result.motionRecordingSaved) {
    notice("先に記録の保存状態を確認してください");
    return;
  }
  game = null;
  result = null;
  ownedId = null;
  ending = false;
  notice("");
  renderUI();
};
el("settings-button").onclick = () => {
  pause("設定を閉じたら再開を押してください。");
  settingsDialog.showModal();
};
el("search").onclick = async () => {
  try {
    const devices = (await hub.command("discover")) as DeviceInfo[];
    const select = el<HTMLSelectElement>("devices");
    select.replaceChildren(
      ...devices.map((d) => new Option(`${d.name} · ${d.id}`, d.path)),
    );
    if (preferredPath && devices.some((d) => d.path === preferredPath))
      select.value = preferredPath;
  } catch (e) {
    notice(String(e));
  }
};
el("connect").onclick = async () => {
  try {
    if (otherRecording() || (active() && !reconnectingMatch()))
      throw new Error("記録を終了してから接続してください");
    if (hub.state?.mode !== "LIVE") await hub.command("mode", { mode: "LIVE" });
    const path = el<HTMLSelectElement>("devices").value || preferredPath;
    if (!path) throw new Error("先に機器検索してください");
    if (active() && path !== matchPath)
      throw new Error(
        "再開には同じリモコンを選んでください。別の機器は試合終了後に接続できます。",
      );
    await hub.command("connect", { path });
    notice("");
  } catch (e) {
    notice(String(e));
  }
};
el("disconnect").onclick = async () => {
  try {
    if (otherRecording() || (active() && source !== "LIVE"))
      throw new Error("記録を終了してから切断してください");
    pause("手動で切断しました。接続後に再開してください。");
    await hub.command("disconnect");
  } catch (e) {
    notice(String(e));
  }
};
for (const id of ["back", "logger-link"])
  el<HTMLAnchorElement>(id).onclick = async (e) => {
    if (active() || saving) {
      e.preventDefault();
      if (!saving) await finish("manual");
      if (result?.motionRecordingSaved) location.href = "/";
    }
  };
el("result-csv").onclick = () => {
  if (!result) return;
  const url = URL.createObjectURL(
    new Blob([tennisResultCSV(result)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${result.sessionId}-tennis.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
window.addEventListener("keydown", (e) => {
  if (game?.phase === "predicting" && !e.repeat && !settingsDialog.open) {
    const zone = (
      { ArrowLeft: "left", ArrowUp: "center", ArrowRight: "right" } as Record<
        string,
        Zone
      >
    )[e.code];
    if (zone) {
      e.preventDefault();
      answerPrediction(zone, null, "keyboard");
      return;
    }
  }
  if (
    e.code === "Space" &&
    !e.repeat &&
    source === "SIMULATION" &&
    active() &&
    !settingsDialog.open &&
    !["INPUT", "SELECT", "TEXTAREA"].includes(
      (e.target as HTMLElement)?.tagName,
    )
  ) {
    e.preventDefault();
    void demoSwing();
  }
});
window.addEventListener("blur", () => pause("画面を離れたため停止しました。"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause("画面を離れたため停止しました。");
});
try {
  scene = new TennisScene(
    el("court"),
    (message) => {
      notice(message);
      pause(message);
    },
    () => renderUI(),
  );
  scene.setGraphics(graphics);
} catch {
  notice(
    "3D表示を開始できません。WebGLを利用できるブラウザーで開いてください。",
  );
}
function renderUI() {
  for (const id of ["advice", "start-advice"]) {
    update(el<HTMLInputElement>(id), "checked", advice);
    update(el<HTMLInputElement>(id), "disabled", busy || saving);
  }
  for (const mode of TENNIS_GRAPHICS) {
    attribute(
      el(`graphics-${mode}`),
      "aria-pressed",
      String(graphics === mode),
    );
    update(
      el<HTMLButtonElement>(`graphics-${mode}`),
      "disabled",
      busy || saving,
    );
  }
  for (const mode of ["rally", "prediction"] as const) {
    attribute(el(`mode-${mode}`), "aria-pressed", String(playMode === mode));
    update(
      el<HTMLButtonElement>(`mode-${mode}`),
      "disabled",
      !!game || busy || saving,
    );
  }
  update(
    el("mode-title"),
    "textContent",
    playMode === "rally" ? "テニス" : "コース予想",
  );
  update(
    el("mode-description"),
    "textContent",
    playMode === "rally"
      ? "移動は自動。ボールに合わせて振ろう。"
      : "ときどき落下位置を選んで、打ち返そう。",
  );
  const scores = game ? tennisScore(game.you, game.com) : ["0", "0"];
  update(el("you"), "textContent", scores[0]);
  update(el("com"), "textContent", scores[1]);
  update(el("menu"), "hidden", !!game);
  update(el("result"), "hidden", !result);
  update(el("match-controls"), "hidden", !active());
  update(
    el<HTMLButtonElement>("start-live"),
    "disabled",
    busy ||
      otherRecording() ||
      !scene?.ready ||
      !fresh() ||
      hub.state?.mode !== "LIVE",
  );
  update(
    el<HTMLButtonElement>("start-demo"),
    "disabled",
    busy || otherRecording() || !scene?.ready || !hub.online,
  );
  update(
    el("connection-note"),
    "textContent",
    otherRecording()
      ? "別のアプリで記録中です。先に終了してください。"
      : !hub.online
        ? "Hubに接続しています…"
        : !scene?.ready
          ? "コートを準備しています…"
          : hub.state?.mode === "LIVE" && fresh()
            ? ""
            : "実機は右上の設定から接続できます。",
  );
  update(
    el("source"),
    "textContent",
    `${game ? source : (hub.state?.mode ?? "LIVE")} · ${fresh() ? "受信中" : "未接続"}`,
  );
  const paused = game?.phase === "paused";
  update(
    el("prediction"),
    "hidden",
    game?.phase !== "predicting" || settingsDialog.open || !active(),
  );
  for (const b of Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-zone]"),
  ))
    update(b, "disabled", !fresh() || !same());
  update(el("pause"), "textContent", paused ? "再開" : "一時停止");
  update(
    el<HTMLButtonElement>("pause"),
    "disabled",
    !!paused &&
      (!fresh() || !same() || !detector.ready || !scene?.ready || !!logError),
  );
  const cueVisible =
    (advice && game?.phase !== "miss") ||
    !!(game && !ending && (warm || paused || game.phase === "predicting"));
  update(el("cue"), "hidden", !cueVisible);
  update(
    el("cue"),
    "textContent",
    !cueVisible
      ? ""
      : game && !ending
        ? warm
          ? "リモコンを静かに持ってください"
          : paused
            ? game.pauseReason
            : game.phase === "predicting"
              ? "左・中央・右を選ぼう"
              : game.concealPredictionCues
                ? "ボールの行き先を見よう"
                : game.canHit
                  ? "いま振る！"
                  : game.phase === "incoming"
                    ? "ボールを待とう"
                    : game.phase === "outgoing"
                      ? "相手のボールを待とう"
                      : "次のポイントへ"
        : "ボールに合わせてリモコンを振る",
  );
  toggleClass(el("cue"), "go", advice && !!game?.canHit);
  update(el("demo-swing"), "hidden", source !== "SIMULATION" || !active());
  update(
    el<HTMLButtonElement>("demo-swing"),
    "disabled",
    paused ||
      !detector.ready ||
      game?.phase === "predicting" ||
      !!game?.concealPredictionCues,
  );
  update(
    el("feedback"),
    "textContent",
    advice && performance.now() < feedbackUntil ? feedback : "",
  );
  update(
    el("hub-status"),
    "textContent",
    `Hub：${hub.online ? "接続中" : "未接続"} ／ ${hub.state?.device?.name ?? "リモコン未選択"}`,
  );
  update(difficulty, "disabled", active() || saving);
  for (const id of [
    "record-code",
    "record-hand",
    "record-posture",
    "record-assistance",
  ])
    update(el<HTMLInputElement>(id), "disabled", active() || saving);
  for (const id of ["connect", "search"])
    update(
      el<HTMLButtonElement>(id),
      "disabled",
      (active() && !reconnectingMatch()) || otherRecording() || busy,
    );
  update(
    el<HTMLButtonElement>("disconnect"),
    "disabled",
    otherRecording() ||
      busy ||
      !hub.state?.connected ||
      (active() && source !== "LIVE"),
  );
  update(root.dataset, "phase", game?.phase ?? "menu");
  update(root.dataset, "hits", String(game?.hitCount ?? 0));
  if (result) {
    attribute(
      el<HTMLAnchorElement>("report-link"),
      "href",
      `/tennis/report/?session=${result.sessionId}`,
    );
    update(el("report-link"), "hidden", !result.settings.spatialProtocol);
    update(
      el("result-title"),
      "textContent",
      result.reason === "completed"
        ? result.winner === "YOU"
          ? "YOU WIN!"
          : "COM WIN"
        : "試合終了",
    );
    update(
      el("result-score"),
      "textContent",
      `YOU ${result.you} — ${result.com} COM`,
    );
    update(
      el("result-stats"),
      "textContent",
      `打ち返し ${result.hitCount}回 ／ 最長ラリー ${result.bestRally}回`,
    );
    update(
      el("save-status"),
      "textContent",
      saving
        ? "保存中…"
        : result.motionRecordingSaved
          ? "動作CSVと条件JSONは保存済みです。"
          : "保存を確認できません。再試行してください。",
    );
    update(el("retry-save"), "hidden", result.motionRecordingSaved || saving);
    attribute(
      el<HTMLAnchorElement>("motion-csv"),
      "href",
      `/recordings/${result.sessionId}.csv`,
    );
    attribute(
      el<HTMLAnchorElement>("metadata"),
      "href",
      `/recordings/${result.sessionId}.json`,
    );
  }
}
function loop(now: number) {
  if (active()) {
    if (
      !hub.online ||
      !hub.state?.connected ||
      now - lastUsable > 500 ||
      !same()
    )
      pause("受信が途切れました。接続を確認して再開してください。");
    else if (
      !owns() ||
      ["stopped", "idle", "error"].includes(hub.state!.recording.state)
    )
      void finish("recording_ended");
    else if (hub.state!.recording.state === "paused")
      pause("動作記録が一時停止されています。");
    if (game) events(game.tick(now));
  }
  scene?.render(game, now);
  if (game && active()) capture.sample(scene, game, hub.frame, now);
  shotFeedback.render(
    scene,
    game,
    now,
    !!(advice && active() && fresh() && same() && !settingsDialog.open),
  );
  if (game?.phase === "paused") audio.stop();
  if (now - lastRender > 50) {
    lastRender = now;
    renderUI();
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.addEventListener("pagehide", () => {
  hub.close();
  scene?.dispose();
  audio.dispose();
});
window.addEventListener("resize", () => {
  if (active()) game?.excludeFlight("viewport_changed");
});
