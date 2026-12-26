/*
  写真の保存（スマホの中の IndexedDB だけを使う）

  1枚ごとに { id, place, date, addedAt, data } を保存する。data は縮小したJPEG。
  date はどの日の訪問の写真か。null か、その日の訪問の記録がなければ、場所全体の写真とみなす。
  date がない写真は、訪問ごとに分ける前に付けたもの（fillDates で日付を入れる）。
  縮小するときに、元の写真に入っている撮影場所などの情報は取り除かれる。
*/
const Photos = (() => {
  const DB_NAME = "landmark-photos";
  const STORE = "photos";
  const MAX_EDGE = 1600;   // 長い辺の大きさ（px）
  const QUALITY = 0.82;
  const LIMIT = 10;        // 1回の訪問に付けられる枚数
  const DATED_KEY = "landmark-photos-dated"; // fillDates が終わったしるし
  const counts = new Map(); // 場所ごとの枚数。一覧をすぐ出せるように覚えておく

  const opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true }).createIndex("place", "place");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  // 途中で失敗したら、その操作はまるごと取り消される
  async function run(mode, work) {
    const db = await opening;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request && request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function countAll() {
    const found = new Map();
    await run("readonly", (store) => {
      const request = store.index("place").openKeyCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        found.set(cursor.key, (found.get(cursor.key) || 0) + 1);
        cursor.continue();
      };
    });
    counts.clear();
    for (const [place, n] of found) counts.set(place, n);
  }
  const ready = countAll();
  ready.catch(() => {});

  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      // decode() は画面が裏にあると待たされることがあるので、onload を使う
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("image"));
        image.src = url;
      });
      const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
      canvas.width = canvas.height = 0; // メモリーをすぐ空ける
      if (!blob) throw new Error("encode");
      return blob.arrayBuffer();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function put(photo) {
    const id = await run("readwrite", (store) => store.put(photo));
    await countAll();
    return id;
  }

  function setDate(ids, date) {
    return run("readwrite", (store) => {
      for (const id of ids) {
        const request = store.get(id);
        request.onsuccess = () => { if (request.result) store.put({ ...request.result, date }); };
      }
    });
  }

  // 前からある写真に日付を入れる。途中で止まっても、次に開いたときに続きから行う
  async function fillDates(dateOf) {
    if (localStorage.getItem(DATED_KEY)) return false;
    for (const id of await run("readonly", (store) => store.getAllKeys())) {
      await run("readwrite", (store) => {
        const request = store.get(id);
        request.onsuccess = () => {
          const photo = request.result;
          if (photo && photo.date === undefined) store.put({ ...photo, date: dateOf(photo.place) });
        };
      });
    }
    localStorage.setItem(DATED_KEY, "1");
    return true;
  }

  function toBase64(data) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([data]));
    });
  }

  // 書き出したファイルの写真を確かめて、保存できる形に戻す。おかしければ例外を投げる
  // 前の形のファイルには日付がないので、dateOf で決める
  function decode(list, dateOf) {
    if (!Array.isArray(list)) throw new Error("photos");
    return list.map((p) => {
      if (!p || !/^\d{2}-\d{2,}$/.test(p.place) || typeof p.addedAt !== "number" || typeof p.data !== "string") throw new Error("photo");
      const date = p.date === undefined ? dateOf(p.place) : p.date;
      if (date !== null && !Store.isDate(date)) throw new Error("photo date");
      const data = Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0));
      if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error("not jpeg");
      return { place: p.place, date, addedAt: p.addedAt, data: data.buffer };
    });
  }

  return {
    LIMIT,
    ready,
    shrink,
    count: (place) => counts.get(place) || 0,
    total: () => [...counts.values()].reduce((a, b) => a + b, 0),
    list: (place) => run("readonly", (store) => store.index("place").getAll(place)),
    add: (place, date, data) => put({ place, date, addedAt: Date.now(), data }),
    setDate,
    fillDates,
    restore: put,
    async remove(id) {
      await run("readwrite", (store) => store.delete(id));
      await countAll();
    },
    // 写真が多くても一度に全部を読み込まないよう、1枚ずつ文字にして返す
    async exportParts() {
      const keys = await run("readonly", (store) => store.getAllKeys());
      const parts = [];
      for (const key of keys) {
        const p = await run("readonly", (store) => store.get(key));
        const text = JSON.stringify({ place: p.place, date: p.date, addedAt: p.addedAt, data: await toBase64(p.data) });
        parts.push(new Blob([parts.length ? "," : "", text]));
      }
      return parts;
    },
    decode,
    async replaceAll(list) {
      await run("readwrite", (store) => {
        store.clear();
        for (const p of list) store.add(p);
      });
      await countAll();
    },
  };
})();
