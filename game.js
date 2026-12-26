/*
  旅人レベルと称号バッジの計算（画面と保存には触らない）

  数えるのは、現地で記録した訪問だけ。
  点も称号も保存せず、毎回記録から計算する。記録を消したり戻したりすれば、自動で合う。

  テーマの場所を足すときは、THEMES に ID を足す（data.js の ID と同じもの）。
*/
const Game = (() => {
  const POINT_NEW = 10;    // 初めての場所
  const POINT_PREF = 10;   // その県で初めての場所なら、さらに足す
  const POINT_AGAIN = 2;   // 同じ場所を別の日にもう一度

  // [必要な点, 名前]
  const LEVELS = [
    [0, "見習い旅人"], [20, "駆け出し旅人"], [40, "散歩好き"], [70, "週末の旅人"], [110, "町歩きの達者"],
    [160, "街道の旅人"], [230, "峠越えの旅人"], [320, "風まかせの旅人"], [430, "港めぐりの旅人"], [560, "諸国の旅人"],
    [720, "寄り道の名人"], [920, "名所案内人"], [1170, "健脚の旅人"], [1470, "絵地図描き"], [1820, "旅の語り部"],
    [2250, "旅の匠"], [2800, "諸国漫遊の達人"], [3500, "旅の名人"], [4300, "旅の仙人"], [5200, "名所の達人"],
  ].map(([from, name], i) => ({ no: i + 1, name, from }));

  // [名前, 最初の県番号, 最後の県番号]
  const REGIONS = [
    ["北海道・東北", 1, 7], ["関東", 8, 14], ["中部", 15, 23], ["近畿", 24, 30],
    ["中国", 31, 35], ["四国", 36, 39], ["九州・沖縄", 40, 47],
  ];

  // [見出し, 称号に使う短い名前, 場所のID]
  const THEMES = [
    ["城", "城", "01-02 02-01 03-07 04-03 05-06 06-08 07-01 11-07 14-10 15-04 15-05 17-02 18-05 20-02 20-09 20-11 21-03 21-04 22-04 22-10 23-01 23-04 23-07 24-07 24-14 25-01 26-06 27-01 27-11 28-01 28-06 30-06 32-02 33-02 33-04 33-08 34-05 35-06 37-03 38-02 38-03 38-04 39-01 40-08 41-02 41-08 42-10 43-01 44-08 45-07 47-01 47-09"],
    ["神社", "神社", "04-05 04-08 06-05 08-04 08-08 09-01 11-02 11-05 11-06 12-08 13-04 14-01 14-08 15-03 17-10 18-06 18-08 19-06 20-04 20-05 22-01 22-03 22-05 23-02 24-01 24-02 24-03 25-05 25-07 26-04 26-05 27-07 28-12 29-02 29-09 30-03 30-04 30-05 31-05 32-01 32-05 33-06 34-03 35-05 35-07 35-09 35-10 37-01 40-01 40-04 40-09 40-10 41-04 41-06 43-09 44-03 45-02 45-03 45-04 45-05 46-04"],
    ["寺", "寺", "03-01 03-02 04-01 04-02 06-01 07-05 08-06 10-08 12-02 13-03 14-02 14-04 16-05 16-06 17-05 17-09 18-02 20-01 21-14 22-06 23-08 23-18 23-20 25-02 25-06 25-08 26-01 26-02 26-03 26-08 26-10 26-11 26-12 27-06 29-01 29-03 29-04 29-05 29-07 29-10 29-11 30-01 30-02 31-02 31-03 34-08 34-11 35-08 36-06 37-08"],
    ["温泉", "温泉", "01-10 05-03 06-02 06-07 10-01 10-03 21-05 28-04 28-07 32-07 38-01 41-07 42-09 43-05 44-01 46-08"],
    ["滝と渓谷", "滝と渓谷", "02-02 03-03 03-04 04-06 04-10 08-03 09-02 09-10 10-05 11-04 12-06 12-12 15-02 19-05 20-08 21-08 21-11 22-08 22-09 23-06 24-08 27-12 30-04 34-12 36-04 37-06 39-08 43-10 45-01 46-06"],
    ["岬と灯台", "岬と灯台", "01-15 05-04 12-03 12-11 22-17 23-09 23-23 32-06 39-05 39-06 45-06 46-09 47-10"],
    ["動物園と水族館", "いきもの", "01-06 06-04 07-06 08-07 12-05 15-07 20-10 21-15 23-03 23-16 23-21 24-04 27-05 30-07 44-06 47-03"],
    ["古い町並み", "町並み", "05-01 07-02 11-01 12-07 16-03 16-04 17-04 20-06 20-07 21-01 21-02 21-07 21-12 21-13 23-19 24-13 26-14 26-15 28-11 31-07 33-03 33-07 34-09 36-08 47-12"],
    ["橋", "橋", "10-07 15-10 20-03 22-07 22-09 22-13 22-16 23-12 26-09 28-05 29-12 35-01 35-02 36-03 39-03 39-04 42-04 43-07 44-05 47-04"],
  ].map(([label, short, ids]) => ({ label, short, ids: ids.split(" ") }));

  // 県ごとの称号。段階1〜4の順
  const PREF_TITLES = ["の旅人", "通", "案内人", "マスター"];
  const prefNeeds = (total) => [1, 3, Math.ceil(total / 2), total];
  const prefHow = (name, needs, i) => `${name}で${i === 3 ? "すべて" : `${needs[i]}か所`}`;

  // 段階のあるバッジ1行分。steps は [必要な数, 称号]
  function ladder(group, label, unit, have, steps) {
    return { group, label, unit, have, steps: steps.map(([need, name]) => ({ need, name, done: have >= need })) };
  }

  // prefs は app.js の PREFS、onsiteOf(id) はその場所を現地で記録した日の一覧
  function evaluate(prefs, onsiteOf) {
    const visited = new Set();
    const perDay = new Map(); // 日付 → その日に訪ねた場所の数
    let points = 0;
    let mostDays = 0;
    const prefResults = prefs.map((pref) => {
      let have = 0;
      for (const { id } of pref.places) {
        const dates = onsiteOf(id);
        if (!dates.length) continue;
        have += 1;
        visited.add(id);
        points += POINT_NEW + (dates.length - 1) * POINT_AGAIN;
        mostDays = Math.max(mostDays, dates.length);
        for (const date of dates) perDay.set(date, (perDay.get(date) || 0) + 1);
      }
      if (have) points += POINT_PREF;
      const total = pref.places.length;
      const needs = prefNeeds(total);
      return { code: pref.code, name: pref.name, shortName: pref.shortName, have, total, needs, step: needs.filter((n) => have >= n).length };
    });

    const total = prefs.reduce((sum, p) => sum + p.places.length, 0);
    const visitedPrefs = prefResults.filter((p) => p.have).length;
    const months = new Set([...perDay.keys()].map((date) => Number(date.slice(5, 7))));
    const seasons = new Set([...months].map((m) => Math.floor((m % 12) / 3))); // 12〜2月が冬
    const ladders = [
      ladder("場所の数", "訪ねた場所", "か所", visited.size, [
        [1, "はじめの一歩"],
        ...[3, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 400].filter((n) => n < total).map((n) => [n, `${n}か所めぐり`]),
        [total, "全名所制覇"],
      ]),
      ladder("都道府県の数", "訪ねた都道府県", "都道府県", visitedPrefs, [
        ...[3, 5, 10, 15, 20, 30, 40].map((n) => [n, `${n}都道府県めぐり`]),
        [prefs.length, "全国制覇"],
      ]),
      ...REGIONS.map(([name, first, last]) => {
        const inside = prefResults.filter((p) => Number(p.code) >= first && Number(p.code) <= last);
        return ladder("地方めぐり", name, "都道府県", inside.filter((p) => p.have).length,
          [[Math.ceil(inside.length / 2), `${name}の旅人`], [inside.length, `${name}制覇`]]);
      }),
      ...THEMES.map(({ label, short, ids }) => ladder("テーマ", label, "か所", ids.filter((id) => visited.has(id)).length,
        [[1, `${short}めぐり入門`], [3, `${short}好き`], [5, `${short}通`], [10, `${short}博士`]])),
      ladder("旅のしかた", "1日に訪ねた場所", "か所", Math.max(0, ...perDay.values()), [[3, "はしご旅"], [5, "健脚の一日"]]),
      ladder("旅のしかた", "同じ場所を訪ねた日", "日", mostDays, [[3, "なじみの場所"], [10, "心のふるさと"]]),
      ladder("旅のしかた", "現地で記録した日", "日", perDay.size, [[10, "旅慣れた人"], [30, "旅がくらし"], [100, "百日の旅"]]),
      ladder("旅のしかた", "旅をした季節", "季節", seasons.size, [[4, "四季の旅人"]]),
      ladder("旅のしかた", "旅をした月", "か月", months.size, [[12, "十二か月の旅人"]]),
    ];

    const level = LEVELS.filter((l) => points >= l.from).pop();
    return { points, level, next: LEVELS[level.no] || null, ladders, prefs: prefResults };
  }

  // 前と比べて新しく得たもの。レベルが先
  function gained(before, after) {
    const list = [];
    if (after.level.no > before.level.no) list.push({ name: `Lv.${after.level.no} ${after.level.name}`, how: `${after.points}点` });
    after.ladders.forEach((l, i) => l.steps.forEach((s, j) => {
      if (s.done && !before.ladders[i].steps[j].done) list.push({ name: s.name, how: `${l.label} ${s.need}${l.unit}` });
    }));
    after.prefs.forEach((p, i) => {
      for (let step = before.prefs[i].step; step < p.step; step += 1) {
        list.push({ name: p.shortName + PREF_TITLES[step], how: prefHow(p.name, p.needs, step) });
      }
    });
    return list;
  }

  // もう少しで取れる称号。進み具合の大きい順
  function nearest(result, count) {
    const list = [];
    for (const l of result.ladders) {
      const next = l.steps.find((s) => !s.done);
      if (next && l.have) list.push({ name: next.name, how: `${l.label} ${next.need}${l.unit}`, have: l.have, need: next.need });
    }
    for (const p of result.prefs) {
      if (p.have && p.step < 4) {
        list.push({ name: p.shortName + PREF_TITLES[p.step], how: prefHow(p.name, p.needs, p.step), have: p.have, need: p.needs[p.step] });
      }
    }
    return list.sort((a, b) => b.have / b.need - a.have / a.need || (a.need - a.have) - (b.need - b.have)).slice(0, count);
  }

  const prefTitle = (p) => (p.step ? p.shortName + PREF_TITLES[p.step - 1] : "");

  return { THEMES, evaluate, gained, nearest, prefTitle };
})();
