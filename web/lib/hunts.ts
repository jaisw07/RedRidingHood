/** Recent live hunts, kept in localStorage so leaving a job page never loses the way back. */
export interface SavedHunt {
  id: string;
  url: string;
  at: number; // ms since epoch, when started or last opened
}

const KEY = "rrh-hunts";
const MAX = 8;

export function loadHunts(): SavedHunt[] {
  try {
    const xs = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(xs) ? xs.filter((h) => h && typeof h.id === "string" && typeof h.url === "string") : [];
  } catch {
    return [];
  }
}

export function saveHunt(id: string, url: string | undefined) {
  const old = loadHunts();
  const prev = old.find((h) => h.id === id);
  const hunt = { id, url: url || prev?.url || "", at: Date.now() };
  const next = [hunt, ...old.filter((h) => h.id !== id)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: the list is a nicety */
  }
}

export function forgetHunt(id: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(loadHunts().filter((h) => h.id !== id)));
  } catch {
    /* ignore */
  }
}
