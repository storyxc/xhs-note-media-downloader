/**
 * 模拟浏览器 IndexedDB 的异步提交边界，供不具备该 API 的 Node.js 测试使用。
 * @returns {{values: Map, failOpen: boolean, failCommit: boolean}} 可设置存储异常的测试状态。
 */
export function installIndexedDB() {
  const state = { values: new Map(), failOpen: false, failCommit: false };
  let initialized = false;
  globalThis.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        if (state.failOpen) {
          request.error = new Error('模拟数据库不可用');
          request.onerror?.();
          return;
        }
        request.result = {
          createObjectStore() {},
          close() {},
          transaction() {
            const transaction = {};
            transaction.objectStore = () => ({
              get(key) { return operation(() => state.values.get(key)); },
              put(value, key) { return operation(() => state.values.set(key, value)); },
              delete(key) { return operation(() => state.values.delete(key)); },
            });
            function operation(apply) {
              const result = {};
              queueMicrotask(() => {
                if (state.failCommit) {
                  transaction.error = new Error('模拟事务未提交');
                  transaction.onabort?.();
                  return;
                }
                result.result = apply();
                result.onsuccess?.();
                transaction.oncomplete?.();
              });
              return result;
            }
            return transaction;
          },
        };
        if (!initialized) {
          initialized = true;
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });
      return request;
    },
  };
  return state;
}
