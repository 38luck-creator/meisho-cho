/*
  訪問の記録の保存（スマホの中の localStorage だけを使う）

  保存する形：
    { version: 2, visits: { "13-01": {
      dates: ["2026-12-19"], onsite: ["2026-12-19"], memos: { "2026-12-19": "その日のメモ" }, memo: "場所全体のメモ"
    } } }
  dates が1つ以上あれば「行った」とみなす。
  onsite は、dates のうち現在地を確かめて記録した日。ないものは「あとから記録」。

  version 1 では、メモは場所ごとに1つ（memo）だった。訪問が1日だけなら、その日のメモとして引き継ぐ。
  version 1 の記録（OLD_KEY）は、控えとしてそのまま残しておく。
*/
const Store = (() => {
  const KEY = "landmark-visits-2";
  const OLD_KEY = "landmark-visits";
  const BROKEN_KEY = "landmark-visits-broken";
  const VERSION = 2;
  const MEMO_MAX = 1000;         // 1つの欄に書ける長さ
  const PLACE_MEMO_MAX = 10000;  // 場所全体のメモ。消した訪問のメモを足していくので、長めにとる
  let visits = load();

  function isDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
  }

  // 重なりをなくして並べ直す。日付もメモもなければ null
  function tidy({ dates, onsite = [], memos = {}, memo = "" }) {
    if (!dates.length && !memo) return null;
    const sorted = [...new Set(dates)].sort();
    return {
      dates: sorted,
      onsite: sorted.filter((d) => onsite.includes(d)),
      memos: Object.fromEntries(sorted.filter((d) => memos[d]).map((d) => [d, memos[d].slice(0, MEMO_MAX)])),
      memo: memo.slice(0, PLACE_MEMO_MAX),
    };
  }

  // 訪問が1日だけなら、その日。そうでなければ null
  function onlyDate(target, id) {
    const dates = target[id] ? target[id].dates : [];
    return dates.length === 1 ? dates[0] : null;
  }

  const joinMemo = (a, b) => (a && b ? `${a}\n${b}` : a || b);

  // 形式がおかしければ例外を投げる
  function check(data) {
    if (!data || ![1, VERSION].includes(data.version)) throw new Error("version");
    if (!data.visits || typeof data.visits !== "object" || Array.isArray(data.visits)) throw new Error("visits");
    const result = {};
    for (const [id, v] of Object.entries(data.visits)) {
      if (!/^\d{2}-\d{2,}$/.test(id) || !v || !Array.isArray(v.dates) || !v.dates.every(isDate)) throw new Error("visit");
      if (v.memo !== undefined && typeof v.memo !== "string") throw new Error("memo");
      if (v.onsite !== undefined && !Array.isArray(v.onsite)) throw new Error("onsite");
      if (v.memos !== undefined && (!v.memos || typeof v.memos !== "object" || !Object.values(v.memos).every((m) => typeof m === "string"))) throw new Error("memos");
      const record = tidy(v);
      if (!record) continue;
      const only = record.dates.length === 1 && record.dates[0];
      result[id] = data.version === 1 && only && record.memo
        ? { ...record, memos: { [only]: record.memo.slice(0, MEMO_MAX) }, memo: "" }
        : record;
    }
    return result;
  }

  function load() {
    const current = localStorage.getItem(KEY);
    const text = current || localStorage.getItem(OLD_KEY);
    if (!text) return {};
    try {
      const loaded = check(JSON.parse(text));
      if (!current) {
        // 保存できなくても、次に記録したときにまた保存する
        try { localStorage.setItem(KEY, serialize(loaded)); } catch (e) { /* 容量不足 */ }
      }
      return loaded;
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
    return v
      ? { dates: [...v.dates], onsite: [...v.onsite], memos: { ...v.memos }, memo: v.memo }
      : { dates: [], onsite: [], memos: {}, memo: "" };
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
    onlyDate,
    get,
    put: set, // 「元に戻す」のときに、前の記録をまるごと戻す
    isVisited: (id) => Boolean(visits[id] && visits[id].dates.length),
    isOnsite: (id) => Boolean(visits[id] && visits[id].onsite.length),
    count: (target = visits) => Object.values(target).filter((v) => v.dates.length).length,
    isEmpty: () => Object.keys(visits).length === 0,
    addDate(id, date, onsite = false) {
      const v = get(id);
      return set(id, { ...v, dates: [...v.dates, date], onsite: onsite ? [...v.onsite, date] : v.onsite });
    },
    // その日のメモは捨てずに、場所全体のメモに足す
    removeDate(id, date) {
      const v = get(id);
      return set(id, { ...v, dates: v.dates.filter((d) => d !== date), memo: joinMemo(v.memo, v.memos[date]) || "" });
    },
    changeDate(id, from, to) {
      const v = get(id);
      return set(id, { ...v, dates: v.dates.map((d) => (d === from ? to : d)), memos: { ...v.memos, [to]: v.memos[from] } });
    },
    // date が空なら、場所全体のメモ
    setMemo(id, date, memo) {
      const v = get(id);
      return set(id, date ? { ...v, memos: { ...v.memos, [date]: memo } } : { ...v, memo });
    },
    // 場所全体のメモを、その日のメモに足したもの。長すぎて入らなければ null
    joinedMemo(id, date) {
      const v = get(id);
      const memo = joinMemo(v.memos[date], v.memo);
      return memo.length <= MEMO_MAX ? memo : null;
    },
    moveMemo(id, date, memo) {
      const v = get(id);
      return set(id, { ...v, memos: { ...v.memos, [date]: memo }, memo: "" });
    },
    exportText: () => serialize(visits, { app: "landmark-visits", exportedAt: new Date().toISOString() }),
    check,
    all: () => visits,
    replaceAll: (next) => commit(next),
    reload() { visits = load(); },
    KEY,
  };
})();
