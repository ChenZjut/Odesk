// Caller supplies the verified deployment identity. Storage is already scoped to the page origin.
// A remembered lookup ID is only a form suggestion, never an authenticated peer.
export function recentDevices(storage, realm, pin) {
  if (!["builtin", "hosted"].includes(realm) || typeof pin !== "string" ||
      !/^[a-f0-9]{64}$/.test(pin) || /^0+$/.test(pin)) throw new TypeError("invalid service");
  const key = "odesk.v1.recent." + realm + "." + pin;
  function clean(data) {
    if (!Array.isArray(data)) return [];
    const seen = new Map();
    for (const row of data) {
      if (typeof row?.id !== "string" || !/^[0-9]{9}$/.test(row.id) ||
          !Number.isSafeInteger(row.last) || row.last <= 0) continue;
      if (row.last > (seen.get(row.id) ?? 0)) seen.set(row.id, row.last);
    }
    return Array.from(seen, ([id, last]) => ({id, last})).sort((a,b) => b.last - a.last).slice(0,5);
  }
  function read(name) {
    try { return clean(JSON.parse(storage.getItem(name))); } catch { return []; }
  }
  function list() { return read(key); }
  function write(rows) {
    try { storage.setItem(key, JSON.stringify(clean(rows))); return true; } catch { return false; }
  }
  return Object.freeze({
    list,
    record(id, last, {remember, temporary} = {}) {
      if (remember !== true || temporary !== false || !clean([{id, last}]).length) return false;
      const old = list();
      if (old.some(item => item.id === id && item.last >= last) ||
          (old.length === 5 && old[4].last > last)) return false;
      return write([{id, last}, ...old]);
    },
    // 0.4 stored no deployment identity. Require review of each selected ID.
    legacy() { return read("odesk.recent"); },
    adopt(id, confirmed) {
      const row = read("odesk.recent").find(item => item.id === id);
      const old = list();
      if (confirmed !== true || !row || old.some(item => item.id === id) || old.length >= 5) return false;
      return write([...old, row]);
    },
    clear() {
      try { storage.removeItem(key); return true; } catch { return false; }
    },
  });
}
