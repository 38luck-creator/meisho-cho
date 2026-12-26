/*
  画面の表示（claude.ai版：見る専用）
  記録はスマホ版でつけ、書き出したファイルをここで読み込んで見る。
*/
const GAME_START = "まだ現地での記録がありません。スマホ版で、名所に着いたときに「行った」か「チェックイン」を押すと、点と称号がたまり始めます。";

const PREFS = PREFECTURES.map((p) => ({
  code: p.code,
  name: p.name,
  shortName: p.name === "北海道" ? p.name : p.name.replace(/[都府県]$/, ""),
  pos: p.pos,
  places: p.places.map(([id, name, desc]) =>
    ({ id, name, desc, prefCode: p.code, prefName: p.name })),
}));
const PLACES = PREFS.flatMap((p) => p.places);
const PLACE_BY_ID = new Map(PLACES.map((p) => [p.id, p]));

const $ = (id) => document.getElementById(id);
const view = $("view");
const sheet = $("sheet");
const viewer = $("viewer");
const toastBox = $("toast"); // 詳細画面の描き直しで外れることがあるので、ここで覚えておく
const state = { tab: "map", pref: "13", filter: "all" };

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

const showDate = (s) => s.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日");
const showTime = (t) => `${t.getFullYear()}年${t.getMonth() + 1}月${t.getDate()}日 ${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")}`;

function progress(pref) {
  const total = pref.places.length;
  const done = pref.places.filter((p) => Store.isVisited(p.id)).length;
  return { done, total, level: done === 0 ? 0 : done === total ? 4 : Math.ceil((done / total) * 3) };
}

let toastTimer;
function toast(message) {
  // 開いているダイアログの下に隠れないように、その中へ移す
  (sheet.open ? sheet : document.body).append(toastBox);
  toastBox.textContent = message;
  toastBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastBox.hidden = true; }, 5000);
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

  const tiles = PREFS.map((pref) => {
    const { done, total, level } = progress(pref);
    const [col, row, w, height] = pref.pos;
    const tile = h("a", {
      class: `tile level-${level}`,
      href: `#list-${pref.code}`,
      "aria-label": `${pref.name} ${total}か所のうち${done}か所`,
    }, h("span", { class: "tile-name" }, pref.shortName), h("span", { class: "tile-count" }, `${done}/${total}`));
    tile.style.gridArea = `${row} / ${col} / span ${height} / span ${w}`;
    return tile;
  });

  return [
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
    Store.exportedAt() && h("p", { class: "stamp-note" }, `記録は ${showTime(Store.exportedAt())} 時点のものです`),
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

function stamp(id) {
  const onsite = Store.isOnsite(id);
  return h("span", { class: onsite ? "stamp" : "stamp later", role: "img", "aria-label": onsite ? "現地で記録ずみ" : "あとから記録ずみ" }, "済");
}

function renderList() {
  const pref = PREFS.find((p) => p.code === state.pref);
  const { done, total, level } = progress(pref);
  const index = PREFS.indexOf(pref);
  const go = (code) => { location.hash = `#list-${code}`; };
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
      ? h("ul", { class: "places" }, places.map((p) => placeRow(p, Store.isVisited(p.id) && stamp(p.id))))
      : h("p", { class: "empty" }, state.filter === "done"
        ? `${pref.name}で行った場所はまだありません。`
        : `${pref.name}のランドマークはすべて訪問ずみです。`),
    h("p", { class: "stamp-note" }, "赤い「済」は現地で記録した場所、薄い「済」はあとから記録した場所です。記録をつけたり直したりするのは、スマホ版で行います。"),
  ];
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
        class: `tile level-${p.step}`, href: `#list-${p.code}`,
        "aria-label": `${p.name} ${p.total}か所のうち現地で${p.have}か所 ${Game.prefTitle(p)}`,
      }, h("span", { class: "tile-name" }, p.shortName), h("span", { class: "tile-count" }, `${p.have}/${p.total}`))))),
    h("p", { class: "stamp-note" }, "点は、現地で記録したときに入ります。初めての場所は10点、その県で初めてならさらに10点、同じ場所を別の日に訪ねると2点です。「あとから記録」は、件数や地図の色には入りますが、点と称号には入りません。"),
  ];
}

