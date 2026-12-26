/* 画面の表示と操作 */
const DEFAULT_RADIUS = 200;      // 現地で記録できる範囲の標準（m）
const ACCURACY_MAX = 100;        // GPSの誤差として範囲に足してよい上限（m）
const NEAR_LIMIT = 30;           // 「近く」に出す件数
const POSITION_MAX_AGE = 5 * 60 * 1000; // 現在地を使い続けてよい時間
const GAME_START = "まだ現地での記録がありません。名所に着いたら、「一覧」の「行った」か「近く」の「チェックイン」を押してください。点と称号がたまり始めます。";

const PREFS = PREFECTURES.map((p) => ({
  code: p.code,
  name: p.name,
  shortName: p.name === "北海道" ? p.name : p.name.replace(/[都府県]$/, ""),
  pos: p.pos,
  places: p.places.map(([id, name, desc, lat, lng, radius = DEFAULT_RADIUS]) =>
    ({ id, name, desc, lat, lng, radius, prefCode: p.code, prefName: p.name })),
}));
const PLACES = PREFS.flatMap((p) => p.places);
const PLACE_BY_ID = new Map(PLACES.map((p) => [p.id, p]));

const $ = (id) => document.getElementById(id);
const view = $("view");
const sheet = $("sheet");
const viewer = $("viewer");
const toastBox = $("toast"); // 詳細画面の描き直しで外れることがあるので、ここで覚えておく
const state = { tab: "map", pref: "13", filter: "all", position: null, nearMessage: "", locating: false, checking: null };

/* ---------- 小さな道具 ---------- */

// 文字はすべて textContent で入れるので、メモの内容がHTMLとして動くことはない
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "onclick" || key === "onchange" || key === "oninput") el.addEventListener(key.slice(2), value);
    else if (key === "value") el.value = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function toDateString(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
const today = () => toDateString(new Date());
const showDate = (s) => s.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日");

function progress(pref) {
  const total = pref.places.length;
  const done = pref.places.filter((p) => Store.isVisited(p.id)).length;
  return { done, total, level: done === 0 ? 0 : done === total ? 4 : Math.ceil((done / total) * 3) };
}

function distance(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(a));
}
const showDistance = (m) =>
  m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`;

let toastTimer;
function toast(message, undo) {
  const box = toastBox;
  box.replaceChildren(message);
  if (undo) box.append(h("button", { type: "button", onclick: () => { box.hidden = true; undo(); } }, "元に戻す"));
  // 開いているダイアログの下に隠れないように、その中へ移す
  (sheet.open ? sheet : document.body).append(box);
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, undo ? 6000 : 3500);
}

// 記録を変える操作は必ずここを通す
function save(ok, message, undo) {
  if (!ok) {
    toast("保存できませんでした。スマホの空き容量を確認してください。");
    return false;
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  render();
  if (message) toast(message, undo);
  return true;
}

function ask(text, yes) {
  const box = $("confirm");
  return new Promise((resolve) => {
    let answer = false;
    const close = (value) => { answer = value; box.close(); };
    box.replaceChildren(
      h("p", { id: "confirm-text" }, text),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "btn", onclick: () => close(false) }, "やめる"),
        h("button", { type: "button", class: "btn primary", onclick: () => close(true) }, yes)));
    box.addEventListener("close", () => resolve(answer), { once: true });
    box.showModal();
  });
}

/* ---------- 地図 ---------- */

function renderMap() {
  const visitedPrefs = PREFS.filter((p) => progress(p).done > 0).length;
  const visitedPlaces = PLACES.filter((p) => Store.isVisited(p.id)).length;
  const onsitePlaces = PLACES.filter((p) => Store.isOnsite(p.id)).length;
  const { level: rank } = gameNow();
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;

  const tiles = PREFS.map((pref) => {
    const { done, total, level } = progress(pref);
    const [col, row, w, height] = pref.pos;
    const tile = h("a", {
      class: `tile level-${level}`,
      href: `#list/${pref.code}`,
      "aria-label": `${pref.name} ${total}か所のうち${done}か所`,
    }, h("span", { class: "tile-name" }, pref.shortName), h("span", { class: "tile-count" }, `${done}/${total}`));
    tile.style.gridArea = `${row} / ${col} / span ${height} / span ${w}`;
    return tile;
  });

  return [
    !standalone && Store.isEmpty() && matchMedia("(pointer: coarse)").matches &&
      h("p", { class: "notice" },
        "記録を始める前に、ブラウザのメニューから「ホーム画面に追加」をして、そのアイコンから開いてください。ブラウザでつけた記録は引き継がれないことがあります。"),
    h("div", { class: "map" },
      h("div", { class: "stats" },
        h("p", {}, "行った都道府県", h("strong", {}, String(visitedPrefs), h("small", {}, `/${PREFS.length}`))),
        h("p", {}, "行った場所", h("strong", {}, String(visitedPlaces), h("small", {}, `/${PLACES.length}`))),
        h("p", {}, `うち現地で記録 ${onsitePlaces}か所`),
        h("a", { class: "rank", href: "#game" }, `Lv.${rank.no} ${rank.name}`)),
      tiles,
      h("ul", { class: "legend", "aria-label": "色の見方" },
        [["0", "まだ"], ["1", "3分の1まで"], ["2", "3分の2まで"], ["3", "あと少し"], ["4", "すべて訪問"]].map(([level, label]) =>
          h("li", {}, h("i", { class: `level-${level}` }), label)))),
  ];
}

