import { isMatchSnapshot, type MatchSnapshot } from '@krikbuzz/shared';
interface SavedScore { snapshot: MatchSnapshot; cursor: number; receivedAt: string }
let database: Promise<IDBDatabase> | undefined;
function open() {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('krikbuzz-public', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('scorecard');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function loadScore(): Promise<SavedScore | null> {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const request = db.transaction('scorecard').objectStore('scorecard').get('demo');
      request.onsuccess = () => {
        const saved = request.result as SavedScore | undefined;
        resolve(saved && isMatchSnapshot(saved.snapshot) && saved.cursor === saved.snapshot.match.seq && Number.isSafeInteger(saved.cursor) && saved.cursor >= 0 &&
          Array.isArray(saved.snapshot.match.scorecards) && saved.snapshot.match.scorecards.length === 2 && Number.isFinite(Date.parse(saved.receivedAt)) ? saved : null);
      };
      request.onerror = () => reject(request.error);
    });
  } catch { return null; }
}
export async function saveScore(snapshot: MatchSnapshot, receivedAt: string) {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('scorecard', 'readwrite');
      tx.objectStore('scorecard').put({ snapshot, cursor: snapshot.match.seq, receivedAt } satisfies SavedScore, 'demo');
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
    });
  } catch { /* Score remains usable when browser storage is denied or full. */ }
}