/* ---------- 場所の詳細 ---------- */

let openId = null; // 詳細を開いている場所

function openPlace(id) {
  openId = id;
  renderPlace();
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

function renderPlace() {
  const place = PLACE_BY_ID.get(openId);
  const { dates, onsite, memos, memo } = Store.get(openId);
  const photos = Photos.list(openId);
  const photoGrid = (list) => list.length > 0 && h("ul", { class: "photo-grid" }, list.map((photo, i) => h("li", {},
    h("button", { type: "button", "aria-label": `${i + 1}枚目の写真を大きく見る`, onclick: () => openPhoto(place, photo) },
      h("img", { src: Photos.url(photo), alt: "" })))));
  const memoText = (text) => text && h("p", { class: "memo" }, text);
  const parts = [
    h("div", { class: "sheet-head" },
      h("div", {}, h("p", { class: "sheet-pref" }, place.prefName), h("h2", { id: "sheet-title" }, place.name)),
      h("button", { type: "button", class: "text-btn", onclick: () => sheet.close() }, "閉じる")),
    h("p", {}, place.desc),
    h("a", {
      class: "map-link", target: "_blank", rel: "noopener noreferrer",
      href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name} ${place.prefName}`)}`,
    }, "Googleマップで開く"),
    h("h3", {}, "訪問した日"),
    dates.length
      ? h("ul", { class: "visits" }, [...dates].reverse().map((date) => h("li", { class: "visit" },
        h("p", { class: onsite.includes(date) ? "visit-date" : "visit-date later-date" },
          showDate(date), h("b", {}, onsite.includes(date) ? "現地で記録" : "あとから記録")),
        photoGrid(photos.filter((p) => p.date === date)),
        memoText(memos[date]))))
      : h("p", { class: "empty-line" }, "まだ記録がありません。"),
  ];
  // 日付のない写真と、訪問の記録がない日付の写真は、場所全体のものとして出す
  const rest = photos.filter((p) => !dates.includes(p.date));
  if (rest.length || memo) {
    parts.push(...[h("h3", {}, "場所全体の写真とメモ"), photoGrid(rest), memoText(memo)].filter(Boolean));
  }
  if (Photos.state() === "off") parts.push(h("p", { class: "empty-line" }, "写真の保存先につながっていません。"));
  if (sheet.contains(toastBox)) parts.push(toastBox);
  sheet.replaceChildren(...parts);
}

function openPhoto(place, photo) {
  viewer.replaceChildren(
    h("img", { src: Photos.url(photo), alt: `${place.name}の写真` }),
    h("div", { class: "actions" },
      h("button", { type: "button", class: "btn primary", onclick: () => viewer.close() }, "閉じる")));
  viewer.showModal();
}

/* ---------- 設定（ファイルの読み込み） ---------- */

let importing = false;

async function importRecords(file) {
  let next;
  let photos = null; // 写真を含まないファイルなら null のまま
  try {
    const data = JSON.parse(await file.text());
    next = Store.check(data);
    if (data.photos !== undefined) photos = Photos.decode(data.photos, (place) => Store.onlyDate(next.visits, place));
  } catch (e) {
    toast("このファイルは読み込めません。今の記録はそのままです。");
    return;
  }
  if (photos && Photos.state() !== "ready") {
    toast("写真の保存先につながっていません。少し待ってから、もう一度お試しください。");
    return;
  }
  const older = next.exportedAt && Store.exportedAt() && next.exportedAt < Store.exportedAt();
  const ok = await ask([
    older && "このファイルは、今の記録より前に書き出したものです。",
    `今の記録（${Store.count()}か所、写真${Photos.total()}枚）を、`,
    next.exportedAt && `${showTime(next.exportedAt)} に書き出した`,
    `ファイルの記録（${Store.count(next.visits)}か所${photos ? `、写真${photos.length}枚` : ""}）に置き換えます。`,
    photos ? "ファイルにない記録と写真は、このページから消えます。" : "ファイルにない記録は、このページから消えます。写真は含まれていないので、今のまま残ります。",
  ].filter(Boolean).join(""), "置き換える");
  if (!ok) return;

  importing = true;
  openSettings();
  toast("読み込んでいます。終わるまで閉じないでください…");
  let message = "記録を読み込みました";
  try {
    // 足すほうを先に、消すほうを後にして、途中で止まっても写真が先に消えないようにする
    if (photos) await Photos.addMissing(photos, (n, total) => toast(`写真を保存しています（${n}/${total}）。終わるまで閉じないでください…`));
    if (photos) await Photos.updateDates(photos);
    await Store.replaceAll(next);
    if (photos) await Photos.removeOthers(photos);
  } catch (e) {
    message = "途中で保存できなくなりました。通信の状態を確かめて、同じファイルをもう一度読み込んでください。";
  }
  importing = false;
  render();
  if (sheet.open && !openId) openSettings();
  toast(message);
}