/* ---------- 一覧 ---------- */

function placeRow(place, side) {
  const { dates } = Store.get(place.id);
  const photos = Photos.count(place.id);
  return h("li", { class: dates.length ? "place visited" : "place" },
    h("button", { type: "button", class: "place-main", "data-focus": `open-${place.id}`, onclick: () => openPlace(place.id) },
      h("span", { class: "place-name" }, place.name),
      h("span", { class: "place-desc" }, place.desc),
      dates.length > 0 && h("span", { class: "place-date" },
        dates.length > 1 ? `${showDate(dates[dates.length - 1])}ほか 計${dates.length}回` : showDate(dates[0])),
      photos > 0 && h("span", { class: "place-photos" }, `写真${photos}枚`)),
    side);
}

/* ---------- 現地での記録 ---------- */

// 現在地は画面に出す間だけ覚えておき、保存も送信もしない
function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("このブラウザでは現在地を使えません。"));
      return;
    }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, time: Date.now() });
    }, (error) => {
      reject(new Error(error.code === error.PERMISSION_DENIED
        ? "位置情報が許可されていません。スマホの設定でこのアプリ（ブラウザ）の位置情報を許可してから、もう一度お試しください。"
        : "現在地を取得できませんでした。空の見える場所で、もう一度お試しください。"));
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}

const distanceTo = (place, here) => distance(here.lat, here.lng, place.lat, place.lng);
// GPSの誤差の分だけ範囲を広げる。誤差が大きすぎるときに遠くから記録できないよう、上限をつける
const rangeOf = (place, here) => place.radius + Math.min(here.accuracy, ACCURACY_MAX);

// 一覧と、開いていればその場所の詳細を描き直す
function redraw(id) {
  render();
  if (album && album.id === id) renderPlace(id);
}

// 新しく得たレベルと称号を見せる。閉じるまで待つ
function showAward(list) {
  const box = $("award");
  return new Promise((resolve) => {
    box.replaceChildren(
      h("div", { class: "seal", "aria-hidden": "true" }, "祝"),
      h("h2", { id: "award-title" }, "新しい称号です"),
      h("ul", {}, list.map(({ name, how }) => h("li", {}, h("strong", {}, name), h("span", {}, how)))),
      h("button", { type: "button", class: "btn primary wide", onclick: () => box.close() }, "閉じる"));
    box.addEventListener("close", () => resolve(), { once: true });
    box.showModal();
  });
}

async function recordOnsite(id) {
  const before = Store.get(id);
  const gameBefore = gameNow();
  if (!save(Store.addDate(id, today(), true))) return; // 「あとから記録」ずみの日なら、現地の記録に格上げする
  redraw(id);
  const list = Game.gained(gameBefore, gameNow());
  if (list.length) await showAward(list); // 「元に戻す」が隠れないよう、閉じてからお知らせを出す
  toast(`${PLACE_BY_ID.get(id).name}を現地で記録しました`, () => {
    if (!save(Store.put(id, before))) return;
    redraw(id);
    toast("取り消しました");
  });
}

