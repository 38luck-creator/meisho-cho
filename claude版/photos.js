/*
  写真（claude.ai版：見る専用）

  スマホ版で書き出したファイルの写真を claude.ai に置き、どの場所の写真かを自分専用の場所に覚えておく。
    data/users/<自分の番号>/lists/photos/<番号> → { place, date, addedAt, asset }
  date はどの日の訪問の写真か。null か、その日の訪問の記録がなければ、場所全体の写真とみなす。
  写真はスマホ版で縮小ずみで、撮影場所などの情報もそのときに取り除かれている。
*/
const Photos = (() => {
  let all = [];
  let assets = null;
  let rows = null;
  let state = "loading"; // loading / ready / off

  const key = (p) => `${p.place}/${p.addedAt}`; // 同じ写真かどうかの目印

  async function start(onChange) {
    const off = () => { state = "off"; onChange(); };
    try {
      const cloud = await Cloud;
      assets = cloud && (await window.claude.use("assets"));
      if (!assets) { off(); return; }
      rows = cloud.db.collection(`${cloud.root}/lists/photos`);
      rows.onSnapshot((snap) => {
        all = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
          .filter((p) => typeof p.asset === "string" && /^[\w-]+$/.test(p.asset) && typeof p.place === "string");
        if (!snap.metadata.fromCache) state = "ready";
        onChange();
      }, off);
    } catch (e) {
      off();
    }
  }

  // 書き出したファイルの写真を、保存できる形に戻す。おかしければ例外を投げる
  // 前の形のファイルには日付がないので、dateOf で決める
  function decode(list, dateOf) {
    if (!Array.isArray(list)) throw new Error("photos");
    return list.map((p) => {
      if (!p || !/^\d{2}-\d{2,}$/.test(p.place) || typeof p.addedAt !== "number" || typeof p.data !== "string") throw new Error("photo");
      const date = p.date === undefined ? dateOf(p.place) : p.date;
      if (date !== null && !Store.isDate(date)) throw new Error("photo date");
      const data = Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0));
      if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error("not jpeg");
      return { place: p.place, date, addedAt: p.addedAt, blob: new Blob([data], { type: "image/jpeg" }) };
    });
  }

  async function add({ place, date, addedAt, blob }) {
    const { id } = await retry(() => assets.upload(blob));
    try {
      await rows.add({ place, date, addedAt, asset: id });
    } catch (e) {
      assets.delete(id).catch(() => {});
      throw e;
    }
  }

  return {
    start,
    decode,
    state: () => state,
    url: (photo) => `/_blob/${photo.asset}`,
    count: (place) => all.filter((p) => p.place === place).length,
    total: () => all.length,
    list: (place) => all.filter((p) => p.place === place).sort((a, b) => a.addedAt - b.addedAt),
    // まだない写真だけを足す
    async addMissing(list, onProgress) {
      const have = new Set(all.map(key));
      const missing = list.filter((p) => !have.has(key(p)));
      for (const [i, photo] of missing.entries()) {
        onProgress(i + 1, missing.length);
        await add(photo);
      }
    },
    // 前からある写真の日付を、ファイルに合わせる
    async updateDates(list) {
      const dates = new Map(list.map((p) => [key(p), p.date]));
      for (const { id, place, date, addedAt, asset } of all) {
        const next = dates.get(key({ place, addedAt }));
        if (next === undefined || next === date) continue;
        await retry(() => rows.doc(id).set({ place, date: next, addedAt, asset }));
      }
    },
    // ファイルにない写真を消す
    async removeOthers(list) {
      const keep = new Set(list.map(key));
      for (const photo of all.filter((p) => !keep.has(key(p)))) {
        await retry(() => rows.doc(photo.id).delete());
        assets.delete(photo.asset).catch(() => {});
      }
    },
  };
})();
