/*
  訪問の記録の保存（スマホの中の localStorage だけを使う）

  保存する形：
    { version: 1, visits: { "13-01": { dates: ["2026-12-19"], memo: "" } } }
  dates が1つ以上あれば「行った」とみなす。
*/
const Store = (() => {
  const KEY = "landmark-visits";
  const BROKEN_KEY = "landmark-visits-broken";
  const VERSION = 1;
  const MEMO_MAX = 1000;
  let visits = load();

  function isDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
  }

  // 形式がおかしければ例外を投げる
  function parse(text) {
    const data = JSON.parse(text);
    if (!data || data.version !== VERSION) throw new Error("version");
    if (!data.visits || typeof data.visits !== "object" || Array.isArray(data.visits)) throw new Error("visits");
    const result = {};
    for (const [id, v] of Object.entries(data.visits)) {
      if (!/^\d{2}-\d{2,}$/.test(id) || !v || !Array.isArray(v.dates) || !v.dates.every(isDate)) throw new Error("visit");
      if (v.memo !== undefined && typeof v.memo !== "string") throw new Error("memo");
      const dates = [...new Set(v.dates)].sort();
      const memo = (v.memo || "").slice(0, MEMO_MAX);
      if (dates.length || memo) result[id] = { dates, memo };
    }
    return result;
  }

  function load() {
    const text = localStorage.getItem(KEY);
    if (!text) return {};
    try {
      return parse(text);
    } catch (e) {
      // 読めない記録は捨てずに、別の名前で残しておく
      localStorage.setItem(BROKEN_KEY, text);
      return {};
    }
  }

  function serialize(target, extra) {
    return JSON.stringify({ version: VERSION, ...extra, visits: target });
  }

  // 保存できたときだけ反映する。容量不足などのときは false を返す
  function commit(next) {
    try {
      localStorage.setItem(KEY, serialize(next));
    } catch (e) {
      return false;
    }
    visits = next;
    return true;
  }

  function get(id) {
    const v = visits[id];
    return v ? { dates: [...v.dates], memo: v.memo } : { dates: [], memo: "" };
  }

  function set(id, record) {
    const next = { ...visits };
    const dates = [...new Set(record.dates)].sort();
    const memo = record.memo.slice(0, MEMO_MAX);
    if (dates.length || memo) next[id] = { dates, memo };
    else delete next[id];
    return commit(next);
  }

  return {
    MEMO_MAX,
    isDate,
    get,
    isVisited: (id) => Boolean(visits[id] && visits[id].dates.length),
    count: (target = visits) => Object.values(target).filter((v) => v.dates.length).length,
    isEmpty: () => Object.keys(visits).length === 0,
    addDate(id, date) {
      const v = get(id);
      return set(id, { ...v, dates: [...v.dates, date] });
    },
    removeDate(id, date) {
      const v = get(id);
      return set(id, { ...v, dates: v.dates.filter((d) => d !== date) });
    },
    changeDate(id, from, to) {
      const v = get(id);
      return set(id, { ...v, dates: v.dates.map((d) => (d === from ? to : d)) });
    },
    setMemo(id, memo) {
      return set(id, { ...get(id), memo });
    },
    exportText: () => serialize(visits, { app: "landmark-visits", exportedAt: new Date().toISOString() }),
    parse,
    replaceAll: (next) => commit(next),
    reload() { visits = load(); },
    KEY,
  };
})();