async function visitHere(id) {
  if (state.checking) return;
  const place = PLACE_BY_ID.get(id);
  state.checking = id;
  redraw(id);
  let here = null;
  let problem = "";
  try {
    here = await getPosition();
  } catch (e) {
    problem = e.message;
  }
  state.checking = null;
  redraw(id);
  if (here) {
    const d = distanceTo(place, here);
    const range = rangeOf(place, here);
    if (d <= range) {
      recordOnsite(id);
      return;
    }
    problem = `${place.name}まで約${showDistance(d + 5)}です。現地で記録できるのは、約${showDistance(range)}以内にいるときです。`;
    if (here.accuracy > ACCURACY_MAX) {
      problem += `今は現在地の誤差が約${showDistance(here.accuracy)}あります。スマホの設定で「正確な位置情報」がオンか確かめ、空の見える場所でもう一度お試しください。`;
    }
  }
  if (await ask(problem, "あとから記録") && !(album && album.id === id)) openPlace(id);
}

function stamp(id) {
  const onsite = Store.isOnsite(id);
  return h("span", { class: onsite ? "stamp" : "stamp later", role: "img", "aria-label": onsite ? "現地で記録ずみ" : "あとから記録ずみ" }, "済");
}

function renderList() {
  const pref = PREFS.find((p) => p.code === state.pref);
  const { done, total, level } = progress(pref);
  const index = PREFS.indexOf(pref);
  const go = (code) => { location.hash = `#list/${code}`; };
  const places = pref.places.filter((p) =>
    state.filter === "all" || (state.filter === "done") === Store.isVisited(p.id));

  const bar = h("span", { class: `bar-fill level-${level}` });
  bar.style.width = `${(done / total) * 100}%`;

  return [
    h("div", { class: "pref-nav" },
      h("button", { type: "button", class: "btn", disabled: index === 0, "data-focus": "prev", "aria-label": "前の都道府県", onclick: () => go(PREFS[index - 1].code) }, "←"),
      h("select", { "aria-label": "都道府県", "data-focus": "pref", onchange: (e) => go(e.target.value) },
        PREFS.map((p) => h("option", { value: p.code, selected: p === pref }, p.name))),
      h("button", { type: "button", class: "btn", disabled: index === PREFS.length - 1, "data-focus": "next", "aria-label": "次の都道府県", onclick: () => go(PREFS[index + 1].code) }, "→")),
    h("div", { class: "pref-progress" }, h("span", { class: "bar" }, bar), h("strong", {}, `${done}/${total}`)),
    h("div", { class: "filters", role: "group", "aria-label": "絞り込み" },
      [["all", "すべて"], ["done", "行った"], ["todo", "まだ"]].map(([key, label]) =>
        h("button", { type: "button", "aria-pressed": String(state.filter === key), "data-focus": `filter-${key}`, onclick: () => { state.filter = key; render(); } }, label))),
    places.length
      ? h("ul", { class: "places" }, places.map((p) => placeRow(p, Store.isVisited(p.id)
        ? stamp(p.id)
        : h("button", { type: "button", class: "btn", "data-focus": `visit-${p.id}`, "aria-label": `${p.name}に行った。現在地を確かめて記録`, disabled: Boolean(state.checking), onclick: () => visitHere(p.id) },
          state.checking === p.id ? "確認中…" : "行った"))))
      : h("p", { class: "empty" }, state.filter === "done"
        ? `${pref.name}で行った場所はまだありません。`
        : `${pref.name}のランドマークはすべて訪問ずみです。`),
    h("p", { class: "stamp-note" }, "「行った」は、現地にいるときに押すと赤い「済」が付きます。過去の訪問は、場所の名前を押して「あとから記録」で残せます（薄い「済」）。"),
  ];
}

/* ---------- 近く ---------- */

async function locate() {
  state.locating = true;
  state.nearMessage = "";
  render();
  try {
    state.position = await getPosition();
  } catch (e) {
    state.position = null;
    state.nearMessage = e.message;
  }
  state.locating = false;
  render();
}

function checkIn(id) {
  if (!state.position || Date.now() - state.position.time > POSITION_MAX_AGE) {
    state.position = null;
    state.nearMessage = "時間がたったので、現在地をもう一度調べてください。";
    render();
    return;
  }
  recordOnsite(id);
}

