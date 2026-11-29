const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto"),
  Module = require("node:module");
const { DatabaseSync } = require("node:sqlite");
const load = require("./load-tsx.cjs");
module.exports = function createHost() {
  const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), "whisper-local-test-")
    ),
    secret = new Map(),
    kv = new Map(),
    handles = new Set();
  let online = false,
    downloads = 0,
    concurrent = 0,
    peak = 0;
  const file = (p) => p.replace(/^file:\/\//, "");
  const FS = {
    documentDirectory: `file://${directory}/documents/`,
    getFreeDiskStorageAsync: async () => 10 * 1024 ** 3,
    makeDirectoryAsync: async (uri) =>
      fs.promises.mkdir(file(uri), { recursive: true }),
    getInfoAsync: async (uri, opts) => {
      try {
        const stat = await fs.promises.stat(file(uri));
        return {
          exists: true,
          isDirectory: stat.isDirectory(),
          size: stat.size,
          md5: opts?.md5
            ? crypto
                .createHash("md5")
                .update(await fs.promises.readFile(file(uri)))
                .digest("hex")
            : undefined,
        };
      } catch {
        return { exists: false };
      }
    },
    copyAsync: async ({ from, to }) =>
      fs.promises.copyFile(file(from), file(to)),
    moveAsync: async ({ from, to }) => fs.promises.rename(file(from), file(to)),
    deleteAsync: async (uri) => fs.promises.rm(file(uri), { force: true }),
    readDirectoryAsync: async (uri) => fs.promises.readdir(file(uri)),
    createDownloadResumable: (url, uri, _options, progress) => {
      let cancelled = false;
      return {
        cancelAsync: async () => {
          cancelled = true;
        },
        downloadAsync: async () => {
          downloads++;
          concurrent++;
          peak = Math.max(peak, concurrent);
          try {
            await new Promise((r) => setTimeout(r, 8));
            if (cancelled) throw new Error("cancelled");
            const data = Buffer.from(`download:${url}`);
            await fs.promises.writeFile(file(uri), data);
            progress?.({
              totalBytesWritten: data.length,
              totalBytesExpectedToWrite: data.length,
            });
            return { uri, status: 200 };
          } finally {
            concurrent--;
          }
        },
      };
    },
  };
  const secure = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    getItemAsync: async (key) => secret.get(key) ?? null,
    setItemAsync: async (key, value) => {
      secret.set(key, value);
    },
    deleteItemAsync: async (key) => {
      secret.delete(key);
    },
  };
  const sqlite = {
    openDatabaseAsync: async (name) => {
      const p = path.join(directory, name),
        sql = new DatabaseSync(p);
      let closed = false;
      const db = {
        databasePath: p,
        execAsync: async (text) => {
          if (/PRAGMA key/.test(text)) {
            const key = /x'([a-f0-9]+)'/.exec(text);
            if (!key || key[1].length !== 64) throw new Error("key missing");
            text = text.replace(/PRAGMA key[^;]+;/, "");
          }
          sql.exec(text);
        },
        runAsync: async (text, params = []) => sql.prepare(text).run(...params),
        getAllAsync: async (text, params = []) =>
          sql.prepare(text).all(...params),
        getFirstAsync: async (text, params = []) =>
          text === "PRAGMA cipher_version"
            ? { cipher_version: "host-test-intercept-only" }
            : sql.prepare(text).get(...params) ?? null,
        withTransactionAsync: async (task) => {
          sql.exec("BEGIN IMMEDIATE");
          try {
            await task();
            sql.exec("COMMIT");
          } catch (e) {
            sql.exec("ROLLBACK");
            throw e;
          }
        },
        closeAsync: async () => {
          if (!closed) {
            closed = true;
            sql.close();
            handles.delete(db);
          }
        },
      };
      handles.add(db);
      return db;
    },
  };
  const network = {
    isOnline: () => online,
    isTransportError: (error) =>
      /network|offline|fetch|timeout/i.test(String(error?.message ?? error)),
    beginSync() {},
    endSync() {},
    onForeground: () => () => {},
    onReconnect: () => () => {},
    checkConnectionNow: async () => online,
    reportUnreachable() {
      online = false;
    },
  };
  const storage = {
    kvGet: (key) => kv.get(key) ?? null,
    kvSet: (key, value) => kv.set(key, value),
    kvGetAsync: async (key) => kv.get(key) ?? null,
  };
  const mocks = {
    "expo-sqlite": sqlite,
    "expo-secure-store": secure,
    "expo-crypto": {
      getRandomBytesAsync: async (n) => crypto.randomBytes(n),
      CryptoDigestAlgorithm: { SHA256: "sha256" },
      digestStringAsync: async (_kind, value) =>
        crypto.createHash("sha256").update(value).digest("hex"),
    },
    "expo-file-system/legacy": FS,
    "expo-network": {
      getNetworkStateAsync: async () => ({
        type: "WIFI",
        isConnected: online,
        isInternetReachable: online,
      }),
      NetworkStateType: { WIFI: "WIFI" },
    },
    "react-native": {
      AppState: {
        currentState: "active",
        addEventListener: () => ({ remove() {} }),
      },
    },
    "../net": network,
    "./net": network,
    "../storage": storage,
    "./storage": storage,
  };
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    return Object.hasOwn(mocks, request)
      ? mocks[request]
      : original.call(this, request, parent, isMain);
  };
  const root = path.resolve(__dirname, "../..");
  return {
    directory,
    secret,
    kv,
    FS,
    sqlite,
    network,
    mocks,
    load: (relative) => load(path.join(root, relative), mocks),
    setOnline: (value) => {
      online = value;
    },
    get downloads() {
      return downloads;
    },
    get peakDownloads() {
      return peak;
    },
    async close() {
      for (const h of [...handles]) await h.closeAsync();
      Module._load = original;
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
};
