/*
  訪問の記録（claude.ai版：見る専用）

  記録はスマホ版でつける。ここには、スマホ版で書き出したファイルの内容だけが入る。
  claude.ai の中の自分専用の場所に、1か所を1件として保存する。
    data/users/<自分の番号>/13-01 → { dates: ["2026-12-19"], onsite: ["2026-12-19"], memo: "" }
    data/users/<自分の番号>/about → { exportedAt: "2026-12-26T06:00:00.000Z" }
  dates が1つ以上あれば「行った」とみなす。
  onsite は、dates のうち現在地を確かめて記録した日。ないものは「あとから記録」。
*/
const Cloud = (async () => {
  if (!window.claude || !window.claude.use) return null;
  const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
  const id = user && (await user.id());
  return db && id ? { db, root: `data/users/${id}` } : null;
})();

// 通信が一瞬切れただけのときは、1回だけやり直す
async function retry(send) {
  try {
    return await send();
  } catch (e) {
    if (!e || e.code !== "unavailable") throw e;
    await new Promise((resolve) => setTimeout(resolve, 800 + Math.random() * 600));
    return send();
  }
}

const Store = (() => {
  const VERSION = 1;
  const MEMO_MAX = 1000;
  const ABOUT = "about";
  let visits = {};
  let exportedAt = null;    // 今の記録を、スマホ版で書き出した日時
  let state = "loading";    // loading / slow / ready / off
  let places = null;        // 保存先
  let onChange = () => {};

  function isDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
  }

  const toTime = (value) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? new Date(value) : null);

  // 重なりをなくして並べ直す。日付もメモもなければ null
  function tidy({ dates, onsite = [], memo = "" }) {
    if (!dates.length && !memo) return null;
    const sorted = [...new Set(dates)].sort();
    return { dates: sorted, onsite: sorted.filter((d) => onsite.includes(d)), memo: memo.slice(0, MEMO_MAX) };
  }

  function checkOne(id, v) {
    if (!/^\d{2}-\d{2,}$/.test(id) || !v || !Array.isArray(v.dates) || !v.dates.every(isDate)) throw new Error("visit");
    if (v.memo !== undefined && typeof v.memo !== "string") throw new Error("memo");
    if (v.onsite !== undefined && !Array.isArray(v.onsite)) throw new Error("onsite");
    return tidy(v);
  }

  // 書き出したファイルを確かめる。形式がおかしければ例外を投げる
  function check(data) {
    if (!data || data.version !== VERSION) throw new Error("version");
    if (!data.visits || typeof data.visits !== "object" || Array.isArray(data.visits)) throw new Error("visits");
    const result = {};
    for (const [id, v] of Object.entries(data.visits)) {
      const record = checkOne(id, v);
      if (record) result[id] = record;
    }
    return { visits: result, exportedAt: toTime(data.exportedAt) };
  }

  function receive(snap) {
    const next = {};
    let time = null;
    for (const doc of snap.docs) {
      if (doc.id === ABOUT) {
        time = toTime(doc.data().exportedAt);
        continue;
      }
      try {
        const record = checkOne(doc.id, doc.data());
        if (record) next[doc.id] = record;
      } catch (e) { /* 読めない1件は飛ばす */ }
    }
    visits = next;
    exportedAt = time;
    if (!snap.metadata.fromCache) state = "ready";
    onChange();
  }

  async function start(change) {
    onChange = change;
    const slow = setTimeout(() => { if (state === "loading") { state = "slow"; onChange(); } }, 10000);
    const off = () => { clearTimeout(slow); state = "off"; onChange(); };
    try {
      const cloud = await Cloud;
      if (!cloud) { off(); return; }
      places = cloud.db.collection(cloud.root);
      places.onSnapshot(receive, off);
    } catch (e) {
      off();
    }
  }

  function get(id) {
    const v = visits[id];
    return v ? { dates: [...v.dates], onsite: [...v.onsite], memo: v.memo } : { dates: [], onsite: [], memo: "" };
  }

  return {
    start,
    state: () => state,
    check,
    get,
    exportedAt: () => exportedAt,
    isEmpty: () => Object.keys(visits).length === 0,
    isVisited: (id) => Boolean(visits[id] && visits[id].dates.length),
    isOnsite: (id) => Boolean(visits[id] && visits[id].onsite.length),
    count: (target = visits) => Object.values(target).filter((v) => v.dates.length).length,
    // ファイルの記録と同じにする。変わった分だけを書き、消すのは最後にする。
    // 途中で失敗したら例外を投げる。同じファイルをもう一度読み込めば、続きから直る。
    async replaceAll(file) {
      const before = visits; // 途中で画面の記録が変わっても、始めたときと比べる
      for (const [id, record] of Object.entries(file.visits)) {
        if (JSON.stringify(before[id]) === JSON.stringify(record)) continue;
        await retry(() => places.doc(id).set(record));
      }
      for (const id of Object.keys(before)) {
        if (!file.visits[id]) await retry(() => places.doc(id).delete());
      }
      await retry(() => places.doc(ABOUT).set({ exportedAt: file.exportedAt ? file.exportedAt.toISOString() : null }));
    },
  };
})();
