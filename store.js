/*
  訪問の記録の保存（スマホの中の localStorage だけを使う）

  保存する形：
    { version: 1, visits: { "13-01": { dates: ["2026-12-19"], onsite: ["2026-12-19"], memo: "" } } }
  dates が1つ以上あれば「行った」とみなす。
  onsite は、dates のうち現在地を確かめて記録した日。ないものは「あとから記録」。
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

  // 重なりをなくして並べ直す。日付もメモもなければ null
  function tidy({ dates, onsite = [], memo = "" }) {
    if (!dates.length && !memo) return null;
    const sorted = [...new Set(dates)].sort();
    return { dates: sorted, onsite: sorted.filter((d) => onsite.includes(d)), memo: memo.slice(0, MEMO_MAX) };
  }

  // 形式がおかしければ例外を投げる
  function check(data) {
    if (!data || data.version !== VERSION) throw new Error("version");
    if (!data.visits || typeof data.visits !== "object" || Array.isArray(data.visits)) throw new Error("visits");
    const result = {};
    for (const [id, v] of Object.entries(data.visits)) {
      if (!/^\d{2}-\d{2,}$/.test(id) || !v || !Array.isArray(v.dates) || !v.dates.every(isDate)) throw new Error("visit");
      if (v.memo !== undefined && typeof v.memo !== "string") throw new Error("memo");
      if (v.onsite !== undefined && !Array.isArray(v.onsite)) throw new Error("onsite");
      const record = tidy(v);
      if (record) result[id] = record;
    }
    return result;
  }

  function load() {
    const text = localStorage.getItem(KEY);
    if (!text) return {};
    try {
      return check(JSON.parse(text));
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
    return v ? { dates: [...v.dates], onsite: [...v.onsite], memo: v.memo } : { dates: [], onsite: [], memo: "" };
  }

  function set(id, record) {
    const next = { ...visits };
    const tidied = tidy(record);
    if (tidied) next[id] = tidied;
    else delete next[id];
    return commit(next);
  }

  return {
    MEMO_MAX,
    isDate,
    get,
    isVisited: (id) => Boolean(visits[id] && visits[id].dates.length),
    isOnsite: (id) => Boolean(visits[id] && visits[id].onsite.length),
    count: (target = visits) => Object.values(target).filter((v) => v.dates.length).length,
    isEmpty: () => Object.keys(visits).length === 0,
    addDate(id, date, onsite = false) {
      const v = get(id);
      return set(id, { ...v, dates: [...v.dates, date], onsite: onsite ? [...v.onsite, date] : v.onsite });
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
    check,
    all: () => visits,
    replaceAll: (next) => commit(next),
    reload() { visits = load(); },
    KEY,
  };
})();
