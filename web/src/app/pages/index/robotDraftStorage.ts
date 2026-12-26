const DATABASE_NAME = "urdfstudio-native-drafts";
const STORE_NAME = "latest";

const openDatabase = (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
};

export const readDraft = async <T>(key: string): Promise<T | null> => {
  const database = await openDatabase();
  if (!database) return null;
  try {
    return await new Promise<T | null>((resolve) => {
      const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => resolve(null);
    });
  } finally {
    database.close();
  }
};

const updateDraft = async (key: string, draft: object | null): Promise<void> => {
  const database = await openDatabase();
  if (!database) throw new Error("Browser storage is unavailable.");
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      if (draft) store.put(draft, key);
      else store.delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

export const storeDraft = (key: string, draft: object) => updateDraft(key, draft);
export const clearDraft = (key: string) => updateDraft(key, null);
