// Local journal of serializable intents and checkpoints over IndexedDB.
//
// Every record is stored as { version, value }. A commit succeeds only when the
// stored version equals `expected` (0 creates a missing record) and `current()`
// still permits the write at the moment of the transaction. Nothing here leaves
// the origin: no network, no deletion, no automatic cleanup.

const PREFIX = 'nova-ui-intents:';
const STORE = 'journal';
function isKey(key) {
  return typeof key === 'string' && key.length > 0;
}

// A record that exists always carries this version; the next one stays a safe integer.
function isStoredVersion(version) {
  return Number.isSafeInteger(version) && version >= 1;
}

function isExpected(expected) {
  return expected === 0 || (isStoredVersion(expected) && expected < Number.MAX_SAFE_INTEGER);
}

function isRecordObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function openIntentJournal(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('journal name must be a non-empty string');
  }

  const indexedDB = globalThis.indexedDB;
  if (!indexedDB) {
    throw new Error('IndexedDB is not available');
  }

  let db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(`${PREFIX}${name}`);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('cannot open journal'));
  });

  function fail(message) {
    return Promise.reject(new Error(message));
  }

  // A stored record with a broken version is corruption: it is never treated as missing.
  function storedVersion(record) {
    if (record === undefined) {
      return 0;
    }
    if (!isStoredVersion(record.version)) {
      throw new Error('stored record has an invalid version');
    }
    return record.version;
  }

  function read(key) {
    if (!isKey(key)) {
      return Promise.reject(new TypeError('key must be a non-empty string'));
    }
    if (!db) {
      return fail('journal is closed');
    }

    return new Promise((resolve, reject) => {
      // Synchronous exceptions inside this body reject by themselves.
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(key);
      tx.oncomplete = () => {
        try {
          const record = request.result;
          storedVersion(record);
          resolve(record ?? null);
        } catch (error) {
          reject(error);
        }
      };
      tx.onabort = () => reject(tx.error ?? new Error('read aborted'));
    });
  }

  function commit(key, expected, value, current = () => true) {
    if (!isKey(key)) {
      return Promise.reject(new TypeError('key must be a non-empty string'));
    }
    if (!isExpected(expected)) {
      return Promise.reject(new TypeError('expected must be 0 or a safe integer below Number.MAX_SAFE_INTEGER'));
    }
    if (!isRecordObject(value)) {
      return Promise.reject(new TypeError('value must be a non-null object that is not an array'));
    }
    if (typeof current !== 'function') {
      return Promise.reject(new TypeError('current must be a function'));
    }
    // The closed check precedes the clone so a closed journal never reads the caller's value.
    if (!db) {
      return fail('journal is closed');
    }

    let copy;
    try {
      copy = structuredClone(value);
    } catch (error) {
      return Promise.reject(error);
    }

    return new Promise((resolve, reject) => {
      // Success is decided by the transaction completion, never by put.onsuccess.
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error ?? new Error('commit aborted'));

      const request = store.get(key);
      request.onsuccess = () => {
        let version;
        try {
          version = storedVersion(request.result);
        } catch (error) {
          tx.abort();
          reject(error);
          return;
        }
        if (version !== expected) {
          resolve(false);
          return;
        }
        let allowed;
        try {
          allowed = current() === true;
          if (allowed) {
            store.put({ version: version + 1, value: copy }, key);
          }
        } catch (error) {
          tx.abort();
          reject(error);
          return;
        }
        if (!allowed) {
          resolve(false);
        }
      };
    });
  }

  function close() {
    if (db) {
      db.close();
      db = null;
    }
  }

  return Object.freeze({ read, commit, close });
}