function renderNear() {
  const here = state.position;
  const button = h("button", { type: "button", class: "btn primary wide", "data-focus": "locate", disabled: state.locating, onclick: locate },
    state.locating ? "現在地を調べています…" : here ? "現在地を調べ直す" : "現在地から探す");
  if (!here) {
    return [button,
      state.nearMessage && h("p", { class: "notice", role: "alert" }, state.nearMessage),
      h("p", { class: "empty" }, "近くのランドマークを近い順に表示します。すぐそばにいるときはチェックインできます。現在地は保存も送信もしません。")];
  }
  const near = PLACES
    .map((place) => ({ place, d: distanceTo(place, here) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, NEAR_LIMIT);
  const time = new Date(here.time);
  return [button,
    h("p", { class: "near-info" },
      `${time.getHours()}:${String(time.getMinutes()).padStart(2, "0")} の現在地（誤差 約${showDistance(here.accuracy)}）`),
    h("ul", { class: "places" }, near.map(({ place, d }) => placeRow(place,
      h("span", { class: "near-side" },
        h("span", { class: "near-distance" }, showDistance(d)),
        d <= rangeOf(place, here) && (Store.get(place.id).onsite.includes(today())
          ? h("span", { class: "near-done" }, "今日記録ずみ")
          : h("button", { type: "button", class: "btn primary", "data-focus": `checkin-${place.id}`, onclick: () => checkIn(place.id) }, "チェックイン"))))))];
}

/* ---------- 称号 ---------- */

const gameNow = () => Game.evaluate(PREFS, (id) => Store.get(id).onsite);

function gauge(have, need) {
  const fill = h("span", { class: "bar-fill level-4" });
  fill.style.width = `${Math.min(1, have / need) * 100}%`;
  return h("span", { class: "bar" }, fill);
}

function badgeRow({ label, unit, have, steps }) {
  const done = steps.filter((s) => s.done);
  const next = steps[done.length];
  return h("li", { class: "badge" },
    h("span", { class: "badge-label" }, label),
    h("span", { class: done.length ? "badge-name" : "badge-name none" }, done.length ? done[done.length - 1].name : "まだ"),
    h("span", { class: "badge-next" }, next ? `次は「${next.name}」 ${have}/${next.need}${unit}` : "すべて達成しました"),
    h("span", { class: "dots", "aria-hidden": "true" }, steps.map((s) => h("i", { class: s.done ? "on" : "" }))));
}

function renderGame() {
  const game = gameNow();
  const { points, level, next, ladders, prefs } = game;
  const near = Game.nearest(game, 3);
  const count = (list) => {
    const steps = list.flatMap((l) => l.steps);
    return `${steps.filter((s) => s.done).length}/${steps.length}`;
  };
  return [
    points === 0 && h("p", { class: "notice" }, GAME_START),
    h("section", { class: "level" },
      h("p", { class: "level-no" }, `Lv.${level.no}`),
      h("h2", {}, level.name),
      next && gauge(points - level.from, next.from - level.from),
      h("p", { class: "level-next" }, next
        ? `${points}点　次の「${next.name}」まで あと${next.from - points}点`
        : `${points}点　すべてのレベルに到達しました`)),
    near.length > 0 && h("section", {},
      h("h2", { class: "game-title" }, "もう少しで取れる称号"),
      h("ul", {}, near.map((n) => h("li", { class: "near-badge" },
        h("strong", {}, n.name), h("span", { class: "badge-next" }, n.how), gauge(n.have, n.need), h("span", { class: "near-count" }, `${n.have}/${n.need}`))))),
    h("section", {},
      h("h2", { class: "game-title" }, "称号バッジ", h("small", {}, count(ladders))),
      [...new Set(ladders.map((l) => l.group))].map((group) => {
        const list = ladders.filter((l) => l.group === group);
        return [h("h3", { class: "game-group" }, group, h("small", {}, count(list))), h("ul", {}, list.map(badgeRow))];
      }).flat()),
    h("section", {},
      h("h2", { class: "game-title" }, "県ごとの称号", h("small", {}, `${prefs.filter((p) => p.step).length}/${prefs.length}`)),
      h("ul", { class: "pref-legend" }, ["まだ", "1か所 旅人", "3か所 通", "半分 案内人", "全部 マスター"].map((label, i) =>
        h("li", {}, h("i", { class: `level-${i}` }), label))),
      h("div", { class: "pref-grid" }, prefs.map((p) => h("a", {
        class: `tile level-${p.step}`, href: `#list/${p.code}`,
        "aria-label": `${p.name} ${p.total}か所のうち現地で${p.have}か所 ${Game.prefTitle(p)}`,
      }, h("span", { class: "tile-name" }, p.shortName), h("span", { class: "tile-count" }, `${p.have}/${p.total}`))))),
    h("p", { class: "stamp-note" }, "点は、現地で記録したときに入ります。初めての場所は10点、その県で初めてならさらに10点、同じ場所を別の日に訪ねると2点です。「あとから記録」は、件数や地図の色には入りますが、点と称号には入りません。"),
  ];
}

/* ---------- 場所の詳細 ---------- */

function openPlace(id) {
  closePhotos();
  renderPlace(id);
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

function renderPlace(id) {
  const place = PLACE_BY_ID.get(id);
  const { dates, onsite, memos, memo } = Store.get(id);
  const wasOpen = album && album.id === id && album.whole && album.whole.open;
  openAlbum(id);
  const refresh = (ok, message, undo) => {
    if (!save(ok)) return;
    redraw(id);
    if (message) toast(message, undo); // 描き直したあとに出す
  };
  const remove = (date) => {
    const before = Store.get(id);
    const left = [before.memos[date] && "メモ", photosOf(album, date).length > 0 && "写真"].filter(Boolean).join("と");
    refresh(Store.removeDate(id, date),
      `${showDate(date)}の記録を消しました。${left ? `${left}は「場所全体」に残しました。` : ""}`,
      () => refresh(Store.put(id, before)));
  };
  const checkDate = (value) => {
    if (!Store.isDate(value)) return "日付を選んでください";
    if (value > today()) return "今日までの日付を選んでください";
    if (Store.get(id).dates.includes(value)) return "その日はもう記録しています";
    return "";
  };
  const changeDate = async (date, input) => {
    const value = input.value;
    if (value === date) return;
    const problem = checkDate(value);
    if (problem) { input.value = date; toast(problem); return; }
    input.disabled = true;
    const target = album;
    let ids = [];
    try {
      ids = (await Photos.list(id)).filter((p) => p.date === date).map((p) => p.id);
    } catch (e) { /* 写真を使えないブラウザ */ }
    try {
      if (ids.length) await Photos.setDate(ids, value); // その日の写真も、新しい日付へ移す
    } catch (e) {
      input.disabled = false;
      input.value = date;
      toast("日付を直せませんでした。スマホの空き容量を確認してください。");
      return;
    }
    const ok = Store.changeDate(id, date, value);
    if (!ok && ids.length) await Photos.setDate(ids, date).catch(() => {});
    await loadPhotos(target);
    if (!ok) redraw(id);
    refresh(ok, "日付を直しました");
  };
  const memoField = (date, value) => h("textarea", {
    rows: 3, maxlength: Store.MEMO_MAX, value,
    "aria-label": date ? `${showDate(date)}のメモ` : "場所全体のメモ",
    placeholder: date ? "この日の思い出（自動で保存されます）" : "行く前のメモなど（自動で保存されます）",
    oninput: (e) => {
      toastBox.hidden = true; // 書いたあとに「元に戻す」で消えないようにする
      if (!Store.setMemo(id, date, e.target.value)) save(false);
    },
  });
  const moveMemo = (date) => {
    const before = Store.get(id);
    const joined = Store.joinedMemo(id, date);
    if (joined === null) {
      redraw(id);
      toast(`1つのメモは${Store.MEMO_MAX}文字までなので、移せません。`);
      return;
    }
    refresh(Store.moveMemo(id, date, joined), `メモを${showDate(date)}に移しました`, () => refresh(Store.put(id, before)));
  };
  const newDate = h("input", { type: "date", max: today(), value: today(), "aria-label": "訪問日" });
  const newestFirst = [...dates].reverse();
  album.whole = h("details", { class: "whole", open: wasOpen || !dates.length || Boolean(memo) },
    h("summary", {}, "場所全体の写真とメモ"),
    photoBox(""),
    memoField("", memo),
    memo && dates.length > 0 && h("select", { class: "move", "aria-label": "場所全体のメモを移す日", onchange: (e) => moveMemo(e.target.value) },
      h("option", { value: "" }, "このメモを、訪問した日に移す…"),
      newestFirst.map((date) => h("option", { value: date }, showDate(date)))));
  sheet.replaceChildren(
    h("div", { class: "sheet-head" },
      h("div", {}, h("p", { class: "sheet-pref" }, place.prefName), h("h2", { id: "sheet-title" }, place.name)),
      h("button", { type: "button", class: "text-btn", onclick: () => sheet.close() }, "閉じる")),
    h("p", {}, place.desc),
    h("a", {
      class: "map-link", target: "_blank", rel: "noopener noreferrer",
      href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name} ${place.prefName}`)}`,
    }, "Googleマップで開く"),
    h("h3", {}, "訪問した日"),
    onsite.includes(today())
      ? h("p", { class: "empty-line" }, "今日は現地で記録ずみです。")
      : h("button", { type: "button", class: "btn primary wide here", disabled: Boolean(state.checking), onclick: () => visitHere(id) },
        state.checking === id ? "現在地を確かめています…" : "今ここにいる（現地で記録）"),
    h("div", { class: "add-date" }, newDate,
      h("button", { type: "button", class: "btn", onclick: () => {
        const problem = checkDate(newDate.value);
        if (problem) { toast(problem); return; }
        refresh(Store.addDate(id, newDate.value), `${showDate(newDate.value)}の訪問をあとから記録しました`);
      } }, "あとから記録")),
    dates.length
      ? h("ul", { class: "visits" }, newestFirst.map((date) => h("li", { class: "visit" },
        h("div", { class: "visit-head" }, onsite.includes(date)
          ? h("span", { class: "onsite-date" }, showDate(date), h("b", {}, "現地で記録"))
          : h("input", { type: "date", value: date, max: today(), "aria-label": `${showDate(date)}の日付を直す`,
            onchange: (e) => changeDate(date, e.target) }),
        h("button", { type: "button", class: "text-btn", "aria-label": `${showDate(date)}の記録を消す`, onclick: () => remove(date) }, "消す")),
        photoBox(date),
        memoField(date, memos[date] || ""))))
      : h("p", { class: "empty-line" }, "まだ記録がありません。"),
    album.whole);
  fillBoxes(album);
}

/* ---------- 写真 ---------- */

const PHOTO_ERROR = "写真を保存できませんでした。スマホの空き容量を確認してください。";

// 開いている場所の写真。日付などを直して詳細を描き直しても、読み込み直さずに使い回す
//   photos: 読み込むまでは null／urls: 写真の番号 → 表示用のURL
//   boxes: 日付（場所全体は空文字）→ 写真を並べる枠／busy: 写真を追加している枠の日付
let album = null;

function closePhotos() {
  if (album) album.urls.forEach((url) => URL.revokeObjectURL(url));
  album = null;
}

function openAlbum(id) {
  if (!album || album.id !== id) {
    closePhotos();
    album = { id, photos: null, failed: false, urls: new Map(), busy: null };
    loadPhotos(album);
  }
  album.boxes = new Map();
}

function photoBox(date) {
  const box = h("div", { class: "photos" });
  album.boxes.set(date, box);
  return box;
}

// その日の写真。date が空なら場所全体の写真で、訪問の記録がない日付の写真もここに入れる
function photosOf(target, date) {
  const { dates } = Store.get(target.id);
  return (target.photos || []).filter((p) => (dates.includes(p.date) ? p.date : "") === date);
}

async function loadPhotos(target) {
  let photos;
  try {
    photos = await Photos.list(target.id);
  } catch (e) {
    target.failed = true;
    fillBoxes(target);
    return;
  }
  if (album !== target) return; // 読み込む間に、ほかの場所が開かれた
  const urls = new Map(photos.map((p) => [p.id, target.urls.get(p.id) ||
    URL.createObjectURL(new Blob([p.data], { type: "image/jpeg" }))]));
  target.urls.forEach((url, id) => { if (!urls.has(id)) URL.revokeObjectURL(url); });
  target.urls = urls;
  target.photos = photos;
  fillBoxes(target);
}

function fillBoxes(target) {
  if (target.failed) {
    const [first] = target.boxes.values();
    first.replaceChildren(h("p", { class: "empty-line" }, "このブラウザでは写真を使えません。"));
    return;
  }
  if (!target.photos) return;
  for (const [date, box] of target.boxes) fillBox(target, date, box);
  if (photosOf(target, "").length) target.whole.open = true;
}

function fillBox(target, date, box) {
  const photos = photosOf(target, date);
  const input = h("input", { type: "file", accept: "image/*", multiple: true, class: "visually-hidden", tabindex: "-1", "aria-hidden": "true",
    onchange: (e) => addPhotos(target, date, [...e.target.files]) });
  box.replaceChildren(
    photos.length > 0 && h("ul", { class: "photo-grid" }, photos.map((photo, i) => h("li", {},
      h("button", { type: "button", "aria-label": `${i + 1}枚目の写真を大きく見る`, onclick: () => openPhoto(target, photo, target.urls.get(photo.id)) },
        h("img", { src: target.urls.get(photo.id), alt: "" }))))) || "",
    photos.length < Photos.LIMIT
      ? h("button", { type: "button", class: "btn wide", "aria-label": `${date ? showDate(date) : "場所全体"}の写真を追加`, disabled: target.busy !== null, onclick: () => input.click() },
        target.busy === date ? "写真を追加しています…" : "写真を追加")
      : h("p", { class: "empty-line" }, `${date ? "1回の訪問" : "場所全体"}に付けられる写真は${Photos.LIMIT}枚までです。`),
    input);
}

async function addPhotos(target, date, files) {
  if (!files.length || target.busy !== null) return;
  const room = Photos.LIMIT - photosOf(target, date).length;
  let added = 0;
  let unreadable = 0;
  let full = false;
  target.busy = date;
  fillBoxes(target);
  for (const file of files.slice(0, room)) {
    let data;
    try {
      data = await Photos.shrink(file);
    } catch (e) {
      unreadable += 1;
      continue;
    }
    try {
      await Photos.add(target.id, date || null, data);
      added += 1;
    } catch (e) {
      full = true;
      break;
    }
  }
  target.busy = null;
  await loadPhotos(target);
  if (added) save(true); // 一覧の枚数を描き直し、データを消されにくくする
  const notes = [];
  if (added) notes.push(`写真を${added}枚追加しました。`);
  if (full) notes.push(PHOTO_ERROR);
  if (unreadable) notes.push(`${unreadable}枚は読み込めませんでした。`);
  if (files.length > room) notes.push(`${date ? "1回の訪問" : "場所全体"}に${Photos.LIMIT}枚までなので、残りは追加していません。`);
  toast(notes.join(""));
}

function openPhoto(target, photo, url) {
  const { dates } = Store.get(target.id);
  const current = dates.includes(photo.date) ? photo.date : "";
  const change = async (work, message, undo) => {
    try {
      await work();
    } catch (e) {
      toast(PHOTO_ERROR);
      return;
    }
    await loadPhotos(target);
    render();
    toast(message, undo);
  };
  viewer.replaceChildren(
    h("img", { src: url, alt: `${PLACE_BY_ID.get(target.id).name}の写真` }),
    dates.length > 0 && h("label", { class: "photo-date" }, "いつの写真",
      h("select", { onchange: (e) => {
        const date = e.target.value;
        viewer.close();
        change(() => Photos.setDate([photo.id], date || null), `写真を${date ? showDate(date) : "場所全体"}に移しました`,
          () => change(() => Photos.setDate([photo.id], photo.date), "写真を元の日付に戻しました"));
      } },
      [...dates].reverse().concat("").map((date) => h("option", { value: date, selected: date === current }, date ? showDate(date) : "場所全体")))) || "",
    h("div", { class: "actions" },
      h("button", { type: "button", class: "btn", onclick: () => {
        viewer.close();
        change(() => Photos.remove(photo.id), "写真を消しました",
          () => change(() => Photos.restore(photo), "写真を戻しました"));
      } }, "この写真を消す"),
      h("button", { type: "button", class: "btn primary", onclick: () => viewer.close() }, "閉じる")));
  viewer.showModal();
}

/* ---------- 設定 ---------- */

async function exportRecords(withPhotos) {
  const name = `名所帖の記録_${today()}.json`;
  const type = "application/json";
  let file = new File([Store.exportText()], name, { type });
  if (withPhotos) {
    toast("写真をまとめています…");
    try {
      const parts = await Photos.exportParts();
      file = new File([Store.exportText().slice(0, -1), ',"photos":[', ...parts, "]}"], name, { type });
    } catch (e) {
      toast("写真をまとめられませんでした。記録だけの書き出しをお試しください。");
      return;
    }
    // 時間がたつと共有メニューを開けなくなるため、もう一度押してもらう
    if (!(await ask(`写真${Photos.total()}枚を含むファイルができました（約${Math.max(1, Math.round(file.size / 1e6))}MB）。`, "保存する"))) return;
  }
  // スマホでは共有メニューから保存先を選べるようにする
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = h("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast("記録を書き出しました");
}

async function importRecords(file) {
  let next;
  let photos = null; // 写真を含まないファイルなら null のまま
  try {
    const data = JSON.parse(await file.text());
    next = Store.check(data);
    if (data.photos !== undefined) photos = Photos.decode(data.photos, (place) => Store.onlyDate(next, place));
  } catch (e) {
    toast("このファイルは読み込めません。今の記録はそのままです。");
    return;
  }
  const ok = await ask(photos
    ? `今の記録（${Store.count()}か所、写真${Photos.total()}枚）を、ファイルの記録（${Store.count(next)}か所、写真${photos.length}枚）に置き換えます。今の記録と写真は元に戻せません。`
    : `今の記録（${Store.count()}か所）を、ファイルの記録（${Store.count(next)}か所）に置き換えます。今の記録は元に戻せません。${Photos.total() ? "写真はそのまま残ります。" : ""}`,
  "置き換える");
  if (!ok) return;
  const before = Store.all();
  if (!save(Store.replaceAll(next))) return;
  if (photos) {
    try {
      await Photos.replaceAll(photos);
    } catch (e) {
      Store.replaceAll(before); // 写真が入らなければ、記録も元に戻す
      render();
      toast("写真を保存できなかったため、読み込みをやめました。今の記録はそのままです。");
      return;
    }
  }
  openSettings();
  save(true, "記録を読み込みました");
}

function openSettings() {
  const input = h("input", { type: "file", accept: ".json,application/json", class: "visually-hidden", id: "import-file",
    onchange: async (e) => {
      const [file] = e.target.files;
      if (file) await importRecords(file);
      e.target.value = "";
    } });
  const photos = Photos.total();
  closePhotos();
  sheet.replaceChildren(
    h("div", { class: "sheet-head" }, h("h2", { id: "sheet-title" }, "設定"),
      h("button", { type: "button", class: "text-btn", onclick: () => sheet.close() }, "閉じる")),
    h("h3", {}, "記録のバックアップ"),
    h("p", {}, "記録と写真はこのスマホの中だけにあります。アプリやブラウザのデータを消すと、どちらも消えます。ときどき書き出しておくと、機種変更のときにも使えます。"),
    h("div", { class: "actions stack" },
      photos > 0 && h("button", { type: "button", class: "btn primary", onclick: () => exportRecords(true) }, `記録と写真${photos}枚を書き出す`),
      h("button", { type: "button", class: photos ? "btn" : "btn primary", onclick: () => exportRecords(false) }, photos ? "記録だけ書き出す" : "書き出す"),
      h("button", { type: "button", class: "btn", onclick: () => input.click() }, "読み込む"), input));
  if (!sheet.open) sheet.showModal();
}

/* ---------- 画面の切り替え ---------- */

function render() {
  const focusKey = document.activeElement && document.activeElement.dataset.focus;
  const content = { map: renderMap, list: renderList, near: renderNear, game: renderGame }[state.tab]();
  view.replaceChildren(...content.filter(Boolean));
  view.dataset.tab = state.tab;
  for (const link of document.querySelectorAll(".tabs a")) {
    if (link.dataset.tab === state.tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (focusKey) {
    const target = view.querySelector(`[data-focus="${focusKey}"]`);
    if (target) target.focus({ preventScroll: true });
  }
}

function route() {
  const [tab, code] = location.hash.slice(1).split("/");
  state.tab = ["map", "list", "near", "game"].includes(tab) ? tab : "map";
  if (code && PREFS.some((p) => p.code === code)) state.pref = code;
  render();
  scrollTo(0, 0);
}

sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener("close", () => { closePhotos(); document.body.append(toastBox); render(); });
viewer.addEventListener("click", (e) => { if (e.target === viewer) viewer.close(); });
$("award").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$("open-settings").addEventListener("click", openSettings);
addEventListener("hashchange", route);
addEventListener("storage", (e) => { if (e.key === Store.KEY) { Store.reload(); render(); } });
route();
Photos.ready.then(() => { if (Photos.total()) render(); }, () => {});
// 訪問ごとに分ける前の写真は、訪問が1日だけの場所なら、その日の写真として引き継ぐ
const visitsAtStart = Store.all();
Photos.fillDates((place) => Store.onlyDate(visitsAtStart, place))
  .then((changed) => { if (changed && album) loadPhotos(album); }, () => {});

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