function openSettings() {
  openId = null;
  const input = h("input", { type: "file", accept: ".json,application/json", class: "visually-hidden", id: "import-file", tabindex: "-1", "aria-hidden": "true",
    onchange: async (e) => {
      const [file] = e.target.files;
      if (file) await importRecords(file);
      e.target.value = "";
    } });
  const time = Store.exportedAt();
  const parts = [
    h("div", { class: "sheet-head" }, h("h2", { id: "sheet-title" }, "設定"),
      h("button", { type: "button", class: "text-btn", onclick: () => sheet.close() }, "閉じる")),
    h("h3", {}, "スマホ版の記録を読み込む"),
    h("p", {}, "このページは見る専用です。スマホ版の「設定」で記録を書き出し、そのファイルをここで選ぶと、スマホ版と同じ記録に置き換わります。写真も見たいときは「記録と写真を書き出す」を使ってください。"),
    time && h("p", { class: "as-of" }, `今の記録：${showTime(time)} に書き出したもの`),
    h("div", { class: "actions stack" },
      h("button", { type: "button", class: "btn primary", disabled: importing || Store.state() !== "ready", onclick: () => input.click() },
        importing ? "読み込んでいます…" : "ファイルを選ぶ"), input),
    h("h3", {}, "記録の保存先"),
    h("p", {}, "読み込んだ記録は、claude.ai の中の自分専用の場所に保存されます。同じアカウントで開けば、どの端末でも同じ記録が見えます。"),
  ].filter(Boolean);
  if (sheet.contains(toastBox)) parts.push(toastBox);
  sheet.replaceChildren(...parts);
  if (!sheet.open) sheet.showModal();
}

/* ---------- 画面の切り替え ---------- */

const NOTICES = {
  loading: "記録を読み込んでいます…",
  slow: "記録の保存先につながりません。通信の状態を確かめてください。",
  off: "記録の保存先を使えません。claude.ai にログインして、このページを開き直してください。",
};
const EMPTY_NOTICE = "まだ記録がありません。スマホ版の「設定」で書き出したファイルを、このページの「設定」から読み込んでください。";

function render() {
  const focusKey = document.activeElement && document.activeElement.dataset.focus;
  const content = { map: renderMap, list: renderList, game: renderGame }[state.tab]();
  const notice = NOTICES[Store.state()] || (Store.isEmpty() && EMPTY_NOTICE);
  if (notice) content.unshift(h("p", { class: "notice", role: "status" }, notice));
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
  const [tab, code] = location.hash.slice(1).split("-");
  state.tab = ["map", "list", "game"].includes(tab) ? tab : "map";
  if (code && PREFS.some((p) => p.code === code)) state.pref = code;
  render();
  scrollTo(0, 0);
}

// 記録や写真が届いたら、一覧と、開いていれば場所の詳細を描き直す
function refresh() {
  render();
  if (sheet.open && openId) renderPlace();
}

sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener("close", () => { openId = null; document.body.append(toastBox); });
viewer.addEventListener("click", (e) => { if (e.target === viewer) viewer.close(); });
$("open-settings").addEventListener("click", openSettings);
addEventListener("hashchange", route);
route();
Store.start(refresh);
Photos.start(refresh);
