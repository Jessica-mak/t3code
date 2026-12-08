export type NotificationSoundKind =
  | "completion"
  | "input"
  | "failed"
  | "prChecksFailed"
  | "prMerged"
  | "prReview"
  | "qaResults";

export interface StoredNotificationSound {
  readonly name: string;
  readonly audio: Blob;
}

const storeName = "sounds";
const cached = new Map<NotificationSoundKind, Promise<StoredNotificationSound | null>>();

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("t3-notification-sounds", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function accessSound<A>(
  mode: IDBTransactionMode,
  access: (store: IDBObjectStore) => Pick<IDBRequest<A>, "result">,
): Promise<A> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = access(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function readNotificationSound(kind: NotificationSoundKind) {
  let sound = cached.get(kind);
  if (!sound) {
    sound = accessSound("readonly", (store) => store.get(kind)).then(
      (stored: StoredNotificationSound | undefined) => stored ?? null,
      () => null,
    );
    cached.set(kind, sound);
  }
  return sound;
}

export async function writeNotificationSound(
  kind: NotificationSoundKind,
  sound: StoredNotificationSound | null,
): Promise<boolean> {
  const saved = await accessSound<unknown>("readwrite", (store) =>
    sound ? store.put(sound, kind) : store.delete(kind),
  ).then(
    () => true,
    () => false,
  );
  cached.set(kind, Promise.resolve(saved ? sound : null));
  return saved;
}
