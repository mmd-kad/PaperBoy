var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// node_modules/unenv/dist/runtime/_internal/utils.mjs
// @__NO_SIDE_EFFECTS__
function createNotImplementedError(name) {
  return new Error(`[unenv] ${name} is not implemented yet!`);
}
__name(createNotImplementedError, "createNotImplementedError");
// @__NO_SIDE_EFFECTS__
function notImplemented(name) {
  const fn = /* @__PURE__ */ __name(() => {
    throw /* @__PURE__ */ createNotImplementedError(name);
  }, "fn");
  return Object.assign(fn, { __unenv__: true });
}
__name(notImplemented, "notImplemented");
// @__NO_SIDE_EFFECTS__
function notImplementedClass(name) {
  return class {
    __unenv__ = true;
    constructor() {
      throw new Error(`[unenv] ${name} is not implemented yet!`);
    }
  };
}
__name(notImplementedClass, "notImplementedClass");

// node_modules/unenv/dist/runtime/node/internal/perf_hooks/performance.mjs
var _timeOrigin = globalThis.performance?.timeOrigin ?? Date.now();
var _performanceNow = globalThis.performance?.now ? globalThis.performance.now.bind(globalThis.performance) : () => Date.now() - _timeOrigin;
var nodeTiming = {
  name: "node",
  entryType: "node",
  startTime: 0,
  duration: 0,
  nodeStart: 0,
  v8Start: 0,
  bootstrapComplete: 0,
  environment: 0,
  loopStart: 0,
  loopExit: 0,
  idleTime: 0,
  uvMetricsInfo: {
    loopCount: 0,
    events: 0,
    eventsWaiting: 0
  },
  detail: void 0,
  toJSON() {
    return this;
  }
};
var PerformanceEntry = class {
  static {
    __name(this, "PerformanceEntry");
  }
  __unenv__ = true;
  detail;
  entryType = "event";
  name;
  startTime;
  constructor(name, options) {
    this.name = name;
    this.startTime = options?.startTime || _performanceNow();
    this.detail = options?.detail;
  }
  get duration() {
    return _performanceNow() - this.startTime;
  }
  toJSON() {
    return {
      name: this.name,
      entryType: this.entryType,
      startTime: this.startTime,
      duration: this.duration,
      detail: this.detail
    };
  }
};
var PerformanceMark = class PerformanceMark2 extends PerformanceEntry {
  static {
    __name(this, "PerformanceMark");
  }
  entryType = "mark";
  constructor() {
    super(...arguments);
  }
  get duration() {
    return 0;
  }
};
var PerformanceMeasure = class extends PerformanceEntry {
  static {
    __name(this, "PerformanceMeasure");
  }
  entryType = "measure";
};
var PerformanceResourceTiming = class extends PerformanceEntry {
  static {
    __name(this, "PerformanceResourceTiming");
  }
  entryType = "resource";
  serverTiming = [];
  connectEnd = 0;
  connectStart = 0;
  decodedBodySize = 0;
  domainLookupEnd = 0;
  domainLookupStart = 0;
  encodedBodySize = 0;
  fetchStart = 0;
  initiatorType = "";
  name = "";
  nextHopProtocol = "";
  redirectEnd = 0;
  redirectStart = 0;
  requestStart = 0;
  responseEnd = 0;
  responseStart = 0;
  secureConnectionStart = 0;
  startTime = 0;
  transferSize = 0;
  workerStart = 0;
  responseStatus = 0;
};
var PerformanceObserverEntryList = class {
  static {
    __name(this, "PerformanceObserverEntryList");
  }
  __unenv__ = true;
  getEntries() {
    return [];
  }
  getEntriesByName(_name, _type) {
    return [];
  }
  getEntriesByType(type) {
    return [];
  }
};
var Performance = class {
  static {
    __name(this, "Performance");
  }
  __unenv__ = true;
  timeOrigin = _timeOrigin;
  eventCounts = /* @__PURE__ */ new Map();
  _entries = [];
  _resourceTimingBufferSize = 0;
  navigation = void 0;
  timing = void 0;
  timerify(_fn, _options) {
    throw createNotImplementedError("Performance.timerify");
  }
  get nodeTiming() {
    return nodeTiming;
  }
  eventLoopUtilization() {
    return {};
  }
  markResourceTiming() {
    return new PerformanceResourceTiming("");
  }
  onresourcetimingbufferfull = null;
  now() {
    if (this.timeOrigin === _timeOrigin) {
      return _performanceNow();
    }
    return Date.now() - this.timeOrigin;
  }
  clearMarks(markName) {
    this._entries = markName ? this._entries.filter((e) => e.name !== markName) : this._entries.filter((e) => e.entryType !== "mark");
  }
  clearMeasures(measureName) {
    this._entries = measureName ? this._entries.filter((e) => e.name !== measureName) : this._entries.filter((e) => e.entryType !== "measure");
  }
  clearResourceTimings() {
    this._entries = this._entries.filter((e) => e.entryType !== "resource" || e.entryType !== "navigation");
  }
  getEntries() {
    return this._entries;
  }
  getEntriesByName(name, type) {
    return this._entries.filter((e) => e.name === name && (!type || e.entryType === type));
  }
  getEntriesByType(type) {
    return this._entries.filter((e) => e.entryType === type);
  }
  mark(name, options) {
    const entry = new PerformanceMark(name, options);
    this._entries.push(entry);
    return entry;
  }
  measure(measureName, startOrMeasureOptions, endMark) {
    let start;
    let end;
    if (typeof startOrMeasureOptions === "string") {
      start = this.getEntriesByName(startOrMeasureOptions, "mark")[0]?.startTime;
      end = this.getEntriesByName(endMark, "mark")[0]?.startTime;
    } else {
      start = Number.parseFloat(startOrMeasureOptions?.start) || this.now();
      end = Number.parseFloat(startOrMeasureOptions?.end) || this.now();
    }
    const entry = new PerformanceMeasure(measureName, {
      startTime: start,
      detail: {
        start,
        end
      }
    });
    this._entries.push(entry);
    return entry;
  }
  setResourceTimingBufferSize(maxSize) {
    this._resourceTimingBufferSize = maxSize;
  }
  addEventListener(type, listener, options) {
    throw createNotImplementedError("Performance.addEventListener");
  }
  removeEventListener(type, listener, options) {
    throw createNotImplementedError("Performance.removeEventListener");
  }
  dispatchEvent(event) {
    throw createNotImplementedError("Performance.dispatchEvent");
  }
  toJSON() {
    return this;
  }
};
var PerformanceObserver = class {
  static {
    __name(this, "PerformanceObserver");
  }
  __unenv__ = true;
  static supportedEntryTypes = [];
  _callback = null;
  constructor(callback) {
    this._callback = callback;
  }
  takeRecords() {
    return [];
  }
  disconnect() {
    throw createNotImplementedError("PerformanceObserver.disconnect");
  }
  observe(options) {
    throw createNotImplementedError("PerformanceObserver.observe");
  }
  bind(fn) {
    return fn;
  }
  runInAsyncScope(fn, thisArg, ...args) {
    return fn.call(thisArg, ...args);
  }
  asyncId() {
    return 0;
  }
  triggerAsyncId() {
    return 0;
  }
  emitDestroy() {
    return this;
  }
};
var performance = globalThis.performance && "addEventListener" in globalThis.performance ? globalThis.performance : new Performance();

// node_modules/@cloudflare/unenv-preset/dist/runtime/polyfill/performance.mjs
if (!("__unenv__" in performance)) {
  const proto = Performance.prototype;
  for (const key of Object.getOwnPropertyNames(proto)) {
    if (key !== "constructor" && !(key in performance)) {
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (desc) {
        Object.defineProperty(performance, key, desc);
      }
    }
  }
}
globalThis.performance = performance;
globalThis.Performance = Performance;
globalThis.PerformanceEntry = PerformanceEntry;
globalThis.PerformanceMark = PerformanceMark;
globalThis.PerformanceMeasure = PerformanceMeasure;
globalThis.PerformanceObserver = PerformanceObserver;
globalThis.PerformanceObserverEntryList = PerformanceObserverEntryList;
globalThis.PerformanceResourceTiming = PerformanceResourceTiming;

// node_modules/unenv/dist/runtime/node/console.mjs
import { Writable } from "node:stream";

// node_modules/unenv/dist/runtime/mock/noop.mjs
var noop_default = Object.assign(() => {
}, { __unenv__: true });

// node_modules/unenv/dist/runtime/node/console.mjs
var _console = globalThis.console;
var _ignoreErrors = true;
var _stderr = new Writable();
var _stdout = new Writable();
var log = _console?.log ?? noop_default;
var info = _console?.info ?? log;
var trace = _console?.trace ?? info;
var debug = _console?.debug ?? log;
var table = _console?.table ?? log;
var error = _console?.error ?? log;
var warn = _console?.warn ?? error;
var createTask = _console?.createTask ?? /* @__PURE__ */ notImplemented("console.createTask");
var clear = _console?.clear ?? noop_default;
var count = _console?.count ?? noop_default;
var countReset = _console?.countReset ?? noop_default;
var dir = _console?.dir ?? noop_default;
var dirxml = _console?.dirxml ?? noop_default;
var group = _console?.group ?? noop_default;
var groupEnd = _console?.groupEnd ?? noop_default;
var groupCollapsed = _console?.groupCollapsed ?? noop_default;
var profile = _console?.profile ?? noop_default;
var profileEnd = _console?.profileEnd ?? noop_default;
var time = _console?.time ?? noop_default;
var timeEnd = _console?.timeEnd ?? noop_default;
var timeLog = _console?.timeLog ?? noop_default;
var timeStamp = _console?.timeStamp ?? noop_default;
var Console = _console?.Console ?? /* @__PURE__ */ notImplementedClass("console.Console");
var _times = /* @__PURE__ */ new Map();
var _stdoutErrorHandler = noop_default;
var _stderrErrorHandler = noop_default;

// node_modules/@cloudflare/unenv-preset/dist/runtime/node/console.mjs
var workerdConsole = globalThis["console"];
var {
  assert,
  clear: clear2,
  // @ts-expect-error undocumented public API
  context,
  count: count2,
  countReset: countReset2,
  // @ts-expect-error undocumented public API
  createTask: createTask2,
  debug: debug2,
  dir: dir2,
  dirxml: dirxml2,
  error: error2,
  group: group2,
  groupCollapsed: groupCollapsed2,
  groupEnd: groupEnd2,
  info: info2,
  log: log2,
  profile: profile2,
  profileEnd: profileEnd2,
  table: table2,
  time: time2,
  timeEnd: timeEnd2,
  timeLog: timeLog2,
  timeStamp: timeStamp2,
  trace: trace2,
  warn: warn2
} = workerdConsole;
Object.assign(workerdConsole, {
  Console,
  _ignoreErrors,
  _stderr,
  _stderrErrorHandler,
  _stdout,
  _stdoutErrorHandler,
  _times
});
var console_default = workerdConsole;

// node_modules/wrangler/_virtual_unenv_global_polyfill-@cloudflare-unenv-preset-node-console
globalThis.console = console_default;

// node_modules/unenv/dist/runtime/node/internal/process/hrtime.mjs
var hrtime = /* @__PURE__ */ Object.assign(/* @__PURE__ */ __name(function hrtime2(startTime) {
  const now = Date.now();
  const seconds = Math.trunc(now / 1e3);
  const nanos = now % 1e3 * 1e6;
  if (startTime) {
    let diffSeconds = seconds - startTime[0];
    let diffNanos = nanos - startTime[0];
    if (diffNanos < 0) {
      diffSeconds = diffSeconds - 1;
      diffNanos = 1e9 + diffNanos;
    }
    return [diffSeconds, diffNanos];
  }
  return [seconds, nanos];
}, "hrtime"), { bigint: /* @__PURE__ */ __name(function bigint() {
  return BigInt(Date.now() * 1e6);
}, "bigint") });

// node_modules/unenv/dist/runtime/node/internal/process/process.mjs
import { EventEmitter } from "node:events";

// node_modules/unenv/dist/runtime/node/internal/tty/read-stream.mjs
var ReadStream = class {
  static {
    __name(this, "ReadStream");
  }
  fd;
  isRaw = false;
  isTTY = false;
  constructor(fd) {
    this.fd = fd;
  }
  setRawMode(mode) {
    this.isRaw = mode;
    return this;
  }
};

// node_modules/unenv/dist/runtime/node/internal/tty/write-stream.mjs
var WriteStream = class {
  static {
    __name(this, "WriteStream");
  }
  fd;
  columns = 80;
  rows = 24;
  isTTY = false;
  constructor(fd) {
    this.fd = fd;
  }
  clearLine(dir3, callback) {
    callback && callback();
    return false;
  }
  clearScreenDown(callback) {
    callback && callback();
    return false;
  }
  cursorTo(x, y, callback) {
    callback && typeof callback === "function" && callback();
    return false;
  }
  moveCursor(dx, dy, callback) {
    callback && callback();
    return false;
  }
  getColorDepth(env2) {
    return 1;
  }
  hasColors(count3, env2) {
    return false;
  }
  getWindowSize() {
    return [this.columns, this.rows];
  }
  write(str, encoding, cb) {
    if (str instanceof Uint8Array) {
      str = new TextDecoder().decode(str);
    }
    try {
      console.log(str);
    } catch {
    }
    cb && typeof cb === "function" && cb();
    return false;
  }
};

// node_modules/unenv/dist/runtime/node/internal/process/node-version.mjs
var NODE_VERSION = "22.14.0";

// node_modules/unenv/dist/runtime/node/internal/process/process.mjs
var Process = class _Process extends EventEmitter {
  static {
    __name(this, "Process");
  }
  env;
  hrtime;
  nextTick;
  constructor(impl) {
    super();
    this.env = impl.env;
    this.hrtime = impl.hrtime;
    this.nextTick = impl.nextTick;
    for (const prop of [...Object.getOwnPropertyNames(_Process.prototype), ...Object.getOwnPropertyNames(EventEmitter.prototype)]) {
      const value = this[prop];
      if (typeof value === "function") {
        this[prop] = value.bind(this);
      }
    }
  }
  // --- event emitter ---
  emitWarning(warning, type, code) {
    console.warn(`${code ? `[${code}] ` : ""}${type ? `${type}: ` : ""}${warning}`);
  }
  emit(...args) {
    return super.emit(...args);
  }
  listeners(eventName) {
    return super.listeners(eventName);
  }
  // --- stdio (lazy initializers) ---
  #stdin;
  #stdout;
  #stderr;
  get stdin() {
    return this.#stdin ??= new ReadStream(0);
  }
  get stdout() {
    return this.#stdout ??= new WriteStream(1);
  }
  get stderr() {
    return this.#stderr ??= new WriteStream(2);
  }
  // --- cwd ---
  #cwd = "/";
  chdir(cwd2) {
    this.#cwd = cwd2;
  }
  cwd() {
    return this.#cwd;
  }
  // --- dummy props and getters ---
  arch = "";
  platform = "";
  argv = [];
  argv0 = "";
  execArgv = [];
  execPath = "";
  title = "";
  pid = 200;
  ppid = 100;
  get version() {
    return `v${NODE_VERSION}`;
  }
  get versions() {
    return { node: NODE_VERSION };
  }
  get allowedNodeEnvironmentFlags() {
    return /* @__PURE__ */ new Set();
  }
  get sourceMapsEnabled() {
    return false;
  }
  get debugPort() {
    return 0;
  }
  get throwDeprecation() {
    return false;
  }
  get traceDeprecation() {
    return false;
  }
  get features() {
    return {};
  }
  get release() {
    return {};
  }
  get connected() {
    return false;
  }
  get config() {
    return {};
  }
  get moduleLoadList() {
    return [];
  }
  constrainedMemory() {
    return 0;
  }
  availableMemory() {
    return 0;
  }
  uptime() {
    return 0;
  }
  resourceUsage() {
    return {};
  }
  // --- noop methods ---
  ref() {
  }
  unref() {
  }
  // --- unimplemented methods ---
  umask() {
    throw createNotImplementedError("process.umask");
  }
  getBuiltinModule() {
    return void 0;
  }
  getActiveResourcesInfo() {
    throw createNotImplementedError("process.getActiveResourcesInfo");
  }
  exit() {
    throw createNotImplementedError("process.exit");
  }
  reallyExit() {
    throw createNotImplementedError("process.reallyExit");
  }
  kill() {
    throw createNotImplementedError("process.kill");
  }
  abort() {
    throw createNotImplementedError("process.abort");
  }
  dlopen() {
    throw createNotImplementedError("process.dlopen");
  }
  setSourceMapsEnabled() {
    throw createNotImplementedError("process.setSourceMapsEnabled");
  }
  loadEnvFile() {
    throw createNotImplementedError("process.loadEnvFile");
  }
  disconnect() {
    throw createNotImplementedError("process.disconnect");
  }
  cpuUsage() {
    throw createNotImplementedError("process.cpuUsage");
  }
  setUncaughtExceptionCaptureCallback() {
    throw createNotImplementedError("process.setUncaughtExceptionCaptureCallback");
  }
  hasUncaughtExceptionCaptureCallback() {
    throw createNotImplementedError("process.hasUncaughtExceptionCaptureCallback");
  }
  initgroups() {
    throw createNotImplementedError("process.initgroups");
  }
  openStdin() {
    throw createNotImplementedError("process.openStdin");
  }
  assert() {
    throw createNotImplementedError("process.assert");
  }
  binding() {
    throw createNotImplementedError("process.binding");
  }
  // --- attached interfaces ---
  permission = { has: /* @__PURE__ */ notImplemented("process.permission.has") };
  report = {
    directory: "",
    filename: "",
    signal: "SIGUSR2",
    compact: false,
    reportOnFatalError: false,
    reportOnSignal: false,
    reportOnUncaughtException: false,
    getReport: /* @__PURE__ */ notImplemented("process.report.getReport"),
    writeReport: /* @__PURE__ */ notImplemented("process.report.writeReport")
  };
  finalization = {
    register: /* @__PURE__ */ notImplemented("process.finalization.register"),
    unregister: /* @__PURE__ */ notImplemented("process.finalization.unregister"),
    registerBeforeExit: /* @__PURE__ */ notImplemented("process.finalization.registerBeforeExit")
  };
  memoryUsage = Object.assign(() => ({
    arrayBuffers: 0,
    rss: 0,
    external: 0,
    heapTotal: 0,
    heapUsed: 0
  }), { rss: /* @__PURE__ */ __name(() => 0, "rss") });
  // --- undefined props ---
  mainModule = void 0;
  domain = void 0;
  // optional
  send = void 0;
  exitCode = void 0;
  channel = void 0;
  getegid = void 0;
  geteuid = void 0;
  getgid = void 0;
  getgroups = void 0;
  getuid = void 0;
  setegid = void 0;
  seteuid = void 0;
  setgid = void 0;
  setgroups = void 0;
  setuid = void 0;
  // internals
  _events = void 0;
  _eventsCount = void 0;
  _exiting = void 0;
  _maxListeners = void 0;
  _debugEnd = void 0;
  _debugProcess = void 0;
  _fatalException = void 0;
  _getActiveHandles = void 0;
  _getActiveRequests = void 0;
  _kill = void 0;
  _preload_modules = void 0;
  _rawDebug = void 0;
  _startProfilerIdleNotifier = void 0;
  _stopProfilerIdleNotifier = void 0;
  _tickCallback = void 0;
  _disconnect = void 0;
  _handleQueue = void 0;
  _pendingMessage = void 0;
  _channel = void 0;
  _send = void 0;
  _linkedBinding = void 0;
};

// node_modules/@cloudflare/unenv-preset/dist/runtime/node/process.mjs
var globalProcess = globalThis["process"];
var getBuiltinModule = globalProcess.getBuiltinModule;
var workerdProcess = getBuiltinModule("node:process");
var unenvProcess = new Process({
  env: globalProcess.env,
  hrtime,
  // `nextTick` is available from workerd process v1
  nextTick: workerdProcess.nextTick
});
var { exit, features, platform } = workerdProcess;
var {
  _channel,
  _debugEnd,
  _debugProcess,
  _disconnect,
  _events,
  _eventsCount,
  _exiting,
  _fatalException,
  _getActiveHandles,
  _getActiveRequests,
  _handleQueue,
  _kill,
  _linkedBinding,
  _maxListeners,
  _pendingMessage,
  _preload_modules,
  _rawDebug,
  _send,
  _startProfilerIdleNotifier,
  _stopProfilerIdleNotifier,
  _tickCallback,
  abort,
  addListener,
  allowedNodeEnvironmentFlags,
  arch,
  argv,
  argv0,
  assert: assert2,
  availableMemory,
  binding,
  channel,
  chdir,
  config,
  connected,
  constrainedMemory,
  cpuUsage,
  cwd,
  debugPort,
  disconnect,
  dlopen,
  domain,
  emit,
  emitWarning,
  env,
  eventNames,
  execArgv,
  execPath,
  exitCode,
  finalization,
  getActiveResourcesInfo,
  getegid,
  geteuid,
  getgid,
  getgroups,
  getMaxListeners,
  getuid,
  hasUncaughtExceptionCaptureCallback,
  hrtime: hrtime3,
  initgroups,
  kill,
  listenerCount,
  listeners,
  loadEnvFile,
  mainModule,
  memoryUsage,
  moduleLoadList,
  nextTick,
  off,
  on,
  once,
  openStdin,
  permission,
  pid,
  ppid,
  prependListener,
  prependOnceListener,
  rawListeners,
  reallyExit,
  ref,
  release,
  removeAllListeners,
  removeListener,
  report,
  resourceUsage,
  send,
  setegid,
  seteuid,
  setgid,
  setgroups,
  setMaxListeners,
  setSourceMapsEnabled,
  setuid,
  setUncaughtExceptionCaptureCallback,
  sourceMapsEnabled,
  stderr,
  stdin,
  stdout,
  throwDeprecation,
  title,
  traceDeprecation,
  umask,
  unref,
  uptime,
  version,
  versions
} = unenvProcess;
var _process = {
  abort,
  addListener,
  allowedNodeEnvironmentFlags,
  hasUncaughtExceptionCaptureCallback,
  setUncaughtExceptionCaptureCallback,
  loadEnvFile,
  sourceMapsEnabled,
  arch,
  argv,
  argv0,
  chdir,
  config,
  connected,
  constrainedMemory,
  availableMemory,
  cpuUsage,
  cwd,
  debugPort,
  dlopen,
  disconnect,
  emit,
  emitWarning,
  env,
  eventNames,
  execArgv,
  execPath,
  exit,
  finalization,
  features,
  getBuiltinModule,
  getActiveResourcesInfo,
  getMaxListeners,
  hrtime: hrtime3,
  kill,
  listeners,
  listenerCount,
  memoryUsage,
  nextTick,
  on,
  off,
  once,
  pid,
  platform,
  ppid,
  prependListener,
  prependOnceListener,
  rawListeners,
  release,
  removeAllListeners,
  removeListener,
  report,
  resourceUsage,
  setMaxListeners,
  setSourceMapsEnabled,
  stderr,
  stdin,
  stdout,
  title,
  throwDeprecation,
  traceDeprecation,
  umask,
  uptime,
  version,
  versions,
  // @ts-expect-error old API
  domain,
  initgroups,
  moduleLoadList,
  reallyExit,
  openStdin,
  assert: assert2,
  binding,
  send,
  exitCode,
  channel,
  getegid,
  geteuid,
  getgid,
  getgroups,
  getuid,
  setegid,
  seteuid,
  setgid,
  setgroups,
  setuid,
  permission,
  mainModule,
  _events,
  _eventsCount,
  _exiting,
  _maxListeners,
  _debugEnd,
  _debugProcess,
  _fatalException,
  _getActiveHandles,
  _getActiveRequests,
  _kill,
  _preload_modules,
  _rawDebug,
  _startProfilerIdleNotifier,
  _stopProfilerIdleNotifier,
  _tickCallback,
  _disconnect,
  _handleQueue,
  _pendingMessage,
  _channel,
  _send,
  _linkedBinding
};
var process_default = _process;

// node_modules/wrangler/_virtual_unenv_global_polyfill-@cloudflare-unenv-preset-node-process
globalThis.process = process_default;

// config/keywords.ts
var PRIMARY_KEYWORDS = [
  "radar",
  "FMCW radar",
  "mmWave radar",
  "millimeter-wave radar",
  "microwave",
  "MIMO radar",
  "SAR",
  "synthetic aperture radar",
  "phased array",
  "beamforming",
  "antenna",
  "antenna array",
  "metasurface",
  "RF front-end",
  "LNA",
  "low noise amplifier",
  "mixer",
  "waveguide",
  "THz",
  "terahertz"
];
var ALL_KEYWORDS = PRIMARY_KEYWORDS;
var ARXIV_CATEGORIES = [
  "eess.SP",
  "cs.IT",
  "physics.app-ph",
  "eess.SY",
  "physics.acc-ph",
  "physics.ins-det"
];
var SOURCES = {
  arxiv: {
    enabled: true,
    priority: 1,
    rate_limit: "1 request per 3 seconds"
  },
  openalex: {
    // DISABLED: OpenAlex answers HTTP 429 on every attempt from Cloudflare's shared
    // egress IPs (verified with `wrangler tail`; the identical request from a home
    // connection returns 200). Honouring Retry-After cost 2x60s per run and HTTP-
    // triggered runs (/scan) were killed before they could finish or report.
    // Re-enable only after confirming a 200 from inside the Worker.
    enabled: false,
    priority: 2,
    rate_limit: "100k requests/day",
    note: "429 rate-limited from Cloudflare egress IPs \u2014 disabled until it responds 200 from the Worker"
  },
  semantic_scholar: {
    enabled: true,
    priority: 3,
    rate_limit: "100 requests/5 min (with API key)"
  },
  crossref: {
    enabled: true,
    priority: 4,
    rate_limit: "50 requests/second (polite pool)"
  },
  ieee_xplore: {
    // DISABLED from the Worker: IEEE Xplore's WAF answers with the web login
    // page (HTTP 403, ~17KB HTML) instead of the REST API when the request
    // comes from Cloudflare's shared egress IPs — verified live via a
    // token-protected probe (GET/POST on /rest/search, key present). Same
    // class of block as OpenAlex's 429s: not fixable at the request level.
    // The code (src/services/ieee.ts) is complete and correct; flip this to
    // true once the request is routed through a residential endpoint
    // (e.g. a Cloudflare Tunnel on a home machine) or IEEE allows CF IPs.
    enabled: false,
    priority: 5,
    rate_limit: "~20 requests/day on a free key; one search per daily run",
    note: "IEEE Xplore Metadata Search API (x-api-key = env.IEEE_API_KEY); 403 from Cloudflare egress IPs \u2014 re-enable once reachable"
  }
};
var FRESHNESS_HOURS = 168;
var QUERY_WINDOW_HOURS = 168;
var TELEGRAM_MAX_LENGTH = 4096;
var MESSAGE_DELAY_MS = 1e3;
var KV_TTL_DAYS = 30;
var KV_KEY_PREFIX = "sent:";
var LAST_RUN_KEY = "last_run";
var LAST_RUN_STATUS_KEY = "last_run_status";
var COOLDOWN_PREFIX = "cooldown:";
var COOLDOWN_SECONDS = 30;
var SCAN_COOLDOWN_SECONDS = 120;
var MANUAL_MAX_PAPERS = 10;
var SCHEDULED_MAX_PAPERS = 38;
var REQUEST_TIMEOUT_MS = 12e3;
var MANUAL_RUN_BUDGET_MS = 28e3;
var MAX_SCORED_PAPERS = 400;
var ARXIV_PAGE_SIZE = 100;
var ARXIV_MAX_PAGES = 5;
var ARXIV_POLITE_DELAY_MS = 3e3;
var IEEE_ROWS = 100;
var REVIEW_KEY = "last_review";
var RUN_LOG_PREFIX = "runlog:";
var RUN_LOG_TTL_DAYS = 60;
var FEEDBACK_MAP_PREFIX = "fbmap:";
var FEEDBACK_AGG_KEY = "fb_agg";
var FEEDBACK_RECENT_CAP = 100;
var REVIEW_LIST_CAP = 25;
var ABSTRACT_MAX_CHARS = 3e3;
var MAX_RETRIES = 2;
var RETRY_BASE_DELAY_MS = 1e3;
var SOURCE_DELAY_MS = 2e3;

// src/utils/helpers.ts
function normalizeTitle(title2) {
  return title2.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
}
__name(normalizeTitle, "normalizeTitle");
function generatePaperId(paper) {
  if (paper.doi) return `doi:${paper.doi.toLowerCase()}`;
  if (paper.arxivId) return `arxiv:${paper.arxivId.toLowerCase()}`;
  return `title:${normalizeTitle(paper.title)}`;
}
__name(generatePaperId, "generatePaperId");
async function batchIsPaperSent(env2, paperIds) {
  const results = /* @__PURE__ */ new Map();
  if (paperIds.length === 0) return results;
  const kvResults = await Promise.all(
    paperIds.map((id) => env2.PAPER_KV.get(`${KV_KEY_PREFIX}${id}`))
  );
  paperIds.forEach((id, i) => {
    results.set(id, kvResults[i] !== null);
  });
  return results;
}
__name(batchIsPaperSent, "batchIsPaperSent");
async function batchMarkPaperSent(env2, paperIds) {
  if (paperIds.length === 0) return;
  const ttlSeconds = KV_TTL_DAYS * 24 * 60 * 60;
  const now = Date.now().toString();
  await Promise.all(
    paperIds.map((id) => env2.PAPER_KV.put(`${KV_KEY_PREFIX}${id}`, now, { expirationTtl: ttlSeconds }))
  );
}
__name(batchMarkPaperSent, "batchMarkPaperSent");
function truncateAbstract(text, maxLength = ABSTRACT_MAX_CHARS) {
  if (!text) return "";
  if (text.length <= maxLength) return text;
  const truncated = text.substring(0, maxLength).trim();
  const lastPeriod = truncated.lastIndexOf(".");
  const lastNewline = truncated.lastIndexOf("\n");
  const cutPoint = Math.max(lastPeriod, lastNewline);
  if (cutPoint > maxLength * 0.7) {
    return truncated.substring(0, cutPoint + 1) + "\u2026";
  }
  return truncated + "\u2026";
}
__name(truncateAbstract, "truncateAbstract");
function truncateForTelegram(text, maxLength = TELEGRAM_MAX_LENGTH) {
  if (text.length <= maxLength) return text;
  const truncated = text.substring(0, maxLength - 3);
  const lastNewline = truncated.lastIndexOf("\n");
  if (lastNewline > maxLength * 0.7) {
    return truncated.substring(0, lastNewline) + "\u2026";
  }
  return truncated + "\u2026";
}
__name(truncateForTelegram, "truncateForTelegram");
function formatAuthors(authors, maxAuthors = 1) {
  if (!authors || authors.length === 0) return "";
  if (authors.length <= maxAuthors) return authors.join(", ");
  return `${authors[0]} et al.`;
}
__name(formatAuthors, "formatAuthors");
function formatDateForDisplay(isoDate) {
  try {
    return isoDate.substring(0, 10);
  } catch {
    return "";
  }
}
__name(formatDateForDisplay, "formatDateForDisplay");
function escapeHtml(text) {
  return text.replace(/&/g, "&#38;").replace(/</g, "&#60;").replace(/>/g, "&#62;").replace(/"/g, "&#34;").replace(/'/g, "'");
}
__name(escapeHtml, "escapeHtml");
function cleanAbstract(text) {
  if (!text) return "";
  return text.replace(/<[^>]*>/g, " ").replace(/</g, "&#60;").replace(/>/g, "&#62;").replace(/&/g, "&#38;").replace(/"/g, '"').replace(/'/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
__name(cleanAbstract, "cleanAbstract");
function formatPaperMessage(paper) {
  const lines = [];
  const title2 = escapeHtml(paper.title);
  const url = escapeHtml(paper.url);
  lines.push(`<b><a href="${url}">${title2}</a></b>`);
  const sourceParts = [];
  const journal = paper.journal || paper.source;
  if (journal) sourceParts.push(escapeHtml(journal));
  const dateStr = formatDateForDisplay(paper.publishedAt);
  if (dateStr) sourceParts.push(dateStr);
  if (paper.doi) sourceParts.push(`DOI: ${escapeHtml(paper.doi)}`);
  const authorLine = formatAuthors(paper.authors);
  if (authorLine) sourceParts.unshift(escapeHtml(authorLine));
  if (sourceParts.length > 0) {
    lines.push(`<i>${sourceParts.join(" / ")}</i>`);
  }
  if (typeof paper.score === "number" && paper.decision) {
    const label = `${paper.score.toFixed(1)} \xB7 ${paper.decision.replace("_", " ")}`;
    const groups = (paper.matchedGroups || []).join(", ");
    lines.push(`<i>\u{1F3AF} ${escapeHtml(label)}${groups ? " \xB7 " + escapeHtml(groups) : ""}</i>`);
  }
  const abstract = escapeHtml(truncateAbstract(cleanAbstract(paper.abstract)));
  lines.push(`<blockquote expandable>${abstract}</blockquote>`);
  return lines.join("\n");
}
__name(formatPaperMessage, "formatPaperMessage");
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
__name(sleep, "sleep");
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}
__name(constantTimeEqual, "constantTimeEqual");
var MIN_SECRET_LENGTH = 16;
function verifyRunToken(request, env2) {
  const expected = typeof env2?.RUN_TOKEN === "string" ? env2.RUN_TOKEN : "";
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const provided = request.headers.get("X-Run-Token") || "";
  return constantTimeEqual(provided, expected);
}
__name(verifyRunToken, "verifyRunToken");
var WEBHOOK_SECRET_LABEL = "papersift-webhook-secret-v1";
async function deriveWebhookSecret(botToken) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(botToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(WEBHOOK_SECRET_LABEL));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(deriveWebhookSecret, "deriveWebhookSecret");
async function expectedWebhookSecret(env2) {
  const explicit = typeof env2?.TELEGRAM_WEBHOOK_SECRET === "string" ? env2.TELEGRAM_WEBHOOK_SECRET : "";
  if (explicit.length >= MIN_SECRET_LENGTH) return explicit;
  const token = typeof env2?.TELEGRAM_BOT_TOKEN === "string" ? env2.TELEGRAM_BOT_TOKEN : "";
  if (!token) return "";
  return deriveWebhookSecret(token);
}
__name(expectedWebhookSecret, "expectedWebhookSecret");
async function verifyWebhookRequest(request, env2) {
  const expected = await expectedWebhookSecret(env2);
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  return constantTimeEqual(provided, expected);
}
__name(verifyWebhookRequest, "verifyWebhookRequest");
async function checkCooldown(env2, userId, cooldownSeconds = COOLDOWN_SECONDS, scope = "") {
  const key = `${COOLDOWN_PREFIX}${scope}${userId}`;
  const now = Date.now();
  const lastUsedStr = await env2.PAPER_KV.get(key);
  if (lastUsedStr) {
    const lastUsed = parseInt(lastUsedStr, 10);
    const elapsed = (now - lastUsed) / 1e3;
    if (elapsed < cooldownSeconds) {
      return { allowed: false, retryAfter: Math.ceil(cooldownSeconds - elapsed) };
    }
  }
  await env2.PAPER_KV.put(key, now.toString(), { expirationTtl: cooldownSeconds + 60 });
  return { allowed: true };
}
__name(checkCooldown, "checkCooldown");
async function saveLastRun(env2, data) {
  await env2.PAPER_KV.put(LAST_RUN_KEY, JSON.stringify(data), { expirationTtl: 86400 * 2 });
}
__name(saveLastRun, "saveLastRun");
async function getLastRun(env2) {
  const data = await env2.PAPER_KV.get(LAST_RUN_KEY, "json");
  return data;
}
__name(getLastRun, "getLastRun");
async function saveLastRunStatus(env2, status) {
  await env2.PAPER_KV.put(LAST_RUN_STATUS_KEY, JSON.stringify(status), { expirationTtl: 86400 * 2 });
}
__name(saveLastRunStatus, "saveLastRunStatus");
async function getLastRunStatus(env2) {
  const data = await env2.PAPER_KV.get(LAST_RUN_STATUS_KEY, "json");
  return data || [];
}
__name(getLastRunStatus, "getLastRunStatus");
var Logger = class {
  static {
    __name(this, "Logger");
  }
  level;
  levels = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3
  };
  /** Worker environment. Services read env.CONTACT_EMAIL from here for polite-pool headers. */
  env = {};
  /**
   * Per-run overrides. fetchWithRetry reads these so a manual /scan (small HTTP
   * time budget) can do a single fast attempt per source while the cron keeps
   * its full retry budget.
   */
  maxRetries;
  requestTimeoutMs;
  constructor(level = "info") {
    this.level = level;
  }
  shouldLog(level) {
    return this.levels[level] >= this.levels[this.level];
  }
  debug(message, data) {
    if (this.shouldLog("debug")) {
      console.log(`[DEBUG] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
  info(message, data) {
    if (this.shouldLog("info")) {
      console.log(`[INFO] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
  warn(message, data) {
    if (this.shouldLog("warn")) {
      console.warn(`[WARN] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
  error(message, data) {
    if (this.shouldLog("error")) {
      console.error(`[ERROR] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
};
function createLogger(env2) {
  const level = env2.LOG_LEVEL || "info";
  const logger = new Logger(level);
  logger.env = env2 || {};
  return logger;
}
__name(createLogger, "createLogger");
async function fetchWithRetry(url, options, logger, sourceName) {
  let lastError = null;
  let retryAfterMs = 0;
  const maxRetries = logger.maxRetries ?? MAX_RETRIES;
  const timeoutMs = logger.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (response.ok || response.status >= 400 && response.status < 500 && response.status !== 429) {
        return response;
      }
      retryAfterMs = 0;
      if (response.status === 429) {
        const header = response.headers.get("Retry-After");
        const seconds = header ? parseInt(header, 10) : NaN;
        if (!isNaN(seconds) && seconds > 0) {
          retryAfterMs = Math.min(seconds, 10) * 1e3;
        }
      }
      lastError = new Error(`HTTP ${response.status}: ${response.statusText}`);
      logger.warn(`${sourceName} attempt ${attempt + 1} failed: ${lastError.message}`);
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      logger.warn(`${sourceName} attempt ${attempt + 1} error: ${lastError.message}`);
    }
    if (attempt < maxRetries) {
      const backoff = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
      const delay = Math.max(backoff, retryAfterMs);
      logger.info(`${sourceName} retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }
  logger.error(`${sourceName} all ${maxRetries + 1} attempts failed: ${lastError?.message}`);
  return null;
}
__name(fetchWithRetry, "fetchWithRetry");

// src/services/arxiv.ts
var ARXIV_API_BASE = "https://export.arxiv.org/api/query";
function buildArxivQuery(keywords, categories, fromDate, toDate) {
  const parts = [];
  if (keywords.length > 0) parts.push(`(${keywords.map((k) => `all:"${k}"`).join(" OR ")})`);
  if (categories.length > 0) parts.push(`(${categories.map((c) => `cat:${c}`).join(" OR ")})`);
  const combinedQuery = parts.join(" OR ");
  const from = fromDate.replace(/-/g, "").substring(0, 8);
  const to = toDate.replace(/-/g, "").substring(0, 8);
  const dateQuery = `submittedDate:[${from} TO ${to}]`;
  return `(${combinedQuery}) AND ${dateQuery}`;
}
__name(buildArxivQuery, "buildArxivQuery");
function extractXmlContent(xml, tag) {
  const regex = new RegExp("<" + tag + "[^>]*>(.*?)</" + tag + ">", "is");
  const match = xml.match(regex);
  return match ? match[1].trim() : null;
}
__name(extractXmlContent, "extractXmlContent");
function parseArxivEntry(entryXml) {
  const title2 = extractXmlContent(entryXml, "title");
  const summary = extractXmlContent(entryXml, "summary");
  const published = extractXmlContent(entryXml, "published");
  const id = extractXmlContent(entryXml, "id");
  const journalRef = extractXmlContent(entryXml, "arxiv:journal_ref") || extractXmlContent(entryXml, "journal_ref");
  const primaryCategory = extractXmlContent(entryXml, "arxiv:primary_category");
  const categoryMatch = entryXml.match(/<arxiv:primary_category[^>]*term=["']([^"']+)["']/i);
  const category = categoryMatch ? categoryMatch[1] : void 0;
  if (!title2 || !summary || !published || !id) {
    return null;
  }
  if (!summary.trim()) {
    return null;
  }
  const arxivIdMatch = id.match(/arxiv\.org\/abs\/([^\/]+)/);
  const arxivId = arxivIdMatch ? arxivIdMatch[1] : void 0;
  const linkRegex = /<link[^>]*href=["']([^"']*)["'][^>]*rel=["']([^"']*)["'][^>]*>/gi;
  let linkMatch;
  let pdfUrl = "";
  let alternateUrl = "";
  while ((linkMatch = linkRegex.exec(entryXml)) !== null) {
    const href = linkMatch[1];
    const rel = linkMatch[2];
    const typeMatch = entryXml.substring(linkMatch.index).match(/type=["']([^"']*)["']/);
    const type = typeMatch ? typeMatch[1] : "";
    if (type === "application/pdf" || rel === "alternate") {
      if (type === "application/pdf") {
        pdfUrl = href;
      } else if (!pdfUrl) {
        alternateUrl = href;
      }
    }
  }
  const url = pdfUrl || alternateUrl || id;
  const authors = [];
  const authorRegex = /<author[^>]*>[\s\S]*?<name[^>]*>([^<]*)<\/name>/gi;
  let authorMatch;
  while ((authorMatch = authorRegex.exec(entryXml)) !== null) {
    authors.push(authorMatch[1].trim());
  }
  const journalName = journalRef || (primaryCategory ? `arXiv: ${primaryCategory}` : "arXiv");
  const journalUrl = journalRef ? void 0 : `https://arxiv.org/abs/${arxivId}`;
  const paperData = {
    title: title2,
    source: journalName,
    url,
    abstract: summary,
    publishedAt: published,
    arxivId
  };
  return {
    id: generatePaperId(paperData),
    title: title2.replace(/\s+/g, " ").trim(),
    source: journalName,
    url,
    abstract: summary.replace(/\s+/g, " ").trim(),
    publishedAt: published,
    authors,
    arxivId,
    category,
    journal: journalName,
    journalUrl
  };
}
__name(parseArxivEntry, "parseArxivEntry");
async function fetchFromArxiv(options, logger, _apiKey) {
  const papers = [];
  const errors = [];
  const query = buildArxivQuery(
    options.keywords || ALL_KEYWORDS,
    options.categories || ARXIV_CATEGORIES,
    options.fromDate,
    options.toDate
  );
  try {
    const contactEmail = logger.env?.CONTACT_EMAIL || "";
    const userAgent = `paperboy/1.2 (+https://github.com/mmd-kad/Paper-Boy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
    const seen = /* @__PURE__ */ new Set();
    const maxPages = options.maxPages ?? logger.arxivPages ?? ARXIV_MAX_PAGES;
    let totalEntries = 0;
    for (let page2 = 0; page2 < maxPages; page2++) {
      if (logger.deadlineAt && Date.now() > logger.deadlineAt) {
        logger.warn(`arXiv stopped before page ${page2 + 1} \u2014 fetch budget reached`);
        break;
      }
      const start = page2 * ARXIV_PAGE_SIZE;
      const url = `${ARXIV_API_BASE}?search_query=${encodeURIComponent(query)}&start=${start}&max_results=${ARXIV_PAGE_SIZE}&sortBy=submittedDate&sortOrder=descending`;
      const response = await fetchWithRetry(url, {
        headers: { "User-Agent": userAgent }
      }, logger, `arXiv page ${page2 + 1}`);
      if (!response) {
        errors.push(`arXiv page ${page2 + 1} failed after retries`);
        break;
      }
      if (!response.ok) {
        errors.push(`arXiv API error on page ${page2 + 1}: ${response.status} ${response.statusText}`);
        break;
      }
      const text = await response.text();
      const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
      let entryMatch;
      let pageEntries = 0;
      while ((entryMatch = entryRegex.exec(text)) !== null) {
        pageEntries++;
        totalEntries++;
        try {
          const paper = parseArxivEntry(entryMatch[1]);
          if (paper && !seen.has(paper.id)) {
            seen.add(paper.id);
            papers.push(paper);
          }
        } catch (e) {
          errors.push(`Failed to parse arXiv entry: ${e}`);
        }
      }
      logger.debug(`arXiv page ${page2 + 1}: ${pageEntries} entries, ${papers.length} papers so far`);
      if (pageEntries < ARXIV_PAGE_SIZE) break;
      if (logger.deadlineAt && Date.now() > logger.deadlineAt) {
        logger.warn(`arXiv stopped at page ${page2 + 1} \u2014 fetch budget reached`);
        break;
      }
      if (page2 < maxPages - 1) await sleep(ARXIV_POLITE_DELAY_MS);
    }
    logger.info(`arXiv: ${papers.length} papers from ${totalEntries} entries`);
  } catch (e) {
    errors.push(`arXiv fetch failed: ${e}`);
    logger.error(`arXiv fetch error: ${e}`);
  }
  return { source: "arXiv", papers, errors };
}
__name(fetchFromArxiv, "fetchFromArxiv");

// src/services/openalex.ts
var OPENALEX_API_BASE = "https://api.openalex.org/works";
function buildOpenAlexFilter(keywords, fromDate, toDate) {
  const terms = keywords.map((k) => k.trim()).filter(Boolean).map((k) => k.includes(" ") ? `"${k}"` : k).join("|");
  const from = fromDate.substring(0, 10);
  const to = toDate.substring(0, 10);
  const dateFilter = `from_publication_date:${from},to_publication_date:${to}`;
  return `title_and_abstract.search:${terms},${dateFilter}`;
}
__name(buildOpenAlexFilter, "buildOpenAlexFilter");
function parseOpenAlexWork(work) {
  if (!work.abstract_inverted_index) {
    return null;
  }
  const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);
  if (!abstract.trim()) return null;
  const url = work.primary_location?.landing_page_url || work.locations.find((l) => l.landing_page_url)?.landing_page_url || `https://doi.org/${work.doi}`;
  const journalName = work.primary_location?.source?.display_name || work.locations[0]?.source?.display_name || "OpenAlex";
  const journalUrl = work.primary_location?.source?.display_name ? `https://www.${work.primary_location.source.display_name.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com` : void 0;
  const paperData = {
    title: work.title,
    source: journalName,
    url,
    abstract,
    publishedAt: work.publication_date,
    doi: work.doi || void 0
  };
  return {
    id: generatePaperId(paperData),
    title: work.title,
    source: journalName,
    url,
    abstract,
    publishedAt: work.publication_date,
    authors: work.authorships.map((a) => a.author.display_name),
    doi: work.doi || void 0,
    journal: journalName,
    journalUrl
  };
}
__name(parseOpenAlexWork, "parseOpenAlexWork");
async function fetchFromOpenAlex(options, logger, _apiKey) {
  const papers = [];
  const errors = [];
  const filter = buildOpenAlexFilter(
    options.keywords || ALL_KEYWORDS,
    options.fromDate,
    options.toDate
  );
  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const mailtoParam = contactEmail ? `&mailto=${encodeURIComponent(contactEmail)}` : "";
  const url = `${OPENALEX_API_BASE}?filter=${encodeURIComponent(filter)}&per-page=${options.maxResults || 100}&sort=publication_date:desc${mailtoParam}`;
  logger.debug(`OpenAlex query: ${filter}`);
  try {
    const userAgent = `paperboy/1.2 (+https://github.com/mmd-kad/Paper-Boy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
    const response = await fetchWithRetry(url, {
      headers: { "User-Agent": userAgent }
    }, logger, "OpenAlex");
    if (!response) {
      throw new Error("OpenAlex fetch failed after retries");
    }
    if (!response.ok) {
      throw new Error(`OpenAlex API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    logger.debug(`OpenAlex returned ${data.results.length} results`);
    for (const work of data.results) {
      try {
        const paper = parseOpenAlexWork(work);
        if (paper) {
          papers.push(paper);
        }
      } catch (e) {
        errors.push(`Failed to parse OpenAlex work: ${e}`);
      }
    }
  } catch (e) {
    errors.push(`OpenAlex fetch failed: ${e}`);
    logger.error(`OpenAlex fetch error: ${e}`);
  }
  return { source: "OpenAlex", papers, errors };
}
__name(fetchFromOpenAlex, "fetchFromOpenAlex");
function reconstructOpenAlexAbstract(invertedIndex) {
  if (!invertedIndex) return "";
  const wordPositions = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      wordPositions.push([pos, word]);
    }
  }
  wordPositions.sort((a, b) => a[0] - b[0]);
  return wordPositions.map(([, word]) => word).join(" ");
}
__name(reconstructOpenAlexAbstract, "reconstructOpenAlexAbstract");

// src/services/semantic_scholar.ts
var SEMANTIC_SCHOLAR_API_BASE = "https://api.semanticscholar.org/graph/v1";
function buildSemanticScholarQuery(keywords, fromDate, toDate) {
  return keywords.map((k) => `"${k}"`).join(" OR ");
}
__name(buildSemanticScholarQuery, "buildSemanticScholarQuery");
function parseSemanticScholarPaper(paper) {
  if (!paper.abstract || !paper.abstract.trim()) {
    return null;
  }
  const publishedAt = paper.publicationDate || (paper.year ? `${paper.year}-01-01` : (/* @__PURE__ */ new Date()).toISOString());
  const url = paper.url || `https://www.semanticscholar.org/paper/${paper.paperId}`;
  const journalName = paper.venue || "Semantic Scholar";
  const journalUrl = paper.venue ? `https://www.${paper.venue.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com` : void 0;
  const paperData = {
    title: paper.title,
    source: journalName,
    url,
    abstract: paper.abstract,
    publishedAt,
    doi: paper.externalIds?.DOI,
    arxivId: paper.externalIds?.ArXiv
  };
  return {
    id: generatePaperId(paperData),
    title: paper.title,
    source: journalName,
    url,
    abstract: paper.abstract,
    publishedAt,
    authors: paper.authors.map((a) => a.name),
    doi: paper.externalIds?.DOI,
    arxivId: paper.externalIds?.ArXiv,
    journal: journalName,
    journalUrl
  };
}
__name(parseSemanticScholarPaper, "parseSemanticScholarPaper");
async function fetchFromSemanticScholar(options, logger, apiKey) {
  const papers = [];
  const errors = [];
  if (!apiKey) {
    logger.warn("Semantic Scholar: no API key provided, skipping");
    return { source: "Semantic Scholar", papers: [], errors: [], skipped: "no API key" };
  }
  const query = buildSemanticScholarQuery(options.keywords || ALL_KEYWORDS, options.fromDate, options.toDate);
  const fields = "paperId,title,abstract,year,publicationDate,authors,url,venue,externalIds";
  const url = `${SEMANTIC_SCHOLAR_API_BASE}/paper/search?query=${encodeURIComponent(query)}&limit=${options.maxResults || 100}&fields=${fields}`;
  logger.debug(`Semantic Scholar query: ${query}`);
  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const userAgent = `paperboy/1.2 (+https://github.com/mmd-kad/Paper-Boy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
  const headers = {
    "User-Agent": userAgent,
    "x-api-key": apiKey
  };
  try {
    const response = await fetchWithRetry(url, { headers }, logger, "Semantic Scholar");
    if (!response) {
      throw new Error("Semantic Scholar fetch failed after retries");
    }
    if (!response.ok) {
      throw new Error(`Semantic Scholar API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    logger.debug(`Semantic Scholar returned ${data.data.length} results`);
    for (const paper of data.data) {
      try {
        const parsed = parseSemanticScholarPaper(paper);
        if (parsed) {
          const paperDate = new Date(parsed.publishedAt);
          const fromDate = new Date(options.fromDate);
          const toDate = new Date(options.toDate);
          if (paperDate >= fromDate && paperDate <= toDate) {
            papers.push(parsed);
          }
        }
      } catch (e) {
        errors.push(`Failed to parse Semantic Scholar paper: ${e}`);
      }
    }
  } catch (e) {
    errors.push(`Semantic Scholar fetch failed: ${e}`);
    logger.error(`Semantic Scholar fetch error: ${e}`);
  }
  return { source: "Semantic Scholar", papers, errors };
}
__name(fetchFromSemanticScholar, "fetchFromSemanticScholar");

// src/services/crossref.ts
var CROSSREF_API_BASE = "https://api.crossref.org/works";
function parseDate(dateObj) {
  if (!dateObj || !dateObj["date-parts"] || dateObj["date-parts"].length === 0 || dateObj["date-parts"][0].length === 0) {
    return (/* @__PURE__ */ new Date()).toISOString();
  }
  const [year, month = 1, day = 1] = dateObj["date-parts"][0];
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
__name(parseDate, "parseDate");
function buildCrossrefQuery(keywords, fromDate, toDate) {
  const query = keywords.join(" OR ");
  return query;
}
__name(buildCrossrefQuery, "buildCrossrefQuery");
function decodeHtmlEntities(str) {
  return str.replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10))).replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/"/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&rsquo;/g, "'").replace(/&lsquo;/g, "'").replace(/&rdquo;/g, '"').replace(/&ldquo;/g, '"').replace(/&ndash;/g, "\u2013").replace(/&mdash;/g, "\u2014").replace(/&bull;/g, "\u2022").replace(/&hellip;/g, "\u2026").replace(/&copy;/g, "\xA9").replace(/&reg;/g, "\xAE").replace(/&trade;/g, "\u2122");
}
__name(decodeHtmlEntities, "decodeHtmlEntities");
function parseCrossrefWork(work) {
  if (!work.abstract || !work.abstract.trim()) {
    return null;
  }
  let abstract = decodeHtmlEntities(work.abstract);
  abstract = decodeHtmlEntities(abstract);
  abstract = abstract.replace(/<[^>]*>/g, " ");
  abstract = abstract.replace(/\s+/g, " ").trim();
  if (!abstract) return null;
  if (!work.title || work.title.length === 0) {
    return null;
  }
  const publishedAt = parseDate(work.published || work["published-online"] || work["published-print"]);
  const url = work.URL || `https://doi.org/${work.DOI}`;
  const journalName = work["container-title"]?.[0] || "Crossref";
  const journalUrl = work.publisher ? `https://www.${work.publisher.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com` : void 0;
  const paperData = {
    title: work.title[0] || "",
    source: journalName,
    url,
    abstract,
    publishedAt,
    doi: work.DOI
  };
  return {
    id: generatePaperId(paperData),
    title: work.title[0] || "",
    source: journalName,
    url,
    abstract,
    publishedAt,
    authors: work.author?.map((a) => `${a.given} ${a.family}`.trim()) || [],
    doi: work.DOI,
    journal: journalName,
    journalUrl
  };
}
__name(parseCrossrefWork, "parseCrossrefWork");
async function fetchFromCrossref(options, logger, _apiKey) {
  const papers = [];
  const errors = [];
  const query = buildCrossrefQuery(options.keywords || ALL_KEYWORDS, options.fromDate, options.toDate);
  const from = options.fromDate.substring(0, 10);
  const to = options.toDate.substring(0, 10);
  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const mailtoParam = contactEmail ? `&mailto=${encodeURIComponent(contactEmail)}` : "";
  const url = `${CROSSREF_API_BASE}?query=${encodeURIComponent(query)}&filter=from-pub-date:${from},until-pub-date:${to}&rows=${options.maxResults || 100}&sort=published&order=desc${mailtoParam}`;
  logger.debug(`Crossref query: ${query}`);
  try {
    const userAgent = `paperboy/1.2 (+https://github.com/mmd-kad/Paper-Boy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
    const response = await fetchWithRetry(url, {
      headers: {
        "User-Agent": userAgent,
        "Accept": "application/json"
      }
    }, logger, "Crossref");
    if (!response) {
      throw new Error("Crossref fetch failed after retries");
    }
    if (!response.ok) {
      throw new Error(`Crossref API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    logger.debug(`Crossref returned ${data.message.items.length} results`);
    for (const work of data.message.items) {
      try {
        const paper = parseCrossrefWork(work);
        if (paper) {
          papers.push(paper);
        }
      } catch (e) {
        errors.push(`Failed to parse Crossref work: ${e}`);
      }
    }
  } catch (e) {
    errors.push(`Crossref fetch failed: ${e}`);
    logger.error(`Crossref fetch error: ${e}`);
  }
  return { source: "Crossref", papers, errors };
}
__name(fetchFromCrossref, "fetchFromCrossref");

// src/services/ieee.ts
var IEEE_API_BASE = "https://ieeexplore.ieee.org/rest/search";
function decodeHtmlEntities2(str) {
  return str.replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10))).replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&rsquo;/g, "'").replace(/&lsquo;/g, "'").replace(/&rdquo;/g, '"').replace(/&ldquo;/g, '"').replace(/&ndash;/g, "\u2013").replace(/&mdash;/g, "\u2014").replace(/&bull;/g, "\u2022").replace(/&hellip;/g, "\u2026");
}
__name(decodeHtmlEntities2, "decodeHtmlEntities");
function cleanIeeeAbstract(raw) {
  let s = decodeHtmlEntities2(raw || "");
  s = decodeHtmlEntities2(s);
  s = s.replace(/<[^>]*>/g, " ");
  return s.replace(/\s+/g, " ").trim();
}
__name(cleanIeeeAbstract, "cleanIeeeAbstract");
function bestIeeeDate(rec) {
  const fromObj = /* @__PURE__ */ __name((d) => {
    if (!d) return null;
    const year = String(d.year ?? (d.display_date ? String(d.display_date).slice(0, 4) : ""));
    if (!/^\d{4}$/.test(year)) return null;
    const month = d.month != null ? String(d.month).padStart(2, "0") : "01";
    const day = d.day != null ? String(d.day).padStart(2, "0") : "01";
    return `${year}-${month}-${day}`;
  }, "fromObj");
  return fromObj(rec["publication-date"]) || fromObj(rec["cover-date"]) || (rec["publication-year"] != null ? `${rec["publication-year"]}-01-01` : null);
}
__name(bestIeeeDate, "bestIeeeDate");
function parseIeeeRecord(rec) {
  const title2 = Array.isArray(rec.title) ? rec.title[0] : rec.title || rec["document-title"] || "";
  if (!title2 || !title2.trim()) return null;
  const abstractRaw = Array.isArray(rec.abstract) ? rec.abstract.join(" ") : rec.abstract || rec["abstract-text"] || "";
  const abstract = cleanIeeeAbstract(abstractRaw);
  if (!abstract) return null;
  const publishedAt = bestIeeeDate(rec) || (/* @__PURE__ */ new Date()).toISOString();
  const doiRaw = rec.doi;
  const doi = typeof doiRaw === "string" ? doiRaw : doiRaw?.id || doiRaw?.display;
  const docNumber = rec["document-number"];
  const venue = rec["publication-venue"] || "IEEE";
  const url = docNumber ? `https://ieeexplore.ieee.org/document/${docNumber}` : doi ? `https://doi.org/${doi}` : `https://ieeexplore.ieee.org/search?queryText=${encodeURIComponent(title2)}`;
  const authors = rec.authors ? rec.authors.map((a) => a.display_name || `${a.given_name || ""} ${a.surname || ""}`.trim()).filter(Boolean) : [];
  const paperData = {
    title: title2,
    source: venue,
    url,
    abstract,
    publishedAt,
    doi
  };
  return {
    id: generatePaperId(paperData),
    title: title2,
    source: venue,
    url,
    abstract,
    publishedAt,
    authors,
    doi,
    journal: venue
  };
}
__name(parseIeeeRecord, "parseIeeeRecord");
function buildIeeeQueryText(keywords) {
  return keywords.map((k) => `"${k.replace(/"/g, "")}"`).join(" OR ");
}
__name(buildIeeeQueryText, "buildIeeeQueryText");
async function fetchFromIEEE(options, logger, apiKey) {
  const papers = [];
  const errors = [];
  if (!apiKey) {
    logger.warn("IEEE Xplore: no API key provided, skipping");
    return { source: "IEEE", papers: [], errors: [], skipped: "no API key" };
  }
  const queryText = buildIeeeQueryText(options.keywords || ALL_KEYWORDS);
  const params = new URLSearchParams();
  params.set("querytext", queryText);
  params.set("searchMatch", "partial");
  params.set("rows", String(options.maxResults || IEEE_ROWS));
  params.set("returnType", "SEARCH");
  params.set("highlight", "false");
  const url = `${IEEE_API_BASE}?${params.toString()}`;
  logger.debug(`IEEE query: ${queryText}`);
  try {
    const contactEmail = logger.env?.CONTACT_EMAIL || "";
    const userAgent = `paperboy/1.2 (+https://github.com/mmd-kad/Paper-Boy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
    const response = await fetchWithRetry(
      url,
      {
        headers: {
          "User-Agent": userAgent,
          "x-api-key": apiKey,
          Accept: "application/json"
        }
      },
      logger,
      "IEEE"
    );
    if (!response) {
      throw new Error("IEEE fetch failed after retries");
    }
    if (!response.ok) {
      let detail = "";
      try {
        detail = (await response.text()).slice(0, 200);
      } catch {
      }
      throw new Error(`IEEE API error: ${response.status} ${response.statusText}${detail ? " " + detail : ""}`.trim());
    }
    const data = await response.json();
    logger.debug(`IEEE returned ${data.records?.length ?? 0} of ${data.totalRecords ?? "?"} records`);
    for (const record of data.records || []) {
      try {
        const paper = parseIeeeRecord(record);
        if (paper) {
          const paperDate = new Date(paper.publishedAt);
          const from = new Date(options.fromDate);
          const to = new Date(options.toDate);
          if (paperDate >= from && paperDate <= to) {
            papers.push(paper);
          }
        }
      } catch (e) {
        errors.push(`Failed to parse IEEE record: ${e}`);
      }
    }
  } catch (e) {
    errors.push(`IEEE fetch failed: ${e}`);
    logger.error(`IEEE fetch error: ${e}`);
  }
  return { source: "IEEE", papers, errors };
}
__name(fetchFromIEEE, "fetchFromIEEE");

// config/taxonomy.ts
var TAXONOMY_KEY = "config:topics";
function roleForSection(section) {
  const name = section.toLowerCase();
  if (name === "include.keywords") return "keyword";
  if (name.startsWith("search.")) return "search";
  if (name.startsWith("exclude.hard")) return "hard_title";
  if (name.startsWith("exclude.soft")) return "soft_abstract";
  if (name.startsWith("exclude.title")) return "titles";
  if (name.startsWith("context.")) return "context";
  if (name.endsWith("weak_anchor")) return "weak_anchor";
  if (name.endsWith("conditional")) return "conditional";
  return "anchor";
}
__name(roleForSection, "roleForSection");
var SECTION_ORDER = [
  "include.keywords",
  "include.radar_core",
  "include.rf_microwave",
  "include.antennas",
  "include.electromagnetics",
  "include.weak_anchor",
  "include.conditional",
  "context.rf",
  "search.extra",
  "exclude.hard_title",
  "exclude.soft_abstract",
  "exclude.titles"
];
var DEFAULT_TAXONOMY = `# RF paper relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
# Edit from Telegram: /add <section> <term>, /remove <section> <term>
#
# include.keywords      YOUR keywords: always searched; one match in title/abstract delivers
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   ML / 5G / generic methods; never enough on its own
# context.rf            the RF words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text
# search.extra          extra words used only to find papers (no effect on the filter)

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.radar_core]
radar
fmcw
pulse-doppler
doppler radar
mmwave radar
millimeter wave radar
terahertz radar
mimo radar
sar
isar
synthetic aperture radar
inverse synthetic aperture radar
automotive radar
radar signal processing
radar detection
radar tracking
radar imaging
radar cross section
radar sensor
passive radar
cognitive radar
polarimetric radar
quantum radar
gmti
stap
cfar
doa estimation
direction of arrival
micro-doppler
range-doppler
clutter suppression
isac
jcas
integrated sensing and communication
joint communication and sensing
rf sensing
microwave imaging
thz imaging
rf localization

[include.rf_microwave]
rf engineering
microwave engineering
millimeter wave technology
terahertz technology
rf front end
microwave circuit
mmic
rfic
rf integrated circuit
low noise amplifier
power amplifier
microwave mixer
rf oscillator
frequency synthesizer
microwave filter
waveguide component
rf transceiver

[include.antennas]
antenna design
antenna array
leaky wave antenna
reflectarray
transmitarray
antenna measurement
mimo antenna

[include.electromagnetics]
electromagnetic scattering
electromagnetic diffraction
electromagnetic theory
wave propagation
computational electromagnetics
fdtd
inverse scattering
electromagnetic simulation
frequency selective surface
electromagnetic band gap
electromagnetic absorber
reconfigurable intelligent surface

[include.weak_anchor]
phased array
beamforming
beam steering
beam forming
metamaterial
metasurface
metasurface antenna
reconfigurable antenna
rcs
fem
method of moments
guided wave
waveguide

[include.conditional]
5g
6g
machine learning
deep learning
artificial intelligence
neural network
biomedical radar
wireless channel
wireless propagation
compressed sensing

[context.rf]
rf
microwave
mm wave
millimeter
millimeter wave
terahertz
ghz
thz
electromagnetic
antenna
radar
waveguide
mmic
mimo
transceiver
circuit
propagation

[search.extra]
# Extra words used only to find papers; a match alone does not make a paper relevant.
microwave
antenna
terahertz
thz
mixer
lna

[exclude.hard_title]
radar chart
radar plot
radar diagram
social radar
radar trial
search and rescue
specific absorption rate

[exclude.soft_abstract]
# Empty by default. Weather radar, ground penetrating radar and radar astronomy are
# real RF/EM sensing topics for this reader, so they are not penalised implicitly.
# "acoustic"/"ultrasonic" are deliberately NOT here either: SAW (surface acoustic wave)
# filters are legitimate RF components.
# To opt in: /add exclude.soft_abstract weather radar

[exclude.titles]
# Title fragments that must always be rejected, regardless of score. Example:
# A Survey of Radar Chart Visualization in Business
`;
var EXPORT_GUIDE_MARKER = "# ===== HOW TO EDIT THIS FILE =====";
var EXPORT_GUIDE = `${EXPORT_GUIDE_MARKER}
# 1. Put each keyword or phrase on its own line, under a [section] header.
# 2. The easiest place for your interests is [include.keywords]:
#    every word there is searched on every run, and a paper that mentions it
#    in the title or abstract is sent to you.
# 3. Other [include.*] sections: specific topics; a match makes a paper relevant.
#    [include.weak_anchor]: words that also mean other things; they only count
#    together with a word from a [context.*] section.
#    [include.conditional]: general words (e.g. "deep learning"); never enough alone.
# 4. To keep papers OUT: [exclude.hard_title] (word in the title = rejected),
#    [exclude.titles] (title fragment = rejected), [exclude.soft_abstract]
#    (word in the abstract lowers the score).
# 5. [search.extra]: extra words only used to find papers.
# 6. Lines starting with # are notes and are ignored. Capital letters don't matter.
# 7. Save the file as .txt and send it back to the bot. You'll get a summary of
#    what changed, and the new list is used from the next scan.
# ==================================
`;

// src/services/taxonomy.ts
function parseTaxonomy(raw) {
  const sections = {};
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const header = trimmed.match(/^\[([^\]]+)\]$/);
    if (header) {
      const name = header[1].trim().toLowerCase();
      if (!sections[name]) {
        sections[name] = { name, role: roleForSection(name), terms: [] };
      }
      current = sections[name];
      continue;
    }
    if (!current) continue;
    const term = trimmed.toLowerCase().replace(/\s+/g, " ");
    if (!current.terms.includes(term)) current.terms.push(term);
  }
  return { sections, raw };
}
__name(parseTaxonomy, "parseTaxonomy");
function serializeTaxonomy(t) {
  const lines = [
    "# Paperboy relevance taxonomy \u2014 one term per line, [section] headers, # comments"
  ];
  for (const name of orderedSectionNames(t)) {
    lines.push("", "[" + name + "]");
    lines.push(...t.sections[name].terms);
  }
  return lines.join("\n") + "\n";
}
__name(serializeTaxonomy, "serializeTaxonomy");
function orderedSectionNames(t) {
  const known = SECTION_ORDER.filter((n) => t.sections[n]);
  const extra = Object.keys(t.sections).filter((n) => !SECTION_ORDER.includes(n)).sort();
  return [...known, ...extra];
}
__name(orderedSectionNames, "orderedSectionNames");
function defaultTaxonomy() {
  return parseTaxonomy(DEFAULT_TAXONOMY);
}
__name(defaultTaxonomy, "defaultTaxonomy");
function sectionCounts(t) {
  return orderedSectionNames(t).map((name) => ({
    name,
    role: t.sections[name].role,
    count: t.sections[name].terms.length
  }));
}
__name(sectionCounts, "sectionCounts");
async function loadTaxonomy(env2) {
  const stored = await env2.PAPER_KV.get(TAXONOMY_KEY);
  if (stored && stored.trim()) return parseTaxonomy(stored);
  const seed = defaultTaxonomy();
  await env2.PAPER_KV.put(TAXONOMY_KEY, seed.raw);
  return seed;
}
__name(loadTaxonomy, "loadTaxonomy");
async function saveTaxonomy(env2, t) {
  const raw = serializeTaxonomy(t);
  const next = { ...parseTaxonomy(raw), raw, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
  await env2.PAPER_KV.put(TAXONOMY_KEY, raw);
  return next;
}
__name(saveTaxonomy, "saveTaxonomy");
function resolveSectionName(t, section) {
  const name = section.trim().toLowerCase();
  if (name.includes(".")) return name;
  if (name === "keywords" || name === "keyword") return "include.keywords";
  const match = Object.keys(t.sections).find((n) => n.endsWith("." + name));
  return match || name;
}
__name(resolveSectionName, "resolveSectionName");
function addTerm(t, section, term) {
  const name = resolveSectionName(t, section);
  const value = term.trim().toLowerCase().replace(/\s+/g, " ");
  if (!value) return { ok: false, message: "Empty term.", taxonomy: t };
  const target = t.sections[name] ?? { name, role: roleForSection(name), terms: [] };
  if (target.terms.includes(value)) {
    return { ok: false, message: "Already in [" + name + "].", taxonomy: t };
  }
  target.terms.push(value);
  return {
    ok: true,
    message: 'Added "' + value + '" to [' + name + "].",
    taxonomy: { ...t, sections: { ...t.sections, [name]: target } }
  };
}
__name(addTerm, "addTerm");
function removeTerm(t, section, term) {
  const name = resolveSectionName(t, section);
  const value = term.trim().toLowerCase().replace(/\s+/g, " ");
  const target = t.sections[name];
  if (!target) return { ok: false, message: "Unknown section [" + name + "].", taxonomy: t };
  const index = target.terms.indexOf(value);
  if (index === -1) return { ok: false, message: '"' + value + '" is not in [' + name + "].", taxonomy: t };
  const terms = target.terms.slice();
  terms.splice(index, 1);
  return {
    ok: true,
    message: 'Removed "' + value + '" from [' + name + "].",
    taxonomy: { ...t, sections: { ...t.sections, [name]: { ...target, terms } } }
  };
}
__name(removeTerm, "removeTerm");
function diffTaxonomy(before, after) {
  const added = [];
  const removed = [];
  const sectionsAdded = [];
  const sectionsRemoved = [];
  for (const name of orderedSectionNames(after)) {
    if (!before.sections[name]) {
      sectionsAdded.push(name);
      for (const term of after.sections[name].terms) added.push({ section: name, term });
      continue;
    }
    const previous = new Set(before.sections[name].terms);
    for (const term of after.sections[name].terms) {
      if (!previous.has(term)) added.push({ section: name, term });
    }
  }
  for (const name of orderedSectionNames(before)) {
    if (!after.sections[name]) {
      sectionsRemoved.push(name);
      continue;
    }
    const current = new Set(after.sections[name].terms);
    for (const term of before.sections[name].terms) {
      if (!current.has(term)) removed.push({ section: name, term });
    }
  }
  const count3 = /* @__PURE__ */ __name((tax) => Object.values(tax.sections).reduce((sum, section) => sum + section.terms.length, 0), "count");
  return {
    added,
    removed,
    sectionsAdded,
    sectionsRemoved,
    termCount: count3(after),
    previousTermCount: count3(before)
  };
}
__name(diffTaxonomy, "diffTaxonomy");
function validateImportedTaxonomy(tax) {
  const names = Object.keys(tax.sections);
  if (names.length === 0) {
    return {
      ok: false,
      reason: "No [section] headers found. Put your keywords under a line that says [include.keywords] (use /export to get a file to start from)."
    };
  }
  const includeTerms = Object.values(tax.sections).filter((s) => s.role === "anchor" || s.role === "keyword").reduce((sum, s) => sum + s.terms.length, 0);
  if (includeTerms === 0) {
    return {
      ok: false,
      reason: "No keywords found. Add at least one line under [include.keywords] (or another [include.\u2026] section). Lines starting with # are ignored."
    };
  }
  return { ok: true };
}
__name(validateImportedTaxonomy, "validateImportedTaxonomy");
function exportTaxonomyText(t) {
  const body = t.raw && t.raw.trim() ? t.raw : serializeTaxonomy(t);
  if (body.includes(EXPORT_GUIDE_MARKER)) return body;
  const withKeywords = /^\s*\[include\.keywords\]\s*$/im.test(body) ? body : "[include.keywords]\n# Your own keywords, one per line.\n\n" + body;
  return EXPORT_GUIDE + "\n" + withKeywords;
}
__name(exportTaxonomyText, "exportTaxonomyText");
function anchorTermCount(t) {
  return Object.values(t.sections).filter((s) => s.role === "anchor" || s.role === "keyword").reduce((sum, s) => sum + s.terms.length, 0);
}
__name(anchorTermCount, "anchorTermCount");

// config/presets.ts
var RF_CATEGORY_POLICY = {
  priority: ["eess.sp", "eess.iv", "cs.it"],
  conditional: [
    "cs.lg",
    "cs.ai",
    "physics.app-ph",
    "physics.optics",
    "physics.comp-ph",
    "math.na",
    "eess.sy",
    "physics.ins-det",
    "physics.acc-ph"
  ]
};
var ML_TAXONOMY = `# Machine learning relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
#
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   application areas; never enough on their own
# context.ml            the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.ml_core]
machine learning
deep learning
neural network
deep neural network
reinforcement learning
representation learning
self-supervised learning
contrastive learning
large language model
llm
diffusion model
generative model
graph neural network
federated learning
meta-learning
few-shot learning
transfer learning
domain adaptation
continual learning
variational autoencoder
generative adversarial network
knowledge distillation
in-context learning
vision transformer
foundation model

[include.ml_methods]
stochastic gradient descent
gradient descent
backpropagation
attention mechanism
mixture of experts
fine-tuning
instruction tuning
reinforcement learning from human feedback
policy gradient
q-learning
bayesian optimization
gaussian process
kernel method
support vector machine
random forest
gradient boosting
dimensionality reduction
hyperparameter optimization
neural architecture search
model compression
quantization aware training
pruning neural network

[include.ml_theory]
generalization bound
pac learning
sample complexity
statistical learning theory
neural tangent kernel
implicit regularization
optimization landscape
convergence analysis of sgd
double descent
scaling law

[include.weak_anchor]
transformer
embedding
pretraining
classification
regression
clustering
benchmark
dataset
optimization
inference
agent
alignment

[include.conditional]
computer vision
natural language processing
speech recognition
robotics
recommender system
time series forecasting
medical imaging
autonomous driving
drug discovery
anomaly detection

[context.ml]
learning
learned
neural
network
model
training
trained
supervised
unsupervised
gradient
loss function
deep
language model

[exclude.hard_title]
power transformer
distribution transformer
erratum
corrigendum
retraction

[exclude.soft_abstract]
# Empty by default.

[exclude.titles]
# Title fragments that must always be rejected, regardless of score.
`;
var BIOMEDICAL_TAXONOMY = `# Biomedical engineering relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
#
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   methods; never enough on their own
# context.bio           the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.biomed_core]
biomedical engineering
biomedical signal
biomedical imaging
medical imaging
medical device
biosensor
wearable sensor
physiological signal
electrocardiogram
ecg
electroencephalography
eeg
electromyography
emg
photoplethysmography
ppg
magnetic resonance imaging
mri
computed tomography
ultrasound imaging
positron emission tomography
optical coherence tomography
brain-computer interface
neural interface
prosthesis
implantable device

[include.biomed_applications]
tissue engineering
biomaterial
drug delivery
medical image segmentation
computer-aided diagnosis
digital pathology
radiology
cardiac imaging
neuroimaging
rehabilitation engineering
surgical robot
point-of-care diagnostics
lab-on-a-chip
microfluidic device
blood pressure estimation
heart rate monitoring
sleep staging
seizure detection
glucose monitoring
cancer detection

[include.weak_anchor]
segmentation
sensor
imaging
implant
monitoring
diagnosis
detection
signal processing
wearable
tissue

[include.conditional]
machine learning
deep learning
neural network
artificial intelligence
convolutional neural network
transformer
federated learning
explainable ai

[context.bio]
patient
clinical
medical
biomedical
physiological
health
disease
tissue
cell
brain
heart
cardiac
blood
hospital
in vivo
in vitro

[exclude.hard_title]
erratum
corrigendum
retraction
study protocol

[exclude.soft_abstract]
# Empty by default.

[exclude.titles]
# Title fragments that must always be rejected, regardless of score.
`;
var BLANK_TAXONOMY = `# Paperboy relevance taxonomy (blank)
# No topics yet. Pick a preset with /settings, or fill this file in and send it
# back to the bot as a .txt (/export gives you the current file).
#
# Lines starting with # are comments. Section headers are in [brackets];
# one term per line.
#
# include.keywords      YOUR keywords: always searched; one match in title/abstract delivers
# include.<name>        specific anchors (a match makes the paper relevant on its own).
#                       A section whose name ends in _core also earns a bonus.
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   generic methods; never enough on their own
# context.<name>        the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# The simplest start: list your keywords here, one per line, e.g.
#   graph neural network
#   protein folding
# A paper that mentions one of them in its title or abstract is delivered.

[include.core]

[include.weak_anchor]

[include.conditional]

[context.field]

[search.extra]
# Extra words used only to find papers; a match alone does not make a paper relevant.

[exclude.hard_title]

[exclude.soft_abstract]

[exclude.titles]
`;
var PRESETS = {
  rf: {
    id: "rf",
    name: "RF / microwave / radar",
    description: "Radar, antennas, RF circuits and electromagnetics",
    text: DEFAULT_TAXONOMY,
    arxivCategories: ARXIV_CATEGORIES,
    categoryPolicy: RF_CATEGORY_POLICY
  },
  ml: {
    id: "ml",
    name: "Machine learning",
    description: "Deep learning, LLMs, RL, learning theory",
    text: ML_TAXONOMY,
    arxivCategories: ["cs.LG", "stat.ML"],
    categoryPolicy: {
      priority: ["cs.lg", "stat.ml", "cs.ai", "cs.cv", "cs.cl", "cs.ne"],
      conditional: ["cs.ro", "cs.ir", "eess.sp", "eess.iv", "math.oc", "cs.ma"]
    }
  },
  biomedical: {
    id: "biomedical",
    name: "Biomedical engineering",
    description: "Medical imaging, biosignals, devices, biosensors",
    text: BIOMEDICAL_TAXONOMY,
    arxivCategories: ["physics.med-ph", "q-bio.QM", "q-bio.TO", "eess.IV"],
    categoryPolicy: {
      priority: ["physics.med-ph", "q-bio.qm", "q-bio.to", "q-bio.nc", "q-bio.bm", "eess.iv", "eess.sp"],
      conditional: ["cs.lg", "cs.cv", "cs.ai", "physics.bio-ph", "q-bio.gn", "cs.ro"]
    }
  },
  blank: {
    id: "blank",
    name: "Blank",
    description: "Start empty and import your own topic file",
    text: BLANK_TAXONOMY,
    arxivCategories: [],
    categoryPolicy: null
  }
};
var PRESET_IDS = ["rf", "ml", "biomedical", "blank"];
function isPresetId(value) {
  return PRESET_IDS.includes(value);
}
__name(isPresetId, "isPresetId");
function categoryPolicyFor(field) {
  if (!field || field === "rf") return RF_CATEGORY_POLICY;
  if (field === "custom") return null;
  return PRESETS[field].categoryPolicy;
}
__name(categoryPolicyFor, "categoryPolicyFor");

// src/services/query.ts
var MAX_QUERY_KEYWORDS = 20;
var MAX_QUERY_CHUNKS_PER_RUN = 3;
var QUERY_STATE_KEY = "query:state";
function clean(term) {
  return term.trim().replace(/\s+/g, " ");
}
__name(clean, "clean");
function pushUnique(list, seen, term) {
  const t = clean(term);
  if (t.length < 2 || seen.has(t)) return;
  seen.add(t);
  list.push(t);
}
__name(pushUnique, "pushUnique");
function searchUniverse(taxonomy) {
  const sections = Object.values(taxonomy.sections);
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const role of ["keyword", "anchor", "weak_anchor", "search"]) {
    for (const s of sections.filter((x) => x.role === role)) for (const term of s.terms) pushUnique(out, seen, term);
  }
  return out;
}
__name(searchUniverse, "searchUniverse");
function sectionHeads(taxonomy) {
  const lists = Object.values(taxonomy.sections).filter((s) => s.role === "anchor" || s.role === "search").map((s) => s.terms.map(clean));
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) pushUnique(out, seen, l[i]);
  return out;
}
__name(sectionHeads, "sectionHeads");
function chunkTerms(terms, size = MAX_QUERY_KEYWORDS) {
  const chunks = [];
  for (let i = 0; i < terms.length; i += size) chunks.push(terms.slice(i, i + size));
  return chunks;
}
__name(chunkTerms, "chunkTerms");
function categoriesFor(field) {
  if (!field || field === "rf") return PRESETS.rf.arxivCategories;
  if (field === "custom" || field === "blank") return [];
  return PRESETS[field].arxivCategories;
}
__name(categoriesFor, "categoriesFor");
function buildFetchPlan(taxonomy, field, state = null, maxChunks = MAX_QUERY_CHUNKS_PER_RUN) {
  const universe = searchUniverse(taxonomy);
  const categories = categoriesFor(field);
  const known = new Set(state?.known ?? universe);
  const all = chunkTerms(universe);
  if (all.length <= maxChunks) {
    return {
      chunks: all,
      categories,
      keywords: universe,
      totalTerms: universe.length,
      cycleRuns: 1,
      nextState: { cursor: 0, known: universe }
    };
  }
  const priority = [];
  const seen = /* @__PURE__ */ new Set();
  const keywordTerms = Object.values(taxonomy.sections).filter((s) => s.role === "keyword").flatMap((s) => s.terms);
  for (const t of keywordTerms) if (priority.length < MAX_QUERY_KEYWORDS) pushUnique(priority, seen, t);
  for (const t of universe) if (priority.length < MAX_QUERY_KEYWORDS && !known.has(t)) pushUnique(priority, seen, t);
  for (const t of sectionHeads(taxonomy)) if (priority.length < MAX_QUERY_KEYWORDS) pushUnique(priority, seen, t);
  const rest = universe.filter((t) => !seen.has(t));
  const restChunks = chunkTerms(rest);
  const perRun = Math.max(1, maxChunks - 1);
  const start = restChunks.length ? ((state?.cursor ?? 0) % restChunks.length + restChunks.length) % restChunks.length : 0;
  const rotating = [];
  for (let i = 0; i < Math.min(perRun, restChunks.length); i++) rotating.push(restChunks[(start + i) % restChunks.length]);
  const chunks = [priority, ...rotating].filter((c) => c.length > 0);
  return {
    chunks,
    categories,
    keywords: chunks.flat(),
    totalTerms: universe.length,
    cycleRuns: Math.max(1, Math.ceil(restChunks.length / perRun)),
    nextState: { cursor: restChunks.length ? (start + perRun) % restChunks.length : 0, known: universe }
  };
}
__name(buildFetchPlan, "buildFetchPlan");
async function loadQueryState(env2) {
  const raw = await env2.PAPER_KV.get(QUERY_STATE_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (s && typeof s.cursor === "number" && Array.isArray(s.known)) return s;
  } catch {
  }
  return null;
}
__name(loadQueryState, "loadQueryState");
async function saveQueryState(env2, state) {
  await env2.PAPER_KV.put(QUERY_STATE_KEY, JSON.stringify(state));
}
__name(saveQueryState, "saveQueryState");
function describeCoverage(plan) {
  if (plan.totalTerms === 0) return "No search terms yet.";
  if (plan.cycleRuns <= 1) return `All ${plan.totalTerms} terms are searched on every run.`;
  return `${plan.totalTerms} terms: your keywords, new terms and each section's first terms are searched every run; the rest rotate, so every term is searched at least once every ${plan.cycleRuns} runs.`;
}
__name(describeCoverage, "describeCoverage");

// src/services/settings.ts
var SETTINGS_KEY = "config:settings";
var CLAIM_KEY = "setup:claim";
var ORIGIN_KEY = "setup:origin";
var SCHEDULE_GUARD_KEY = "schedule:last_local_date";
var CLAIM_TTL_SECONDS = 3600;
var DEFAULT_UTC_OFFSET_MINUTES = 0;
var DEFAULT_HOUR = 6;
async function loadSettings(env2) {
  const raw = await env2.PAPER_KV.get(SETTINGS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
__name(loadSettings, "loadSettings");
async function saveSettings(env2, settings) {
  const next = { ...settings, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
  await env2.PAPER_KV.put(SETTINGS_KEY, JSON.stringify(next));
  return next;
}
__name(saveSettings, "saveSettings");
async function updateSettings(env2, patch) {
  const current = await loadSettings(env2);
  const next = { ...current, ...patch };
  for (const key of Object.keys(patch)) {
    if (patch[key] === void 0) delete next[key];
  }
  return saveSettings(env2, next);
}
__name(updateSettings, "updateSettings");
function parseAuthorizedUserIds(raw) {
  return String(raw || "").split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
}
__name(parseAuthorizedUserIds, "parseAuthorizedUserIds");
function envOwnerId(env2) {
  const raw = String(env2.OWNER_ID ?? "").trim();
  if (!/^\d{1,16}$/.test(raw)) return void 0;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : void 0;
}
__name(envOwnerId, "envOwnerId");
function operatorIds(env2, ownerId) {
  const ids = parseAuthorizedUserIds(env2.AUTHORIZED_USER_IDS);
  const locked = envOwnerId(env2);
  const owner = locked ?? ownerId;
  if (typeof owner === "number" && Number.isSafeInteger(owner) && owner > 0) {
    const at = ids.indexOf(owner);
    if (at !== -1) ids.splice(at, 1);
    ids.unshift(owner);
  }
  return ids;
}
__name(operatorIds, "operatorIds");
function hasOwner(env2, settings) {
  return operatorIds(env2, settings.ownerId).length > 0;
}
__name(hasOwner, "hasOwner");
function constantTimeEqual2(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
__name(constantTimeEqual2, "constantTimeEqual");
function randomClaimCode() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(randomClaimCode, "randomClaimCode");
async function getOrCreateClaimCode(env2, now = Date.now()) {
  const raw = await env2.PAPER_KV.get(CLAIM_KEY);
  if (raw) {
    try {
      const record2 = JSON.parse(raw);
      if (record2.code && record2.expiresAt - now > 5 * 60 * 1e3) return record2;
    } catch {
    }
  }
  const record = { code: randomClaimCode(), expiresAt: now + CLAIM_TTL_SECONDS * 1e3 };
  await env2.PAPER_KV.put(CLAIM_KEY, JSON.stringify(record), { expirationTtl: CLAIM_TTL_SECONDS });
  return record;
}
__name(getOrCreateClaimCode, "getOrCreateClaimCode");
async function redeemClaim(env2, userId, code, now = Date.now()) {
  const settings = await loadSettings(env2);
  if (hasOwner(env2, settings)) return { ok: false, reason: "already_owned" };
  if (!Number.isSafeInteger(userId) || userId <= 0) return { ok: false, reason: "invalid" };
  const raw = await env2.PAPER_KV.get(CLAIM_KEY);
  if (!raw) return { ok: false, reason: "invalid" };
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!record.code || !constantTimeEqual2(String(code || ""), record.code)) return { ok: false, reason: "invalid" };
  if (record.expiresAt <= now) {
    await env2.PAPER_KV.delete(CLAIM_KEY);
    return { ok: false, reason: "expired" };
  }
  await env2.PAPER_KV.delete(CLAIM_KEY);
  const saved = await saveSettings(env2, { ...settings, ownerId: userId, onboarded: false });
  return { ok: true, settings: saved };
}
__name(redeemClaim, "redeemClaim");
function legacyChannel(env2) {
  const value = String(env2.TELEGRAM_CHANNEL_ID || "").trim();
  return /^-100\d+$/.test(value) || /^@\w{4,}$/.test(value) ? value : null;
}
__name(legacyChannel, "legacyChannel");
function resolveDeliveryTarget(settings, env2) {
  const ownerChat = operatorIds(env2, settings.ownerId)[0];
  const channel2 = settings.channelId ?? legacyChannel(env2);
  if (settings.delivery === "chat") {
    return ownerChat !== void 0 ? { chatId: ownerChat, kind: "chat" } : null;
  }
  if (settings.delivery === "channel") {
    if (channel2 !== null && channel2 !== void 0) return { chatId: channel2, kind: "channel" };
    return ownerChat !== void 0 ? { chatId: ownerChat, kind: "chat", fallback: true } : null;
  }
  if (channel2 !== null && channel2 !== void 0) return { chatId: channel2, kind: "channel" };
  return ownerChat !== void 0 ? { chatId: ownerChat, kind: "chat" } : null;
}
__name(resolveDeliveryTarget, "resolveDeliveryTarget");
function decideChannelEvent(update, settings, env2) {
  const chat = update?.chat;
  const status = update?.new_chat_member?.status;
  const fromId = update?.from?.id;
  if (!chat || chat.type !== "channel" || typeof chat.id !== "number") return { action: "ignore", reason: "not a channel" };
  const title2 = String(chat.title || "your channel");
  if ((status === "left" || status === "kicked") && settings.channelId === chat.id) {
    return { action: "removed", channelId: chat.id, title: title2 };
  }
  if (status !== "administrator") return { action: "ignore", reason: `status ${status}` };
  if (!operatorIds(env2, settings.ownerId).includes(fromId)) return { action: "ignore", reason: "not added by the owner" };
  const canPost = update?.new_chat_member?.can_post_messages !== false;
  return { action: "saved", channelId: chat.id, title: title2, canPost };
}
__name(decideChannelEvent, "decideChannelEvent");
var MIN_UTC_OFFSET = -12 * 60;
var MAX_UTC_OFFSET = 14 * 60;
function parseUtcOffset(input) {
  const text = String(input || "").trim().toUpperCase().replace(/^(UTC|GMT)\s*/, "");
  if (text === "" || text === "0" || text === "Z") return text === "" ? null : 0;
  let m = text.match(/^([+-]?)(\d{1,2})(?::?(\d{2}))?$/);
  let minutes;
  if (m) {
    minutes = Number(m[2]) * 60 + (m[3] ? Number(m[3]) : 0);
    if (m[3] && Number(m[3]) >= 60) return null;
    if (m[1] === "-") minutes = -minutes;
  } else {
    m = text.match(/^([+-]?)(\d{1,2})\.(\d+)$/);
    if (!m) return null;
    minutes = Math.round(Number(`${m[2]}.${m[3]}`) * 60);
    if (m[1] === "-") minutes = -minutes;
  }
  if (minutes < MIN_UTC_OFFSET || minutes > MAX_UTC_OFFSET || minutes % 15 !== 0) return null;
  return minutes;
}
__name(parseUtcOffset, "parseUtcOffset");
function formatUtcOffset(minutes) {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const mm = abs % 60;
  return `UTC${sign}${h}${mm ? ":" + String(mm).padStart(2, "0") : ""}`;
}
__name(formatUtcOffset, "formatUtcOffset");
function scheduleOf(settings) {
  const offset = typeof settings.utcOffsetMinutes === "number" ? settings.utcOffsetMinutes : DEFAULT_UTC_OFFSET_MINUTES;
  const hour = typeof settings.hour === "number" && settings.hour >= 0 && settings.hour <= 23 ? settings.hour : DEFAULT_HOUR;
  return { offset, hour };
}
__name(scheduleOf, "scheduleOf");
function localParts(nowMs, offsetMinutes) {
  const local = new Date(nowMs + offsetMinutes * 60 * 1e3);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}
__name(localParts, "localParts");
function isDue(nowMs, settings, lastRunLocalDate) {
  const { offset, hour } = scheduleOf(settings);
  const local = localParts(nowMs, offset);
  return { due: local.hour === hour && lastRunLocalDate !== local.date, localDate: local.date };
}
__name(isDue, "isDue");
function isDueHour(nowMs, settings) {
  const { offset, hour } = scheduleOf(settings);
  return localParts(nowMs, offset).hour === hour;
}
__name(isDueHour, "isDueHour");

// src/services/telegram_api.ts
var TELEGRAM_API_BASE = "https://api.telegram.org/bot";
async function callTelegram(token, method, body) {
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {})
    });
    return await response.json();
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}
__name(callTelegram, "callTelegram");
async function sendTelegramMessage(token, chatId, text, logger, replyMarkup) {
  const url = `${TELEGRAM_API_BASE}${token}/sendMessage`;
  const finalText = truncateForTelegram(text, TELEGRAM_MAX_LENGTH);
  const payload = {
    chat_id: chatId,
    text: finalText,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true }
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!result.ok) {
      if (result.parameters?.retry_after) {
        logger.warn(`Rate limited, waiting ${result.parameters.retry_after}s`);
        await sleep(result.parameters.retry_after * 1e3);
        return sendTelegramMessage(token, chatId, text, logger);
      }
      logger.error(`Telegram send failed: ${result.description}`);
    }
    return result;
  } catch (e) {
    logger.error(`Telegram request error: ${e}`);
    return { ok: false, description: String(e) };
  }
}
__name(sendTelegramMessage, "sendTelegramMessage");
async function answerCallbackQuery(env2, callbackId, text, logger) {
  try {
    await fetch(`${TELEGRAM_API_BASE}${env2.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackId, text })
    });
  } catch (e) {
    logger.error(`answerCallbackQuery failed: ${e}`);
  }
}
__name(answerCallbackQuery, "answerCallbackQuery");
async function editMessage(env2, chatId, messageId, html, keyboard, logger) {
  try {
    const body = {
      chat_id: chatId,
      message_id: messageId,
      text: html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true }
    };
    if (keyboard) body.reply_markup = keyboard;
    const response = await fetch(`${TELEGRAM_API_BASE}${env2.TELEGRAM_BOT_TOKEN}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!result.ok && !String(result.description || "").includes("not modified")) {
      logger.error(`editMessageText failed: ${result.description}`);
    }
  } catch (e) {
    logger.error(`editMessageText error: ${e}`);
  }
}
__name(editMessage, "editMessage");

// src/brand.ts
var BOT_NAME = "Paperboy";

// src/services/history.ts
function dayTag(date = /* @__PURE__ */ new Date()) {
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}
__name(dayTag, "dayTag");
function shortCode(input) {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = (hash << 5) + hash + input.charCodeAt(i) >>> 0;
  }
  return hash.toString(36).padStart(6, "0").slice(-6);
}
__name(shortCode, "shortCode");
async function saveReviewList(env2, entries) {
  const payload = { updatedAt: (/* @__PURE__ */ new Date()).toISOString(), entries: entries.slice(0, REVIEW_LIST_CAP) };
  await env2.PAPER_KV.put(REVIEW_KEY, JSON.stringify(payload), { expirationTtl: 86400 * 7 });
}
__name(saveReviewList, "saveReviewList");
async function getReviewList(env2) {
  const raw = await env2.PAPER_KV.get(REVIEW_KEY);
  if (!raw) return { entries: [] };
  try {
    const parsed = JSON.parse(raw);
    return { updatedAt: parsed.updatedAt, entries: parsed.entries || [] };
  } catch {
    return { entries: [] };
  }
}
__name(getReviewList, "getReviewList");
async function saveRunLog(env2, log3) {
  await env2.PAPER_KV.put(RUN_LOG_PREFIX + log3.date, JSON.stringify(log3), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS
  });
}
__name(saveRunLog, "saveRunLog");
async function getRunLogs(env2, days = 14) {
  const listed = await env2.PAPER_KV.list({ prefix: RUN_LOG_PREFIX, limit: 200 });
  const names = (listed.keys || []).map((k) => k.name).sort().reverse().slice(0, days);
  const logs = [];
  for (const name of names) {
    const raw = await env2.PAPER_KV.get(name);
    if (!raw) continue;
    try {
      logs.push(JSON.parse(raw));
    } catch {
    }
  }
  return logs;
}
__name(getRunLogs, "getRunLogs");
async function saveFeedbackMap(env2, tag, records) {
  if (records.length === 0) return;
  const map = {};
  for (const record of records) map[record.code] = record;
  await env2.PAPER_KV.put(FEEDBACK_MAP_PREFIX + tag, JSON.stringify(map), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS
  });
}
__name(saveFeedbackMap, "saveFeedbackMap");
async function getFeedbackRecord(env2, tag, code) {
  const raw = await env2.PAPER_KV.get(FEEDBACK_MAP_PREFIX + tag);
  if (!raw) return null;
  try {
    const map = JSON.parse(raw);
    return map[code] || null;
  } catch {
    return null;
  }
}
__name(getFeedbackRecord, "getFeedbackRecord");
function emptySummary() {
  return { total: { up: 0, down: 0 }, byDecision: {}, byGroup: {}, recent: [] };
}
__name(emptySummary, "emptySummary");
async function getFeedbackSummary(env2) {
  const raw = await env2.PAPER_KV.get(FEEDBACK_AGG_KEY);
  if (!raw) return emptySummary();
  try {
    const parsed = JSON.parse(raw);
    return {
      updatedAt: parsed.updatedAt,
      total: parsed.total || { up: 0, down: 0 },
      byDecision: parsed.byDecision || {},
      byGroup: parsed.byGroup || {},
      recent: parsed.recent || []
    };
  } catch {
    return emptySummary();
  }
}
__name(getFeedbackSummary, "getFeedbackSummary");
function bump(map, key, vote) {
  if (!map[key]) map[key] = { up: 0, down: 0 };
  map[key][vote] += 1;
}
__name(bump, "bump");
async function recordFeedback(env2, tag, code, vote, record) {
  const at = (/* @__PURE__ */ new Date()).toISOString();
  const voteRecord = {
    vote,
    code,
    title: record.title,
    score: record.score,
    decision: record.decision,
    matchedGroups: record.matchedGroups || [],
    at
  };
  await env2.PAPER_KV.put(
    "fb:" + tag + ":" + code + ":" + Date.now().toString(36),
    JSON.stringify(voteRecord),
    { expirationTtl: 86400 * RUN_LOG_TTL_DAYS }
  );
  const summary = await getFeedbackSummary(env2);
  summary.total[vote] += 1;
  bump(summary.byDecision, record.decision || "unknown", vote);
  for (const group3 of record.matchedGroups || []) bump(summary.byGroup, group3, vote);
  summary.recent = [voteRecord, ...summary.recent].slice(0, FEEDBACK_RECENT_CAP);
  summary.updatedAt = at;
  await env2.PAPER_KV.put(FEEDBACK_AGG_KEY, JSON.stringify(summary), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS
  });
  return summary;
}
__name(recordFeedback, "recordFeedback");

// src/services/relevance.ts
var FIELD_WEIGHT_TITLE = 3;
var FIELD_WEIGHT_ABSTRACT = 2;
var FIELD_WEIGHT_VENUE = 0.5;
var CORE_BONUS = 2;
var DISTINCT_TERM_BONUS = 0.5;
var MAX_GROUP_SCORE = 5;
var SOFT_PENALTY_PER_TERM = 3;
var SOFT_PENALTY_CAP = 6;
var THRESHOLD_STRONG = 8;
var THRESHOLD_ACCEPT = 5;
var THRESHOLD_REVIEW = 3;
var EMPTY_ABSTRACT_PENALTY = 1;
var STRICT_ARXIV_SCORE = 9;
var KEYWORD_FLOOR = THRESHOLD_ACCEPT;
var WORD_SYNONYMS = {
  mmwave: "mm wave",
  millimetre: "millimeter",
  micrometre: "micrometer",
  metre: "meter",
  centre: "center",
  fibre: "fiber",
  modelling: "modeling",
  optimisation: "optimization",
  analyse: "analyze",
  thz: "terahertz",
  tHz: "terahertz"
};
function stemWord(word) {
  if (word.length <= 3) return word;
  if (/(ss|us|is|ics)$/.test(word)) return word;
  if (word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}
__name(stemWord, "stemWord");
function normalizeText(input) {
  if (!input) return " ";
  const cleaned = input.toLowerCase().replace(/[-_/]/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return " ";
  const words = cleaned.split(" ").map((word) => {
    const synonym = WORD_SYNONYMS[word] ?? word;
    return synonym.split(" ").map(stemWord).join(" ");
  });
  return " " + words.join(" ") + " ";
}
__name(normalizeText, "normalizeText");
function phraseMatch(term, normalizedText) {
  return normalizedText.includes(" " + term + " ");
}
__name(phraseMatch, "phraseMatch");
function isCoreSection(name) {
  return name.startsWith("include.") && name.endsWith("_core");
}
__name(isCoreSection, "isCoreSection");
function compileTerms(section) {
  if (!section) return [];
  return section.terms.map((term) => ({ raw: term, text: normalizeText(term).trim() }));
}
__name(compileTerms, "compileTerms");
function compileTaxonomy(taxonomy, categoryPolicy = RF_CATEGORY_POLICY) {
  const groups = [];
  const context2 = [];
  let hardTitle = [];
  let softAbstract = [];
  let excludedTitles = [];
  for (const section of Object.values(taxonomy.sections)) {
    switch (section.role) {
      case "context":
        context2.push(...compileTerms(section));
        break;
      case "hard_title":
        hardTitle = hardTitle.concat(compileTerms(section));
        break;
      case "soft_abstract":
        softAbstract = softAbstract.concat(compileTerms(section));
        break;
      case "titles":
        excludedTitles = excludedTitles.concat(compileTerms(section));
        break;
      case "search":
        break;
      default:
        groups.push({ name: section.name, role: section.role, terms: compileTerms(section) });
    }
  }
  return {
    groups,
    context: context2,
    hardTitle,
    softAbstract,
    excludedTitles,
    priorityArxiv: categoryPolicy ? new Set(categoryPolicy.priority.map((c) => c.toLowerCase())) : null,
    conditionalArxiv: categoryPolicy ? new Set(categoryPolicy.conditional.map((c) => c.toLowerCase())) : null
  };
}
__name(compileTaxonomy, "compileTaxonomy");
function bestFieldWeight(term, title2, abstract, venue) {
  let weight = 0;
  if (phraseMatch(term.text, title2)) weight = Math.max(weight, FIELD_WEIGHT_TITLE);
  if (phraseMatch(term.text, abstract)) weight = Math.max(weight, FIELD_WEIGHT_ABSTRACT);
  if (phraseMatch(term.text, venue)) weight = Math.max(weight, FIELD_WEIGHT_VENUE);
  return weight;
}
__name(bestFieldWeight, "bestFieldWeight");
function scorePaper(paper, compiled) {
  const title2 = normalizeText(paper.title);
  const abstract = normalizeText(paper.abstract);
  const venue = normalizeText(paper.journal || paper.source);
  for (const term of compiled.hardTitle) {
    if (phraseMatch(term.text, title2)) {
      return reject(paper, 0, [], "hard negative in title: " + term.raw);
    }
  }
  for (const term of compiled.excludedTitles) {
    if (title2.includes(term.text)) {
      return reject(paper, 0, [], "excluded title: " + term.raw);
    }
  }
  const rfContext = compiled.context.some((term) => phraseMatch(term.text, title2)) || compiled.context.some((term) => phraseMatch(term.text, abstract)) || compiled.context.some((term) => phraseMatch(term.text, venue));
  const groupScores = [];
  let anchorFound = false;
  let coreInTitleOrAbstract = false;
  let conditionalMatched = false;
  let keywordHit = false;
  for (const group3 of compiled.groups) {
    const isWeak = group3.role === "weak_anchor";
    if (isWeak && !rfContext) continue;
    const matched = [];
    let best = 0;
    for (const term of group3.terms) {
      const weight = bestFieldWeight(term, title2, abstract, venue);
      if (weight > 0) {
        matched.push(term.raw);
        best = Math.max(best, weight);
        if (isCoreSection(group3.name) && weight >= FIELD_WEIGHT_ABSTRACT) {
          coreInTitleOrAbstract = true;
        }
      }
    }
    if (best === 0) continue;
    if (group3.role === "conditional") {
      conditionalMatched = true;
    } else {
      if (group3.role === "keyword" && best >= FIELD_WEIGHT_ABSTRACT) keywordHit = true;
      anchorFound = true;
    }
    const bonus = matched.length >= 2 ? DISTINCT_TERM_BONUS : 0;
    groupScores.push({
      name: group3.name,
      score: Math.min(best + bonus, MAX_GROUP_SCORE),
      matched
    });
  }
  if (!anchorFound) {
    return reject(
      paper,
      0,
      [],
      conditionalMatched ? "only conditional topics matched, no specific anchor" : "no specific anchor matched"
    );
  }
  let total = groupScores.reduce((sum, group3) => sum + group3.score, 0);
  if (coreInTitleOrAbstract) total += CORE_BONUS;
  if (keywordHit) total = Math.max(total, KEYWORD_FLOOR);
  const softHits = compiled.softAbstract.filter((term) => phraseMatch(term.text, abstract));
  if (softHits.length > 0) {
    total -= Math.min(SOFT_PENALTY_PER_TERM * softHits.length, SOFT_PENALTY_CAP);
  }
  total = Math.round(total * 10) / 10;
  const matchedGroups = groupScores.map((group3) => group3.name.replace(/^include\./, ""));
  const category = (paper.category || "").toLowerCase();
  const gate = compiled.priorityArxiv && compiled.conditionalArxiv;
  const isArxiv = !!gate && paper.source.toLowerCase().includes("arxiv") && !!category;
  const isStrictCategory = isArxiv && !compiled.priorityArxiv.has(category) && !compiled.conditionalArxiv.has(category);
  const strongBlocked = isArxiv && compiled.conditionalArxiv.has(category) && !coreInTitleOrAbstract;
  let acceptThreshold = THRESHOLD_ACCEPT;
  if (paper.abstract.trim() === "") acceptThreshold += EMPTY_ABSTRACT_PENALTY;
  if (strongBlocked) acceptThreshold = Math.max(acceptThreshold, THRESHOLD_STRONG);
  let decision;
  if (total >= THRESHOLD_STRONG) decision = "strong_accept";
  else if (total >= acceptThreshold) decision = "accept";
  else if (total >= THRESHOLD_REVIEW) decision = "review";
  else decision = "reject";
  if (strongBlocked && decision === "strong_accept") decision = "accept";
  if (isStrictCategory && total < STRICT_ARXIV_SCORE) {
    decision = total >= THRESHOLD_REVIEW ? "review" : "reject";
  }
  if (keywordHit && total >= KEYWORD_FLOOR && (decision === "review" || decision === "reject")) {
    decision = "accept";
  }
  const reason = decision === "reject" ? "low score" : matchedGroups.join(", ") + (softHits.length ? " (penalty: " + softHits.map((t) => t.raw).join(", ") + ")" : "");
  return { ...paper, score: total, decision, matchedGroups, reason };
}
__name(scorePaper, "scorePaper");
function reject(paper, score, matchedGroups, reason) {
  return { ...paper, score, decision: "reject", matchedGroups, reason };
}
__name(reject, "reject");
function isSendable(scored) {
  return scored.decision === "strong_accept" || scored.decision === "accept";
}
__name(isSendable, "isSendable");
function countDecisions(scored) {
  const counts = { strong_accept: 0, accept: 0, review: 0, reject: 0 };
  for (const paper of scored) counts[paper.decision] += 1;
  return counts;
}
__name(countDecisions, "countDecisions");

// src/services/review.ts
var STOPWORDS = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "over",
  "under",
  "using",
  "based",
  "via",
  "this",
  "that",
  "these",
  "those",
  "their",
  "its",
  "our",
  "new",
  "novel",
  "toward",
  "towards",
  "study",
  "analysis",
  "approach",
  "method",
  "methods",
  "results",
  "paper",
  "design",
  "performance",
  "system",
  "systems",
  "application",
  "applications",
  "review",
  "using",
  "can",
  "may",
  "are",
  "was",
  "were",
  "has",
  "have",
  "been",
  "not",
  "but"
]);
function isContentWord(word) {
  return word.length >= 3 && !STOPWORDS.has(word) && !/^\d+$/.test(word);
}
__name(isContentWord, "isContentWord");
function extractCandidateTerms(paper, taxonomy, limit = 3) {
  const existing = /* @__PURE__ */ new Set();
  for (const section of Object.values(taxonomy.sections)) {
    for (const term of section.terms) {
      const normalised = normalizeText(term).trim();
      if (normalised) existing.add(normalised);
    }
  }
  const titleWords = normalizeText(paper.title).trim().split(" ").filter(Boolean);
  const abstractText = " " + normalizeText(paper.abstract).trim() + " ";
  const counts = /* @__PURE__ */ new Map();
  for (let size = 2; size <= 3; size++) {
    for (let i = 0; i + size <= titleWords.length; i++) {
      const words = titleWords.slice(i, i + size);
      if (!words.every(isContentWord)) continue;
      const phrase = words.join(" ");
      if (phrase.length < 8) continue;
      if (existing.has(phrase)) continue;
      let covered = false;
      for (const term of existing) {
        if (term.includes(phrase) || phrase.includes(term)) {
          covered = true;
          break;
        }
      }
      if (covered) continue;
      const occurrences = abstractText.split(" " + phrase + " ").length - 1;
      if (occurrences < 1) continue;
      counts.set(phrase, size * 10 + occurrences);
    }
  }
  const preferred = paper.matchedGroups && paper.matchedGroups.length > 0 ? "include." + paper.matchedGroups[0] : fallbackSection(taxonomy);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, limit).map(([term, score]) => ({ term, section: preferred, score }));
}
__name(extractCandidateTerms, "extractCandidateTerms");
function fallbackSection(taxonomy) {
  const anchors = Object.values(taxonomy.sections).filter((s) => s.role === "anchor").map((s) => s.name);
  return anchors.find((n) => n.endsWith("_core")) || anchors[0] || "include.core";
}
__name(fallbackSection, "fallbackSection");
function buildReviewCard(paper, index, total, body) {
  const score = typeof paper.score === "number" ? paper.score.toFixed(1) : "?";
  const header = `\u{1F50E} <b>Review ${index + 1}/${total}</b> \xB7 score ${score} \xB7 <i>not sent</i>`;
  const nav = [];
  if (index > 0) nav.push({ text: "\u25C0", callback_data: `rc|${index - 1}` });
  nav.push({ text: `${index + 1}/${total}`, callback_data: "noop" });
  if (index < total - 1) nav.push({ text: "\u25B6", callback_data: `rc|${index + 1}` });
  return {
    header,
    keyboard: {
      inline_keyboard: [
        [
          { text: "\u{1F44D} Publish", callback_data: `rv|1|${index}` },
          { text: "\u{1F44E} Keep out", callback_data: `rv|0|${index}` }
        ],
        nav
      ]
    }
  };
}
__name(buildReviewCard, "buildReviewCard");

// src/handlers/settings_ui.ts
function nextOnboardingStep(settings) {
  if (!settings.field) return "field";
  if (!settings.delivery) return "delivery";
  if (typeof settings.utcOffsetMinutes !== "number") return "offset";
  if (typeof settings.hour !== "number") return "hour";
  return "done";
}
__name(nextOnboardingStep, "nextOnboardingStep");
var COMMON_OFFSETS = [-480, -300, -180, 0, 60, 120, 180, 210, 240, 270, 330, 480];
function fieldLabel(field) {
  if (!field) return "RF / microwave / radar (default)";
  if (field === "custom") return "Custom (imported taxonomy)";
  return PRESETS[field].name;
}
__name(fieldLabel, "fieldLabel");
function fieldScreen(step) {
  const prefix = step ? `<b>Step ${step}/3 \xB7 Your field</b>
` : "<b>Your field</b>\n";
  const lines = PRESET_IDS.map((id) => `\u2022 <b>${escapeHtml(PRESETS[id].name)}</b> \u2014 ${escapeHtml(PRESETS[id].description)}`);
  return {
    text: prefix + "Which papers should I look for?\n\n" + lines.join("\n") + "\n\n<i>You can fine-tune the topic list later: /export, edit the .txt, send it back.</i>",
    keyboard: {
      inline_keyboard: [
        [
          { text: "RF / radar", callback_data: "s|p|rf" },
          { text: "Machine learning", callback_data: "s|p|ml" }
        ],
        [
          { text: "Biomedical", callback_data: "s|p|biomedical" },
          { text: "Blank", callback_data: "s|p|blank" }
        ]
      ]
    }
  };
}
__name(fieldScreen, "fieldScreen");
function presetConfirmScreen(presetId, currentTerms) {
  const name = PRESETS[presetId]?.name || presetId;
  return {
    text: `Switch to <b>${escapeHtml(name)}</b>?

This replaces your current topic list (${currentTerms} terms). Send /export first if you want to keep a copy.`,
    keyboard: {
      inline_keyboard: [
        [
          { text: "Replace it", callback_data: `s|pc|${presetId}` },
          { text: "Cancel", callback_data: "s|m|menu" }
        ]
      ]
    }
  };
}
__name(presetConfirmScreen, "presetConfirmScreen");
function deliveryScreen(step, channelTitle) {
  const prefix = step ? `<b>Step ${step}/3 \xB7 Where to send papers</b>
` : "<b>Where to send papers</b>\n";
  const channelLine = channelTitle ? `
<i>Channel already connected: ${escapeHtml(channelTitle)}</i>` : "";
  return {
    text: prefix + "\u2022 <b>This chat</b> \u2014 I send papers right here. Nothing else to set up.\n\u2022 <b>A channel</b> \u2014 I post to a Telegram channel you own (handy for sharing with a group)." + channelLine,
    keyboard: {
      inline_keyboard: [
        [
          { text: "This chat", callback_data: "s|d|chat" },
          { text: "A channel", callback_data: "s|d|channel" }
        ]
      ]
    }
  };
}
__name(deliveryScreen, "deliveryScreen");
function channelInstructions(botUsername2) {
  const who = botUsername2 ? `@${escapeHtml(botUsername2)}` : "this bot";
  return `\u{1F4E2} <b>Connect your channel</b>
Open your channel \u2192 <b>Administrators</b> \u2192 <b>Add admin</b> \u2192 search ${who} \u2192 allow <b>Post messages</b>.

I'll notice it automatically and confirm here \u2014 no channel ID needed. Until then, papers come to this chat.`;
}
__name(channelInstructions, "channelInstructions");
function offsetScreen(step) {
  const prefix = step ? `<b>Step ${step}/3 \xB7 Daily time</b>
` : "<b>Daily time</b>\n";
  const rows = [];
  for (let i = 0; i < COMMON_OFFSETS.length; i += 4) {
    rows.push(
      COMMON_OFFSETS.slice(i, i + 4).map((min) => ({
        text: min === 0 ? "UTC" : formatUtcOffset(min).replace("UTC", ""),
        callback_data: `s|o|${min}`
      }))
    );
  }
  return {
    text: prefix + "First, your time zone (UTC offset).\n<i>Not listed? Type it, e.g. <code>+3:30</code>, <code>-5</code> or <code>+5:45</code>.</i>",
    keyboard: { inline_keyboard: rows }
  };
}
__name(offsetScreen, "offsetScreen");
function hourScreen(offsetMinutes) {
  const rows = [];
  for (let start = 0; start < 24; start += 6) {
    const row = [];
    for (let h = start; h < start + 6; h++) {
      row.push({ text: `${String(h).padStart(2, "0")}:00`, callback_data: `s|h|${h}` });
    }
    rows.push(row);
  }
  return {
    text: `Now the hour for the daily digest (your time, ${escapeHtml(formatUtcOffset(offsetMinutes))}):`,
    keyboard: { inline_keyboard: rows }
  };
}
__name(hourScreen, "hourScreen");
function describeDelivery(settings, target) {
  if (!target) return "nowhere yet (claim the bot first)";
  if (target.kind === "channel") return settings.channelTitle ? `channel \u201C${escapeHtml(settings.channelTitle)}\u201D` : "your channel";
  if (target.fallback) return "this chat (waiting for you to add me to a channel)";
  return "this chat";
}
__name(describeDelivery, "describeDelivery");
function describeSchedule(settings) {
  const { offset, hour } = scheduleOf(settings);
  return `${String(hour).padStart(2, "0")}:00 ${formatUtcOffset(offset)}`;
}
__name(describeSchedule, "describeSchedule");
function settingsMenu(settings, target, note = "") {
  return {
    text: (note ? note + "\n\n" : "") + `\u2699\uFE0F <b>Settings</b>
<b>Field:</b> ${escapeHtml(fieldLabel(settings.field))}
<b>Papers go to:</b> ${describeDelivery(settings, target)}
<b>Daily digest:</b> ${escapeHtml(describeSchedule(settings))}`,
    keyboard: {
      inline_keyboard: [
        [
          { text: "Field", callback_data: "s|m|field" },
          { text: "Delivery", callback_data: "s|m|delivery" },
          { text: "Time", callback_data: "s|m|time" }
        ],
        [{ text: "\u{1F50D} Run a scan now", callback_data: "s|scan" }]
      ]
    }
  };
}
__name(settingsMenu, "settingsMenu");
function doneScreen(settings, target, blank) {
  const summary = `\u2705 <b>All set!</b>
<b>Field:</b> ${escapeHtml(fieldLabel(settings.field))}
<b>Papers go to:</b> ${describeDelivery(settings, target)}
<b>Daily digest:</b> ${escapeHtml(describeSchedule(settings))}

Change any of this with /settings. /help lists every command.`;
  if (blank) {
    return {
      text: summary + "\n\n<b>No topics yet.</b> Pick a preset in /settings, or /export the blank file, fill it in and send it back as a .txt.",
      keyboard: { inline_keyboard: [[{ text: "Settings", callback_data: "s|m|menu" }]] }
    };
  }
  return {
    text: summary,
    keyboard: {
      inline_keyboard: [
        [{ text: "\u{1F50D} Run first scan", callback_data: "s|scan" }],
        [{ text: "Settings", callback_data: "s|m|menu" }]
      ]
    }
  };
}
__name(doneScreen, "doneScreen");
var NO_TOPICS_MESSAGE = "\u{1F4ED} <b>No topics yet.</b>\nChoose a field with /settings, or /export the topic file, fill it in and send it back as a .txt.";

// package.json
var package_default = {
  name: "paperboy",
  version: "1.2.0",
  description: "Self-hosted Telegram paper digest: fetches new papers, filters them with an editable relevance taxonomy, sends the relevant ones to your chat or channel. Runs on Cloudflare Workers (free plan).",
  main: "src/index.ts",
  scripts: {
    dev: "wrangler dev --test-scheduled",
    deploy: "wrangler deploy",
    "deploy:dry": "wrangler deploy --dry-run",
    tail: "wrangler tail",
    "kv:create": "wrangler kv namespace create PAPER_KV",
    "kv:create:preview": "wrangler kv namespace create PAPER_KV --preview",
    "secret:bot": "wrangler secret put TELEGRAM_BOT_TOKEN",
    test: "vitest run --passWithNoTests",
    typecheck: "tsc --noEmit",
    "release:bundle": "node scripts/release-bundle.mjs"
  },
  keywords: [
    "cloudflare-workers",
    "telegram-bot",
    "arxiv",
    "crossref",
    "semantic-scholar",
    "research-papers",
    "paper-digest"
  ],
  author: "mmd-kad",
  license: "MIT",
  private: true,
  devDependencies: {
    "@cloudflare/workers-types": "^5.20261103.1",
    typescript: "^5.6.0",
    vitest: "^2.1.0",
    wrangler: "^4.157.0"
  },
  engines: {
    node: ">=18"
  },
  cloudflare: {
    bindings: {
      PAPER_KV: {
        description: "Storage for the bot's settings, topic list, run history and votes. Created automatically."
      },
      TELEGRAM_BOT_TOKEN: {
        description: "Your bot token from @BotFather (Telegram \u2192 @BotFather \u2192 /newbot). Looks like 123456789:AA\u2026"
      },
      OWNER_ID: {
        description: "Optional. Your Telegram numeric user ID (send /start to @userinfobot to get it). If set, only you can use the bot and no claim step is needed. Leave it as none to claim the bot on the /setup page instead."
      },
      LOG_LEVEL: {
        description: "Log detail: debug, info, warn or error. Leave as info."
      }
    }
  }
};

// src/version.ts
var VERSION = package_default.version;

// src/services/update.ts
var UPDATE_NOTIFIED_KEY = "update:notified";
var UPDATE_PENDING_KEY = "update:pending";
var GITHUB_KEY = "secret:github_connection";
var REPO_CHOICES_KEY = "update:repo_choices";
var DEFAULT_UPSTREAM_REPO = "mmd-kad/Paper-Boy";
var DEFAULT_UPSTREAM_BRANCH = "main";
var MANIFEST_PATH = "update/manifest.json";
var VERSION_PATH = "update/version.json";
var BUNDLE_PATH = "update/bundle.json";
var PENDING_HINT_AFTER_MS = 2 * 3600 * 1e3;
var PENDING_GIVE_UP_MS = 3 * 86400 * 1e3;
var GITHUB_API = "https://api.github.com";
var GITHUB_RAW = "https://raw.githubusercontent.com";
var USER_AGENT = "paperboy-updater (+https://github.com/mmd-kad/Paper-Boy)";
var REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
var BRANCH_RE = /^[A-Za-z0-9_./-]+$/;
function parseVersion(v) {
  const m = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || "" };
}
__name(parseVersion, "parseVersion");
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] > y.nums[i] ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}
__name(compareVersions, "compareVersions");
function isNewer(remote, local = VERSION) {
  return compareVersions(remote, local) > 0;
}
__name(isNewer, "isNewer");
var WORKER_PATH = "update/worker.js";
function parseVersionInfo(raw) {
  const v = raw;
  if (!v || typeof v !== "object") return null;
  if (!parseVersion(v.version)) return null;
  if (typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256)) return null;
  if (v.bundle !== BUNDLE_PATH) return null;
  return {
    version: v.version,
    released: typeof v.released === "string" ? v.released : void 0,
    notes: Array.isArray(v.notes) ? v.notes.filter((n) => typeof n === "string").slice(0, 15) : [],
    bundle: v.bundle,
    sha256: v.sha256,
    wrangler_changes: Array.isArray(v.wrangler_changes) ? v.wrangler_changes.filter((n) => typeof n === "string").slice(0, 10) : void 0,
    ...v.worker === WORKER_PATH && typeof v.worker_sha256 === "string" && /^[0-9a-f]{64}$/.test(v.worker_sha256) ? {
      worker: v.worker,
      worker_sha256: v.worker_sha256,
      main_module: typeof v.main_module === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(v.main_module) ? v.main_module : "worker.js",
      compatibility_date: typeof v.compatibility_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.compatibility_date) ? v.compatibility_date : void 0,
      compatibility_flags: Array.isArray(v.compatibility_flags) ? v.compatibility_flags.filter((f) => typeof f === "string" && /^[a-z0-9_]{1,64}$/.test(f)).slice(0, 20) : void 0
    } : {}
  };
}
__name(parseVersionInfo, "parseVersionInfo");
function upstreamOf(env2) {
  const repo = String(env2.UPSTREAM_REPO || "").trim();
  const branch = String(env2.UPSTREAM_BRANCH || "").trim();
  return {
    repo: REPO_RE.test(repo) ? repo : DEFAULT_UPSTREAM_REPO,
    branch: BRANCH_RE.test(branch) ? branch : DEFAULT_UPSTREAM_BRANCH
  };
}
__name(upstreamOf, "upstreamOf");
async function fetchLatestVersion(env2, ref2) {
  const { repo, branch } = upstreamOf(env2);
  try {
    const res = await fetch(`${GITHUB_RAW}/${repo}/${ref2 || branch}/${VERSION_PATH}`, {
      headers: { "User-Agent": USER_AGENT, "Cache-Control": "no-cache" }
    });
    if (!res.ok) return null;
    return parseVersionInfo(await res.json());
  } catch {
    return null;
  }
}
__name(fetchLatestVersion, "fetchLatestVersion");
function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(toHex, "toHex");
async function sha256Hex(bytes) {
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}
__name(sha256Hex, "sha256Hex");
async function gitBlobSha(text) {
  const body = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(header.length + body.length);
  all.set(header, 0);
  all.set(body, header.length);
  return toHex(await crypto.subtle.digest("SHA-1", all));
}
__name(gitBlobSha, "gitBlobSha");
function looksLikeGitHubToken(text) {
  return /^(github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{20,255})$/.test(String(text || "").trim());
}
__name(looksLikeGitHubToken, "looksLikeGitHubToken");
function redactSecrets(text) {
  return String(text || "").replace(/(github_pat_|gh[pousr]_)[A-Za-z0-9_]{8,}/g, "$1[redacted]").replace(/[A-Za-z0-9_-]{36,}/g, "[redacted]");
}
__name(redactSecrets, "redactSecrets");
async function loadConnection(env2) {
  const envToken = String(env2.GITHUB_TOKEN || "").trim();
  const envRepo = String(env2.GITHUB_REPO || "").trim();
  if (envToken && REPO_RE.test(envRepo)) return { token: envToken, repo: envRepo, source: "env" };
  const raw = await env2.PAPER_KV.get(GITHUB_KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (typeof c.token === "string" && c.token && typeof c.repo === "string" && REPO_RE.test(c.repo)) {
      return { token: c.token, repo: c.repo, source: "kv", connectedAt: c.connectedAt };
    }
  } catch {
  }
  return null;
}
__name(loadConnection, "loadConnection");
async function saveConnection(env2, token, repo) {
  await env2.PAPER_KV.put(GITHUB_KEY, JSON.stringify({ token, repo, connectedAt: (/* @__PURE__ */ new Date()).toISOString() }));
}
__name(saveConnection, "saveConnection");
async function deleteConnection(env2) {
  await env2.PAPER_KV.delete(GITHUB_KEY);
  await env2.PAPER_KV.delete(REPO_CHOICES_KEY);
}
__name(deleteConnection, "deleteConnection");
async function gh(token, method, path, body, accept = "application/vnd.github+json") {
  const res = await fetch(`${GITHUB_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": USER_AGENT,
      ...body !== void 0 ? { "Content-Type": "application/json" } : {}
    },
    body: body !== void 0 ? JSON.stringify(body) : void 0
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
  }
  const rateLimited = res.status === 429 || res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(String(data?.message || "")));
  return { status: res.status, data, rateLimited };
}
__name(gh, "gh");
async function discoverRepos(token) {
  const list = await gh(token, "GET", "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator");
  if (list.status === 401) return { ok: false, code: "bad_token" };
  if (list.rateLimited) return { ok: false, code: "rate_limited" };
  if (list.status !== 200 || !Array.isArray(list.data)) return { ok: false, code: "error", detail: `GitHub said ${list.status}` };
  const names = list.data.map((r) => String(r.full_name || "")).filter((n) => REPO_RE.test(n));
  const likely = /* @__PURE__ */ __name((n) => /paper.?(sift|boy)/i.test(n) ? 0 : 1, "likely");
  const candidates = [...names].sort((a, b) => likely(a) - likely(b)).slice(0, 6);
  const found = [];
  for (const repo of candidates) {
    const pkg = await gh(token, "GET", `/repos/${repo}/contents/package.json`, void 0, "application/vnd.github.raw+json");
    if (pkg.rateLimited) break;
    if (pkg.status !== 200) continue;
    const parsed = typeof pkg.data === "string" ? safeJson(pkg.data) : pkg.data;
    if (parsed && (parsed.name === "paperboy" || parsed.name === "papersift")) found.push(repo);
  }
  return found.length ? { ok: true, repos: found } : { ok: false, code: "none_found" };
}
__name(discoverRepos, "discoverRepos");
function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
__name(safeJson, "safeJson");
async function checkWriteAccess(token, repo) {
  const r = await gh(token, "POST", `/repos/${repo}/git/blobs`, { content: "paperboy write check", encoding: "utf-8" });
  if (r.status === 201) return "ok";
  if (r.status === 401) return "bad_token";
  if (r.rateLimited) return "rate_limited";
  return "no_write";
}
__name(checkWriteAccess, "checkWriteAccess");
function isProtectedPath(path) {
  return path === "wrangler.toml" || path === "wrangler.jsonc" || path === "wrangler.json" || path.startsWith(".dev.vars") || path.startsWith(".github/") || path.startsWith(".git/") || path.includes("..") || path.startsWith("/");
}
__name(isProtectedPath, "isProtectedPath");
function planUpdate(args) {
  const existing = new Map(args.tree.filter((e) => e.type === "blob").map((e) => [e.path, e]));
  const entries = [];
  const changed = [];
  const added = [];
  const deleted = [];
  const newPaths = Object.keys(args.files).filter((p) => !isProtectedPath(p) && !p.startsWith("update/")).sort();
  for (const path of newPaths) {
    const current = existing.get(path);
    if (current && current.sha === args.blobShas[path]) continue;
    const mode = current?.mode === "100755" ? "100755" : "100644";
    entries.push({ path, mode, type: "blob", content: args.files[path] });
    (current ? changed : added).push(path);
  }
  const keep = new Set(newPaths);
  for (const path of args.previousManifest) {
    if (typeof path !== "string" || isProtectedPath(path) || path.startsWith("update/")) continue;
    if (keep.has(path) || !existing.has(path)) continue;
    entries.push({ path, mode: existing.get(path).mode || "100644", type: "blob", sha: null });
    deleted.push(path);
  }
  if (entries.length > 0) {
    entries.push({ path: MANIFEST_PATH, mode: "100644", type: "blob", content: JSON.stringify(newPaths, null, 2) + "\n" });
    entries.push({ path: VERSION_PATH, mode: "100644", type: "blob", content: args.versionText });
    if (existing.has(BUNDLE_PATH)) entries.push({ path: BUNDLE_PATH, mode: "100644", type: "blob", sha: null });
  }
  return { entries, changed, added, deleted };
}
__name(planUpdate, "planUpdate");
function ghFailure(r, what, notFound = "not_found") {
  if (r.status === 401) return { ok: false, code: "bad_token" };
  if (r.rateLimited) return { ok: false, code: "rate_limited" };
  if (r.status === 404) return { ok: false, code: notFound, detail: what };
  if (r.status === 403) return { ok: false, code: "no_access", detail: what };
  if (r.status === 409 || r.status === 422) return { ok: false, code: "conflict", detail: `${what}: ${r.data?.message || r.status}` };
  return { ok: false, code: "error", detail: `${what}: GitHub said ${r.status}` };
}
__name(ghFailure, "ghFailure");
async function applyUpdate(env2, conn) {
  const { repo: upstream, branch: upstreamBranch } = upstreamOf(env2);
  const token = conn.token;
  const head = await gh(token, "GET", `/repos/${upstream}/commits/${encodeURIComponent(upstreamBranch)}`);
  if (head.status !== 200 || typeof head.data?.sha !== "string") {
    const f = ghFailure(head, "upstream commit");
    return f.ok === false && (f.code === "bad_token" || f.code === "rate_limited") ? f : { ok: false, code: "upstream", detail: "could not read the Paperboy release" };
  }
  const pinned = head.data.sha;
  const info3 = await fetchLatestVersion(env2, pinned);
  if (!info3) return { ok: false, code: "upstream", detail: "no valid update/version.json in the release" };
  if (!isNewer(info3.version)) return { ok: false, code: "up_to_date" };
  let bundleBytes;
  try {
    const res = await fetch(`${GITHUB_RAW}/${upstream}/${pinned}/${BUNDLE_PATH}`, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return { ok: false, code: "upstream", detail: `bundle download failed (${res.status})` };
    bundleBytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    return { ok: false, code: "upstream", detail: "bundle download failed" };
  }
  if (await sha256Hex(bundleBytes) !== info3.sha256) return { ok: false, code: "hash_mismatch" };
  const bundle = safeJson(new TextDecoder().decode(bundleBytes));
  if (!bundle || bundle.version !== info3.version || !bundle.files || typeof bundle.files !== "object") {
    return { ok: false, code: "upstream", detail: "bundle does not match version.json" };
  }
  const files = {};
  for (const [path, content] of Object.entries(bundle.files)) if (typeof content === "string") files[path] = content;
  const repoInfo = await gh(token, "GET", `/repos/${conn.repo}`);
  if (repoInfo.status !== 200) return ghFailure(repoInfo, "your repository");
  const branch = String(repoInfo.data?.default_branch || "main");
  const ref2 = await gh(token, "GET", `/repos/${conn.repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  if (ref2.status !== 200) return ghFailure(ref2, "your branch");
  const parent = String(ref2.data?.object?.sha || "");
  const commit = await gh(token, "GET", `/repos/${conn.repo}/git/commits/${parent}`);
  if (commit.status !== 200) return ghFailure(commit, "your latest commit");
  const baseTree = String(commit.data?.tree?.sha || "");
  const tree = await gh(token, "GET", `/repos/${conn.repo}/git/trees/${baseTree}?recursive=1`);
  if (tree.status !== 200) return ghFailure(tree, "your files");
  if (tree.data?.truncated) return { ok: false, code: "error", detail: "your repository is too large to update automatically" };
  const entries = Array.isArray(tree.data?.tree) ? tree.data.tree : [];
  let previousManifest = [];
  const manifestEntry = entries.find((e) => e.path === MANIFEST_PATH && e.type === "blob");
  if (manifestEntry?.sha) {
    const blob = await gh(token, "GET", `/repos/${conn.repo}/git/blobs/${manifestEntry.sha}`);
    if (blob.status === 200 && typeof blob.data?.content === "string") {
      const parsed = safeJson(atob(blob.data.content.replace(/\s+/g, "")));
      if (Array.isArray(parsed)) previousManifest = parsed.filter((p) => typeof p === "string");
    }
  }
  const blobShas = {};
  for (const [path, content] of Object.entries(files)) blobShas[path] = await gitBlobSha(content);
  const versionText2 = JSON.stringify(info3, null, 2) + "\n";
  const plan = planUpdate({ files, blobShas, tree: entries, previousManifest, versionText: versionText2 });
  if (plan.entries.length === 0) return { ok: false, code: "up_to_date" };
  const newTree = await gh(token, "POST", `/repos/${conn.repo}/git/trees`, { base_tree: baseTree, tree: plan.entries });
  if (newTree.status !== 201) return ghFailure(newTree, "writing files", "no_access");
  const newCommit = await gh(token, "POST", `/repos/${conn.repo}/git/commits`, {
    message: `Update Paperboy to v${info3.version}`,
    tree: newTree.data.sha,
    parents: [parent]
  });
  if (newCommit.status !== 201) return ghFailure(newCommit, "creating the commit", "no_access");
  const moved = await gh(token, "PATCH", `/repos/${conn.repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    sha: newCommit.data.sha,
    force: false
  });
  if (moved.status !== 200) return ghFailure(moved, "updating your branch", "no_access");
  return {
    ok: true,
    version: info3.version,
    commit: String(newCommit.data.sha),
    changed: plan.changed.length,
    added: plan.added.length,
    deleted: plan.deleted.length,
    wranglerChanges: info3.wrangler_changes || []
  };
}
__name(applyUpdate, "applyUpdate");
async function setPendingUpdate(env2, p) {
  await env2.PAPER_KV.put(UPDATE_PENDING_KEY, JSON.stringify(p), { expirationTtl: 7 * 86400 });
}
__name(setPendingUpdate, "setPendingUpdate");
function decidePending(p, running, now) {
  if (!p) return { kind: "none" };
  if (compareVersions(running, p.target) >= 0) return { kind: "confirm", pending: p };
  if (now - p.requestedAt > PENDING_GIVE_UP_MS) return { kind: "expire", pending: p };
  if (!p.hinted && now - p.requestedAt > PENDING_HINT_AFTER_MS) return { kind: "hint", pending: p };
  return { kind: "none" };
}
__name(decidePending, "decidePending");
async function loadPending(env2) {
  const raw = await env2.PAPER_KV.get(UPDATE_PENDING_KEY);
  if (!raw) return null;
  const p = safeJson(raw);
  return p && typeof p.target === "string" && typeof p.chatId === "number" ? p : null;
}
__name(loadPending, "loadPending");
async function shouldNotify(env2, info3) {
  if (!info3 || !isNewer(info3.version)) return false;
  return await env2.PAPER_KV.get(UPDATE_NOTIFIED_KEY) !== info3.version;
}
__name(shouldNotify, "shouldNotify");
async function markNotified(env2, version2) {
  await env2.PAPER_KV.put(UPDATE_NOTIFIED_KEY, version2, { expirationTtl: 180 * 86400 });
}
__name(markNotified, "markNotified");
function tokenCreationUrl() {
  const description = "Lets your Paperboy bot update its own code. Under Repository access choose Only select repositories and pick your Paperboy repository.";
  return `https://github.com/settings/personal-access-tokens/new?name=Paperboy+updates&description=${encodeURIComponent(description)}&expires_in=366&contents=write`;
}
__name(tokenCreationUrl, "tokenCreationUrl");

// src/services/cf_update.ts
var CF_KEY = "secret:cloudflare_connection";
var CF_CHOICES_KEY = "update:cf_choices";
var CF_API = "https://api.cloudflare.com/client/v4";
var GITHUB_RAW2 = "https://raw.githubusercontent.com";
var USER_AGENT2 = "paperboy-updater (+https://github.com/mmd-kad/Paper-Boy)";
var ACCOUNT_RE = /^[0-9a-f]{32}$/;
var SCRIPT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
function looksLikeCloudflareToken(text) {
  return /^[A-Za-z0-9_-]{30,120}$/.test(String(text || "").trim());
}
__name(looksLikeCloudflareToken, "looksLikeCloudflareToken");
function cloudflareTokenUrl() {
  const perms = encodeURIComponent(JSON.stringify([{ key: "workers_scripts", type: "edit" }]));
  return `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${perms}&accountId=%2A&zoneId=all&name=${encodeURIComponent("Paperboy updates")}`;
}
__name(cloudflareTokenUrl, "cloudflareTokenUrl");
function scriptNameFromOrigin(origin) {
  try {
    const host = new URL(String(origin || "")).hostname.toLowerCase();
    const parts = host.split(".");
    if (parts.length === 4 && parts[2] === "workers" && parts[3] === "dev" && SCRIPT_RE.test(parts[0])) return parts[0];
  } catch {
  }
  return null;
}
__name(scriptNameFromOrigin, "scriptNameFromOrigin");
async function loadCfConnection(env2) {
  const t = String(env2.CF_API_TOKEN || "").trim();
  const a = String(env2.CF_ACCOUNT_ID || "").trim();
  const s = String(env2.CF_SCRIPT_NAME || "").trim();
  if (t && ACCOUNT_RE.test(a) && SCRIPT_RE.test(s)) return { token: t, accountId: a, scriptName: s, source: "env" };
  const raw = await env2.PAPER_KV.get(CF_KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (typeof c.token === "string" && c.token && ACCOUNT_RE.test(c.accountId) && SCRIPT_RE.test(c.scriptName)) {
      return { token: c.token, accountId: c.accountId, scriptName: c.scriptName, source: "kv" };
    }
  } catch {
  }
  return null;
}
__name(loadCfConnection, "loadCfConnection");
async function saveCfConnection(env2, c) {
  await env2.PAPER_KV.put(CF_KEY, JSON.stringify({ ...c, connectedAt: (/* @__PURE__ */ new Date()).toISOString() }));
}
__name(saveCfConnection, "saveCfConnection");
async function deleteCfConnection(env2) {
  await env2.PAPER_KV.delete(CF_KEY);
  await env2.PAPER_KV.delete(CF_CHOICES_KEY);
}
__name(deleteCfConnection, "deleteCfConnection");
async function cf(token, method, path, body, contentType) {
  const headers = { Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT2 };
  if (contentType) headers["Content-Type"] = contentType;
  try {
    const res = await fetch(`${CF_API}${path}`, { method, headers, body: body ?? void 0 });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  }
}
__name(cf, "cf");
function failure(r) {
  if (r.status === 401) return "bad_token";
  if (r.status === 403) return "no_access";
  if (r.status === 404) return "not_found";
  if (r.status === 429) return "rate_limited";
  return "error";
}
__name(failure, "failure");
async function discoverCfTarget(token, origin) {
  const accounts = await cf(token, "GET", "/accounts?per_page=50");
  if (accounts.status !== 200 || !Array.isArray(accounts.data?.result)) return { ok: false, code: failure(accounts) };
  const list = accounts.data.result.filter((a) => typeof a?.id === "string" && ACCOUNT_RE.test(a.id)).slice(0, 5);
  if (list.length === 0) return { ok: false, code: "none_found" };
  const guess = scriptNameFromOrigin(origin);
  const found = [];
  for (const a of list) {
    if (guess) {
      const s = await cf(token, "GET", `/accounts/${a.id}/workers/scripts/${guess}/settings`);
      if (s.status === 200 && hasPaperKv(s.data?.result)) {
        found.push({ accountId: a.id, scriptName: guess, label: `${guess} (${String(a.name || a.id).slice(0, 30)})` });
        continue;
      }
      if (s.status === 401) return { ok: false, code: "bad_token" };
    }
    const scripts = await cf(token, "GET", `/accounts/${a.id}/workers/scripts`);
    if (scripts.status === 200 && Array.isArray(scripts.data?.result)) {
      for (const sc of scripts.data.result.slice(0, 10)) {
        const name = String(sc?.id || "");
        if (SCRIPT_RE.test(name) && name !== guess) found.push({ accountId: a.id, scriptName: name, label: `${name} (${String(a.name || a.id).slice(0, 30)})` });
      }
    }
  }
  const exact = found.filter((f) => f.scriptName === guess);
  if (exact.length === 1) return { ok: true, accountId: exact[0].accountId, scriptName: exact[0].scriptName };
  if (found.length === 0) return { ok: false, code: "none_found" };
  return { ok: true, choose: found.slice(0, 8) };
}
__name(discoverCfTarget, "discoverCfTarget");
function hasPaperKv(settings) {
  return Array.isArray(settings?.bindings) && settings.bindings.some((b) => b?.name === "PAPER_KV");
}
__name(hasPaperKv, "hasPaperKv");
function buildUploadMetadata(info3, currentSettings) {
  const bindings = (Array.isArray(currentSettings?.bindings) ? currentSettings.bindings : []).filter((b) => typeof b?.name === "string" && b.name).map((b) => ({ type: "inherit", name: b.name, version_id: "latest" }));
  const meta = {
    main_module: info3.main_module || "worker.js",
    bindings,
    compatibility_date: info3.compatibility_date || currentSettings?.compatibility_date,
    compatibility_flags: info3.compatibility_flags ?? currentSettings?.compatibility_flags ?? [],
    annotations: { "workers/message": `Paperboy ${info3.version} (in-bot update)` }
  };
  for (const k of ["observability", "placement"]) {
    const v = currentSettings?.[k];
    if (v && typeof v === "object" && Object.keys(v).length) meta[k] = v;
  }
  if (Array.isArray(currentSettings?.tail_consumers) && currentSettings.tail_consumers.length) meta.tail_consumers = currentSettings.tail_consumers;
  if (typeof currentSettings?.logpush === "boolean") meta.logpush = currentSettings.logpush;
  return meta;
}
__name(buildUploadMetadata, "buildUploadMetadata");
async function applyCloudflareUpdate(env2, conn) {
  const { repo, branch } = upstreamOf(env2);
  const info3 = await fetchLatestVersion(env2);
  if (!info3) return { ok: false, code: "upstream", detail: "no valid update/version.json" };
  if (!isNewer(info3.version)) return { ok: false, code: "up_to_date" };
  if (info3.worker !== WORKER_PATH || !info3.worker_sha256) return { ok: false, code: "upstream", detail: "this release has no prebuilt worker" };
  let bytes;
  try {
    const res = await fetch(`${GITHUB_RAW2}/${repo}/${branch}/${WORKER_PATH}`, { headers: { "User-Agent": USER_AGENT2, "Cache-Control": "no-cache" } });
    if (!res.ok) return { ok: false, code: "upstream", detail: `worker download failed (${res.status})` };
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    return { ok: false, code: "upstream", detail: "worker download failed" };
  }
  if (await sha256Hex(bytes) !== info3.worker_sha256) return { ok: false, code: "hash_mismatch" };
  const base = `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}`;
  const settings = await cf(conn.token, "GET", `${base}/settings`);
  if (settings.status !== 200) return { ok: false, code: failure(settings) };
  if (!hasPaperKv(settings.data?.result)) return { ok: false, code: "not_this_bot" };
  const before = await cf(conn.token, "GET", `${base}/schedules`);
  const crons = before.status === 200 && Array.isArray(before.data?.result?.schedules) ? before.data.result.schedules.filter((s) => typeof s?.cron === "string").map((s) => ({ cron: s.cron })) : [];
  const form = new FormData();
  const meta = buildUploadMetadata(info3, settings.data.result);
  form.append("metadata", new Blob([JSON.stringify(meta)], { type: "application/json" }));
  const mainModule2 = String(meta.main_module);
  form.append(mainModule2, new File([bytes], mainModule2, { type: "application/javascript+module" }));
  const put = await cf(conn.token, "PUT", base, form);
  if (put.status !== 200 || put.data?.success === false) {
    const code = failure(put);
    const msg = Array.isArray(put.data?.errors) && put.data.errors[0]?.message ? String(put.data.errors[0].message).slice(0, 160) : void 0;
    return { ok: false, code, detail: msg };
  }
  let restoredCrons = false;
  if (crons.length) {
    const after = await cf(conn.token, "GET", `${base}/schedules`);
    const now = after.status === 200 && Array.isArray(after.data?.result?.schedules) ? after.data.result.schedules : null;
    if (now !== null && now.length === 0) {
      await cf(conn.token, "PUT", `${base}/schedules`, JSON.stringify(crons), "application/json");
      restoredCrons = true;
    }
  }
  return { ok: true, version: info3.version, restoredCrons };
}
__name(applyCloudflareUpdate, "applyCloudflareUpdate");
function manualWorkerUrl(env2) {
  const { repo, branch } = upstreamOf(env2);
  return `https://github.com/${repo}/blob/${branch}/${WORKER_PATH}`;
}
__name(manualWorkerUrl, "manualWorkerUrl");

// src/handlers/update_ui.ts
function updateAvailableScreen(info3, method = "github") {
  let text = `\u{1F195} <b>${BOT_NAME} ${escapeHtml(info3.version)} is available</b> (you have ${escapeHtml(VERSION)})`;
  if (info3.notes.length) text += "\n\n" + info3.notes.map((n) => "\u2022 " + escapeHtml(n)).join("\n");
  if (info3.wrangler_changes?.length) {
    text += "\n\n<b>One manual step after updating</b> (Cloudflare dashboard \u2192 your Worker \u2192 Settings):\n" + info3.wrangler_changes.map((n) => "\u2022 " + escapeHtml(n)).join("\n");
  }
  if (method === "notify") {
    return {
      text,
      keyboard: {
        inline_keyboard: [
          [{ text: "How to update", callback_data: "u|manual" }],
          [{ text: "\u26A1 Set up one-tap updates", callback_data: "u|m" }],
          [{ text: "Later", callback_data: "u|later" }]
        ]
      }
    };
  }
  return {
    text,
    keyboard: {
      inline_keyboard: [
        [{ text: "\u2B06\uFE0F Update now", callback_data: "u|go" }],
        [{ text: "Later", callback_data: "u|later" }]
      ]
    }
  };
}
__name(updateAvailableScreen, "updateAvailableScreen");
async function effectiveUpdateMethod(env2, settings) {
  const s = settings ?? await loadSettings(env2);
  if (s.updateMethod) return s.updateMethod;
  if (await loadCfConnection(env2)) return "cloudflare";
  if (await loadConnection(env2)) return "github";
  return "notify";
}
__name(effectiveUpdateMethod, "effectiveUpdateMethod");
function methodLabel(m) {
  return m === "cloudflare" ? "one tap (Cloudflare key)" : m === "github" ? "one tap (GitHub)" : "tell me only";
}
__name(methodLabel, "methodLabel");
function methodScreen(current) {
  const mark = /* @__PURE__ */ __name((m) => m === current ? "\u2705 " : "", "mark");
  return {
    text: `<b>How should I install updates?</b>

<b>Cloudflare key</b> (recommended): you create a key that can only edit your Workers, paste it here once, and every update is one tap. No GitHub needed.

<b>GitHub</b>: if you deployed with the Deploy button and want your GitHub copy kept up to date too. Needs a GitHub token for that one repository.

<b>Just tell me</b>: no keys at all. I only tell you when there's a new version and show you the manual steps.

Now: <b>${escapeHtml(methodLabel(current))}</b>`,
    keyboard: {
      inline_keyboard: [
        [{ text: mark("cloudflare") + "Cloudflare key (recommended)", callback_data: "u|m|cloudflare" }],
        [{ text: mark("github") + "GitHub", callback_data: "u|m|github" }],
        [{ text: mark("notify") + "Just tell me", callback_data: "u|m|notify" }]
      ]
    }
  };
}
__name(methodScreen, "methodScreen");
function cloudflareConnectScreen() {
  return {
    text: "<b>Create a Cloudflare key once so I can update myself</b>\n\n1. Tap <b>Create key on Cloudflare</b> (you may need to log in). The permission <b>Workers Scripts: Edit</b> and the name are already filled in.\n2. Scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.\n3. Copy the token and paste it here. That's the only time: after this, every update is one tap.\n\nIf the page opens empty: <b>Create Token \u2192 Edit Cloudflare Workers</b> template also works.\n\nThe key can edit your Workers, nothing else. I delete your message right away and keep the key only in your own Cloudflare storage. Revoke it any time on that same Cloudflare page, or tap Disconnect in /settings.",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create key on Cloudflare", url: cloudflareTokenUrl() }],
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    }
  };
}
__name(cloudflareConnectScreen, "cloudflareConnectScreen");
function manualStepsText(env2) {
  return `<b>Updating by hand</b>

<b>No terminal (works for everyone):</b>
1. Open <a href="${manualWorkerUrl(env2)}">update/worker.js</a> and tap <b>Copy raw file</b>.
2. Cloudflare dashboard \u2192 <b>Workers &amp; Pages</b> \u2192 your bot's Worker \u2192 <b>Edit code</b>.
3. Select everything in the editor, paste, and tap <b>Deploy</b>.
Your settings, keys and stored topics stay; they live outside the code.
<i>Clicking Deploy to Cloudflare again is not an update: it makes a second, empty bot.</i>

<b>Terminal setup:</b> <code>git pull &amp;&amp; npm run deploy</code> in your copy.

<i>If you deployed with the Deploy button, Cloudflare also rebuilds from your GitHub copy whenever it changes, and that copy still has the older code. That's harmless unless you push to it; then pull the new version into it first.</i>`;
}
__name(manualStepsText, "manualStepsText");
function versionText(env2) {
  const { repo, branch } = upstreamOf(env2);
  return `${BOT_NAME} <b>${escapeHtml(VERSION)}</b>
Updates come from github.com/${escapeHtml(repo)} (${escapeHtml(branch)}).
Use /update to check for a newer version.`;
}
__name(versionText, "versionText");
function connectScreen() {
  return {
    text: "<b>Connect GitHub once so I can update myself</b>\n\nWhen you deployed me with the Deploy button, Cloudflare put a copy of my code in your GitHub account and redeploys me whenever that copy changes. To update, I write the new version into that copy. For that I need a GitHub token that can only touch that one repository.\n\n1. Tap <b>Create token</b> (name, permission and 1-year expiry are already filled in).\n2. Under <b>Repository access</b> choose <b>Only select repositories</b> and pick your Paperboy repository.\n3. Tap <b>Generate token</b>, copy it and paste it here.\n\nI delete your message right away and keep the token only in your own Cloudflare storage. You can disconnect any time in /settings.",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create token on GitHub", url: tokenCreationUrl() }],
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    }
  };
}
__name(connectScreen, "connectScreen");
async function send2(env2, chatId, text, logger, keyboard) {
  await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, text, logger, keyboard);
}
__name(send2, "send");
async function showUpdateCheck(env2, chatId, logger, edit) {
  const info3 = await fetchLatestVersion(env2);
  let screen;
  if (!info3) {
    screen = { text: "I couldn't reach the update server just now. Try /update again in a few minutes." };
  } else if (!isNewer(info3.version)) {
    screen = { text: `\u2705 You're on the latest version (<b>${escapeHtml(VERSION)}</b>).` };
  } else {
    screen = updateAvailableScreen(info3, await effectiveUpdateMethod(env2));
    await markNotified(env2, info3.version);
  }
  if (edit) await editMessage(env2, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await send2(env2, chatId, screen.text, logger, screen.keyboard);
}
__name(showUpdateCheck, "showUpdateCheck");
async function notifyIfUpdateAvailable(env2, chatId, logger) {
  if (!chatId) return;
  const info3 = await fetchLatestVersion(env2);
  if (!await shouldNotify(env2, info3)) return;
  const screen = updateAvailableScreen(info3, await effectiveUpdateMethod(env2));
  await send2(env2, chatId, screen.text, logger, screen.keyboard);
  await markNotified(env2, info3.version);
  logger.info(`update notice sent for ${info3.version}`);
}
__name(notifyIfUpdateAvailable, "notifyIfUpdateAvailable");
async function checkPendingUpdate(env2, logger, now = Date.now()) {
  const pending = await loadPending(env2);
  const action = decidePending(pending, VERSION, now);
  if (action.kind === "none") return;
  if (action.kind === "confirm") {
    await env2.PAPER_KV.delete(UPDATE_PENDING_KEY);
    await send2(env2, action.pending.chatId, `\u2705 ${BOT_NAME} is now running <b>${escapeHtml(VERSION)}</b>.`, logger);
  } else if (action.kind === "hint" && action.pending.method === "cloudflare") {
    await setPendingUpdate(env2, { ...action.pending, hinted: true });
    await send2(
      env2,
      action.pending.chatId,
      `I uploaded version ${escapeHtml(action.pending.target)}, but I'm still running ${escapeHtml(VERSION)}. Something may have redeployed the old code (for example a build from your GitHub copy). Tap /update to try again, or see the manual steps there.`,
      logger
    );
  } else if (action.kind === "hint") {
    await setPendingUpdate(env2, { ...action.pending, hinted: true });
    await send2(
      env2,
      action.pending.chatId,
      `I'm still running ${escapeHtml(VERSION)}, although version ${escapeHtml(action.pending.target)} was written to your GitHub repository.

If you set me up with the Deploy to Cloudflare button, check Cloudflare \u2192 Workers &amp; Pages \u2192 your Worker \u2192 <b>Deployments</b> for a failed build.
If you set me up from a terminal, your Worker isn't linked to GitHub: run <code>git pull &amp;&amp; npm run deploy</code> in your copy, or link the repository under your Worker's Settings \u2192 Build.`,
      logger
    );
  } else {
    await env2.PAPER_KV.delete(UPDATE_PENDING_KEY);
  }
}
__name(checkPendingUpdate, "checkPendingUpdate");
async function runUpdate(env2, chatId, logger) {
  const method = await effectiveUpdateMethod(env2);
  if (method === "cloudflare") return runCloudflareUpdate(env2, chatId, logger);
  if (method === "notify") {
    await send2(env2, chatId, manualStepsText(env2), logger, {
      inline_keyboard: [[{ text: "\u26A1 Set up one-tap updates", callback_data: "u|m" }]]
    });
    return;
  }
  const conn = await loadConnection(env2);
  if (!conn) {
    await updateSettings(env2, { awaiting: "github_token" });
    const s = connectScreen();
    await send2(env2, chatId, s.text, logger, s.keyboard);
    return;
  }
  await send2(env2, chatId, "\u23F3 Updating\u2026 this takes a few seconds.", logger);
  let result;
  try {
    result = await applyUpdate(env2, conn);
  } catch (e) {
    logger.error(`update failed: ${redactSecrets(String(e))}`);
    result = { ok: false, code: "error", detail: "unexpected error" };
  }
  if (result.ok) {
    await setPendingUpdate(env2, { target: result.version, from: VERSION, requestedAt: Date.now(), chatId });
    let text = `\u2705 <b>Updated to ${escapeHtml(result.version)}</b> in your GitHub repository (${result.changed} changed, ${result.added} new, ${result.deleted} removed).

Cloudflare is rebuilding your bot; it takes a minute or two. I'll tell you when the new version is running.`;
    if (result.wranglerChanges.length) {
      text += "\n\n<b>One manual step:</b>\n" + result.wranglerChanges.map((n) => "\u2022 " + escapeHtml(n)).join("\n");
    }
    await send2(env2, chatId, text, logger);
    logger.info(`update committed: ${VERSION} -> ${result.version}`);
    return;
  }
  const messages = {
    bad_token: "GitHub says the token has expired or was revoked. Tap Update now again to connect a new one.",
    no_access: "The token can't write to your repository. Create a new one with <b>Contents: Read and write</b> for your Paperboy repository, then tap Update now again.",
    not_found: "I can't find your Paperboy repository any more (renamed or deleted?). Tap Update now again to reconnect.",
    rate_limited: "GitHub is rate limiting requests right now. Try again in an hour.",
    hash_mismatch: "The downloaded update didn't pass its integrity check, so I changed nothing. Try again later.",
    upstream: `I couldn't download the update from the ${BOT_NAME} repository. Try again later.`,
    conflict: "Your repository changed while I was updating it. Nothing was overwritten; just tap Update now again.",
    up_to_date: `\u2705 Your repository already has the latest version. If I still say ${escapeHtml(VERSION)}, Cloudflare is probably still rebuilding.`,
    error: "Something went wrong while updating. Nothing was changed."
  };
  if (result.code === "bad_token" || result.code === "not_found") {
    if (conn.source === "kv") await deleteConnection(env2);
  }
  const extra = result.code === "error" && result.detail ? ` (${escapeHtml(result.detail)})` : "";
  await send2(env2, chatId, (messages[result.code] || messages.error) + extra, logger);
  logger.warn(`update not applied: ${result.code}`);
}
__name(runUpdate, "runUpdate");
async function runCloudflareUpdate(env2, chatId, logger) {
  const conn = await loadCfConnection(env2);
  if (!conn) {
    await updateSettings(env2, { awaiting: "cloudflare_token" });
    const s = cloudflareConnectScreen();
    await send2(env2, chatId, s.text, logger, s.keyboard);
    return;
  }
  await send2(env2, chatId, "\u23F3 Updating\u2026 this takes a few seconds.", logger);
  let result;
  try {
    result = await applyCloudflareUpdate(env2, conn);
  } catch (e) {
    logger.error(`cloudflare update failed: ${redactSecrets(String(e))}`);
    result = { ok: false, code: "error", detail: "unexpected error" };
  }
  if (result.ok) {
    await setPendingUpdate(env2, { method: "cloudflare", target: result.version, from: VERSION, requestedAt: Date.now(), chatId });
    await send2(
      env2,
      chatId,
      `\u2705 <b>Version ${escapeHtml(result.version)} is installed.</b> It takes effect within a few seconds; I'll confirm on my next message.` + (result.restoredCrons ? "\n<i>I also put your schedule back.</i>" : ""),
      logger
    );
    logger.info(`cloudflare update uploaded: ${VERSION} -> ${result.version}`);
    return;
  }
  const messages = {
    bad_token: "Cloudflare didn't accept the key (expired or revoked?). Tap Update now again to paste a new one.",
    no_access: "The key isn't allowed to edit Workers. Create one with <b>Workers Scripts: Edit</b>, then tap Update now again.",
    not_found: "I can't find my Worker in your Cloudflare account any more (renamed?). Tap Update now again to reconnect.",
    not_this_bot: "The connected Worker doesn't look like this bot. Tap Update now again to reconnect.",
    rate_limited: "Cloudflare is rate limiting requests right now. Try again in a few minutes.",
    hash_mismatch: "The downloaded update didn't pass its integrity check, so I changed nothing. Try again in a few minutes.",
    upstream: `I couldn't download the update from the ${BOT_NAME} repository. Try again later.`,
    up_to_date: `\u2705 You're already on the latest version (<b>${escapeHtml(VERSION)}</b>).`,
    error: "Something went wrong while updating. Nothing was changed."
  };
  if ((result.code === "bad_token" || result.code === "not_found" || result.code === "not_this_bot") && conn.source === "kv") {
    await deleteCfConnection(env2);
  }
  const extra = result.code === "error" && result.detail ? ` (${escapeHtml(result.detail)})` : "";
  await send2(env2, chatId, (messages[result.code] || messages.error) + extra, logger);
  logger.warn(`cloudflare update not applied: ${result.code}`);
}
__name(runCloudflareUpdate, "runCloudflareUpdate");
async function handleCloudflareTokenMessage(env2, message, logger) {
  const chatId = message.chat.id;
  const token = String(message.text || "").trim();
  await callTelegram(env2.TELEGRAM_BOT_TOKEN, "deleteMessage", { chat_id: chatId, message_id: message.message_id });
  if (!looksLikeCloudflareToken(token)) {
    await send2(env2, chatId, "That doesn't look like a Cloudflare API token. Paste it again, or tap Cancel.", logger, {
      inline_keyboard: [[{ text: "Cancel", callback_data: "u|cancel" }]]
    });
    return;
  }
  const found = await discoverCfTarget(token, await env2.PAPER_KV.get(ORIGIN_KEY));
  if (!found.ok) {
    const why = {
      bad_token: "Cloudflare didn't accept that key. Copy it again (it's shown only once; create a new one if needed).",
      no_access: "That key can't see your Workers. Create one with <b>Workers Scripts: Edit</b> and paste it again.",
      rate_limited: "Cloudflare is rate limiting requests right now. Try again in a few minutes.",
      none_found: "That key can't see this bot's Worker. Make sure it covers the account the bot runs in, and paste it again.",
      not_found: "That key can't see this bot's Worker. Paste a key for the right account.",
      error: "I couldn't talk to Cloudflare just now. Try again in a few minutes."
    };
    await send2(env2, chatId, why[found.code] || why.error, logger);
    return;
  }
  if ("choose" in found) {
    await env2.PAPER_KV.put(CF_CHOICES_KEY, JSON.stringify({ token, choices: found.choose }), { expirationTtl: 600 });
    await send2(env2, chatId, "Which Worker is this bot?", logger, {
      inline_keyboard: [
        ...found.choose.map((c, i) => [{ text: c.label, callback_data: `u|cfw|${i}` }]),
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    });
    return;
  }
  await finishCfConnect(env2, chatId, token, found.accountId, found.scriptName, logger);
}
__name(handleCloudflareTokenMessage, "handleCloudflareTokenMessage");
async function finishCfConnect(env2, chatId, token, accountId, scriptName, logger) {
  await saveCfConnection(env2, { token, accountId, scriptName });
  await env2.PAPER_KV.delete(CF_CHOICES_KEY);
  await updateSettings(env2, { awaiting: void 0, updateMethod: "cloudflare" });
  await send2(env2, chatId, `\u{1F511} Connected to your Worker <b>${escapeHtml(scriptName)}</b>. Updates are now one tap.`, logger);
  logger.info("Cloudflare connected for updates");
  const info3 = await fetchLatestVersion(env2);
  if (info3 && isNewer(info3.version)) await runCloudflareUpdate(env2, chatId, logger);
}
__name(finishCfConnect, "finishCfConnect");
async function handleTokenMessage(env2, message, logger) {
  const chatId = message.chat.id;
  const token = String(message.text || "").trim();
  await callTelegram(env2.TELEGRAM_BOT_TOKEN, "deleteMessage", { chat_id: chatId, message_id: message.message_id });
  if (!looksLikeGitHubToken(token)) {
    await send2(env2, chatId, "That doesn't look like a GitHub token (they start with <code>github_pat_</code>). Paste it again, or tap Cancel.", logger);
    return;
  }
  const found = await discoverRepos(token);
  if (!found.ok) {
    const why = {
      bad_token: "GitHub didn't accept that token. Check you copied all of it, or create a new one.",
      rate_limited: "GitHub is rate limiting requests right now. Try again in an hour.",
      none_found: "That token can't see a Paperboy repository. When creating it, choose <b>Only select repositories</b> and pick the repository Cloudflare created for your bot.",
      error: "I couldn't talk to GitHub just now. Try again in a few minutes."
    };
    await send2(env2, chatId, why[found.code] || why.error, logger);
    return;
  }
  if (found.repos.length > 1) {
    await env2.PAPER_KV.put(REPO_CHOICES_KEY, JSON.stringify({ token, repos: found.repos }), { expirationTtl: 600 });
    await send2(env2, chatId, "Which repository is this bot's code?", logger, {
      inline_keyboard: [
        ...found.repos.map((r, i) => [{ text: r, callback_data: `u|repo|${i}` }]),
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    });
    return;
  }
  await finishConnect(env2, chatId, token, found.repos[0], logger);
}
__name(handleTokenMessage, "handleTokenMessage");
async function finishConnect(env2, chatId, token, repo, logger) {
  const write = await checkWriteAccess(token, repo);
  if (write !== "ok") {
    const why = write === "bad_token" ? "GitHub didn't accept that token." : write === "rate_limited" ? "GitHub is rate limiting requests right now. Try again in an hour." : `The token can read <b>${escapeHtml(repo)}</b> but can't write to it. Create one with <b>Contents: Read and write</b> and paste it again.`;
    await send2(env2, chatId, why, logger);
    return;
  }
  await saveConnection(env2, token, repo);
  await env2.PAPER_KV.delete(REPO_CHOICES_KEY);
  await updateSettings(env2, { awaiting: void 0, updateMethod: "github" });
  await send2(env2, chatId, `\u{1F517} Connected to <b>${escapeHtml(repo)}</b>.`, logger);
  logger.info("GitHub connected for updates");
  await runUpdate(env2, chatId, logger);
}
__name(finishConnect, "finishConnect");
async function handleUpdateCallback(env2, query, parts, settings, logger) {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const action = parts[1];
  if (!chatId) {
    await answerCallbackQuery(env2, query.id, "That message is too old.", logger);
    return new Response("OK");
  }
  if (action === "check") {
    await answerCallbackQuery(env2, query.id, "Checking\u2026", logger);
    await showUpdateCheck(env2, chatId, logger, messageId ? { messageId } : void 0);
  } else if (action === "go") {
    await answerCallbackQuery(env2, query.id, "", logger);
    if (messageId) await callTelegram(env2.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    await runUpdate(env2, chatId, logger);
  } else if (action === "later") {
    await answerCallbackQuery(env2, query.id, "OK \u2014 /update any time.", logger);
    if (messageId) await callTelegram(env2.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
  } else if (action === "m" && !parts[2]) {
    await answerCallbackQuery(env2, query.id, "", logger);
    const s = methodScreen(await effectiveUpdateMethod(env2, settings));
    await send2(env2, chatId, s.text, logger, s.keyboard);
  } else if (action === "m") {
    const m = parts[2];
    await answerCallbackQuery(env2, query.id, "", logger);
    if (m === "cloudflare") {
      if (await loadCfConnection(env2)) {
        await updateSettings(env2, { updateMethod: "cloudflare", awaiting: void 0 });
        await send2(env2, chatId, "\u2705 Updates: one tap with your Cloudflare key.", logger);
      } else {
        await updateSettings(env2, { awaiting: "cloudflare_token" });
        const s = cloudflareConnectScreen();
        await send2(env2, chatId, s.text, logger, s.keyboard);
      }
    } else if (m === "github") {
      if (await loadConnection(env2)) {
        await updateSettings(env2, { updateMethod: "github", awaiting: void 0 });
        await send2(env2, chatId, "\u2705 Updates: one tap through your GitHub copy.", logger);
      } else {
        await updateSettings(env2, { awaiting: "github_token" });
        const s = connectScreen();
        await send2(env2, chatId, s.text, logger, s.keyboard);
      }
    } else if (m === "notify") {
      await updateSettings(env2, { updateMethod: "notify", awaiting: void 0 });
      await send2(env2, chatId, "\u2705 Updates: I'll just tell you when there's a new version.\n\n" + manualStepsText(env2), logger);
    } else {
      await send2(env2, chatId, "Unknown choice.", logger);
    }
  } else if (action === "manual") {
    await answerCallbackQuery(env2, query.id, "", logger);
    await send2(env2, chatId, manualStepsText(env2), logger);
  } else if (action === "cfw") {
    const raw = await env2.PAPER_KV.get(CF_CHOICES_KEY);
    let choice = null;
    try {
      choice = raw ? JSON.parse(raw) : null;
    } catch {
      choice = null;
    }
    const pick = choice?.choices?.[Number(parts[2])];
    await answerCallbackQuery(env2, query.id, pick ? "" : "Too late \u2014 paste the key again.", logger);
    if (pick && typeof choice.token === "string") await finishCfConnect(env2, chatId, choice.token, pick.accountId, pick.scriptName, logger);
  } else if (action === "cfdisconnect") {
    const conn = await loadCfConnection(env2);
    await deleteCfConnection(env2);
    if (settings.updateMethod === "cloudflare") await updateSettings(env2, { updateMethod: "notify" });
    await answerCallbackQuery(env2, query.id, "Disconnected", logger);
    await send2(
      env2,
      chatId,
      conn?.source === "env" ? "The key comes from the CF_API_TOKEN secret; remove it in the Cloudflare dashboard to disconnect fully." : "Cloudflare key deleted from storage. Also revoke it on Cloudflare: My Profile \u2192 API Tokens \u2192 Paperboy updates \u2192 Delete.",
      logger
    );
  } else if (action === "cancel") {
    await env2.PAPER_KV.delete(REPO_CHOICES_KEY);
    await env2.PAPER_KV.delete(CF_CHOICES_KEY);
    if (settings.awaiting === "github_token" || settings.awaiting === "cloudflare_token") await updateSettings(env2, { awaiting: void 0 });
    await answerCallbackQuery(env2, query.id, "Cancelled", logger);
    if (messageId) await editMessage(env2, chatId, messageId, "Cancelled. Use /update when you want to try again.", void 0, logger);
  } else if (action === "repo") {
    const raw = await env2.PAPER_KV.get(REPO_CHOICES_KEY);
    const choice = raw ? JSON.parse(raw) : null;
    const repo = choice?.repos?.[Number(parts[2])];
    await answerCallbackQuery(env2, query.id, repo ? "" : "Too late \u2014 paste the token again.", logger);
    if (repo && typeof choice.token === "string") await finishConnect(env2, chatId, choice.token, repo, logger);
  } else if (action === "disconnect") {
    const conn = await loadConnection(env2);
    await deleteConnection(env2);
    if (settings.updateMethod === "github") await updateSettings(env2, { updateMethod: "notify" });
    await answerCallbackQuery(env2, query.id, "Disconnected", logger);
    const note = conn?.source === "env" ? "The token comes from the GITHUB_TOKEN secret; remove it in the Cloudflare dashboard to disconnect fully." : "GitHub disconnected. I deleted the token from storage; you can also delete it on GitHub (Settings \u2192 Developer settings \u2192 Personal access tokens).";
    await send2(env2, chatId, note, logger);
  } else {
    await answerCallbackQuery(env2, query.id, "Unknown action.", logger);
  }
  return new Response("OK");
}
__name(handleUpdateCallback, "handleUpdateCallback");
async function updateMenuRows(env2) {
  const method = await effectiveUpdateMethod(env2);
  const rows = [
    [{ text: "\u2B06\uFE0F Check for updates", callback_data: "u|check" }],
    [{ text: `Updates: ${methodLabel(method)}`, callback_data: "u|m" }]
  ];
  if (await loadCfConnection(env2)) rows.push([{ text: "Disconnect Cloudflare key", callback_data: "u|cfdisconnect" }]);
  if (await loadConnection(env2)) rows.push([{ text: "Disconnect GitHub", callback_data: "u|disconnect" }]);
  return rows;
}
__name(updateMenuRows, "updateMenuRows");

// src/handlers/telegram.ts
var warnedNoOperators = false;
function isAuthorizedUser(env2, userId, logger, ownerId) {
  const ids = operatorIds(env2, ownerId);
  if (ids.length === 0) {
    if (!warnedNoOperators) {
      logger?.warn("No owner yet: open /setup on the Worker and claim the bot. Every command is ignored until then.");
      warnedNoOperators = true;
    }
    return false;
  }
  return typeof userId === "number" && ids.includes(userId);
}
__name(isAuthorizedUser, "isAuthorizedUser");
var BOT_COMMANDS = [
  { command: "scan", description: "Run a scan now \u2014 fetch and deliver new papers immediately" },
  { command: "settings", description: "Field, where papers go, and the daily time" },
  { command: "review", description: "Review cards for papers scored 3.0\u20135.0 (\u{1F44D} sends, \u{1F44E} keeps out)" },
  { command: "report", description: "Run history for the last N days (default 14)" },
  { command: "feedback", description: "\u{1F44D}/\u{1F44E} tallies collected from the buttons" },
  { command: "topics", description: "Show the relevance taxonomy (optionally one section)" },
  { command: "add", description: "Add a term: /add <section> <term>" },
  { command: "remove", description: "Remove a term: /remove <section> <term>" },
  { command: "config", description: "Section sizes and when the taxonomy was last edited" },
  { command: "reset", description: "Restore the default taxonomy (/reset confirm)" },
  { command: "export", description: "Send the taxonomy as a .txt file" },
  { command: "import", description: "Send a .txt taxonomy file to replace the current one" },
  { command: "recent", description: "Re-post papers from last run (default 5, max 10)" },
  { command: "status", description: "Show last run status and statistics" },
  { command: "update", description: "Check for a new Paperboy version and update in one tap" },
  { command: "version", description: "Show the running version" },
  { command: "help", description: "Show available commands" }
];
async function setBotCommands(token, logger) {
  const url = `${TELEGRAM_API_BASE}${token}/setMyCommands`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commands: BOT_COMMANDS })
    });
    const result = await response.json();
    if (!result.ok) {
      logger?.error(`setMyCommands failed: ${result.description}`);
      return { ok: false, description: result.description, count: BOT_COMMANDS.length };
    }
    return { ok: true, count: BOT_COMMANDS.length };
  } catch (e) {
    logger?.error(`setMyCommands request error: ${e}`);
    return { ok: false, description: String(e), count: BOT_COMMANDS.length };
  }
}
__name(setBotCommands, "setBotCommands");
function botCommandList() {
  return BOT_COMMANDS.map((c) => ({ command: c.command, description: c.description }));
}
__name(botCommandList, "botCommandList");
async function getDeliveryTarget(env2) {
  return resolveDeliveryTarget(await loadSettings(env2), env2);
}
__name(getDeliveryTarget, "getDeliveryTarget");
async function sendPaperToChats(env2, paper, logger, target) {
  const destination = target === void 0 ? await getDeliveryTarget(env2) : target;
  if (!destination) {
    logger.warn("No delivery target: the bot has no owner yet (open /setup) and no channel is configured");
    return { sent: 0, failed: 1 };
  }
  const chatId = destination.chatId;
  const message = formatPaperMessage(paper);
  let sent = 0;
  let failed = 0;
  const tag = dayTag();
  const code = shortCode(paper.id);
  const keyboard = {
    inline_keyboard: [[
      { text: "\u{1F44D}", callback_data: `f|1|${tag}|${code}` },
      { text: "\u{1F44E}", callback_data: `f|0|${tag}|${code}` }
    ]]
  };
  try {
    const result = await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, message, logger, keyboard);
    if (result.ok) {
      sent++;
      logger.debug(`Sent paper "${paper.title}" to ${destination.kind} ${chatId}`);
    } else {
      failed++;
      logger.error(`Failed to send to ${destination.kind} ${chatId}: ${result.description}`);
    }
  } catch (e) {
    failed++;
    logger.error(`Error sending to ${destination.kind} ${chatId}: ${e}`);
  }
  return { sent, failed };
}
__name(sendPaperToChats, "sendPaperToChats");
async function markVote(env2, chatId, messageId, vote, logger) {
  try {
    await fetch(`${TELEGRAM_API_BASE}${env2.TELEGRAM_BOT_TOKEN}/editMessageReplyMarkup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: {
          inline_keyboard: [[{ text: vote === "up" ? "\u{1F44D} logged" : "\u{1F44E} logged", callback_data: "noop" }]]
        }
      })
    });
  } catch (e) {
    logger.error(`editMessageReplyMarkup failed: ${e}`);
  }
}
__name(markVote, "markVote");
async function sendChunked(env2, chatId, text, logger) {
  const LIMIT = 3800;
  const parts = [];
  let current = "";
  for (const line of text.split("\n")) {
    const candidate = current ? current + "\n" + line : line;
    if (candidate.length > LIMIT) {
      if (current) parts.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);
  for (const part of parts) {
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, part, logger);
    await sleep(400);
  }
}
__name(sendChunked, "sendChunked");
async function downloadTelegramFile(env2, fileId, logger) {
  try {
    const infoResponse = await fetch(
      `${TELEGRAM_API_BASE}${env2.TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const info3 = await infoResponse.json();
    if (!info3.ok || !info3.result?.file_path) {
      logger.error(`getFile failed: ${info3.description || "no file_path"}`);
      return null;
    }
    const fileResponse = await fetch(
      `https://api.telegram.org/file/bot${env2.TELEGRAM_BOT_TOKEN}/${info3.result.file_path}`
    );
    if (!fileResponse.ok) {
      logger.error(`download failed: HTTP ${fileResponse.status}`);
      return null;
    }
    return await fileResponse.text();
  } catch (e) {
    logger.error(`downloadTelegramFile error: ${e}`);
    return null;
  }
}
__name(downloadTelegramFile, "downloadTelegramFile");
async function sendDocument(env2, chatId, filename, content, caption, logger) {
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption);
    form.append("document", new Blob([content], { type: "text/plain" }), filename);
    const response = await fetch(`${TELEGRAM_API_BASE}${env2.TELEGRAM_BOT_TOKEN}/sendDocument`, {
      method: "POST",
      body: form
    });
    const result = await response.json();
    if (!result.ok) logger.error(`sendDocument failed: ${result.description}`);
  } catch (e) {
    logger.error(`sendDocument error: ${e}`);
  }
}
__name(sendDocument, "sendDocument");
async function renderReviewCard(env2, query, index, logger) {
  const list = await getReviewList(env2);
  const total = list.entries.length;
  if (total === 0) {
    await answerCallbackQuery(env2, query.id, "The review queue is empty.", logger);
    return new Response("OK");
  }
  const clamped = Math.max(0, Math.min(index, total - 1));
  const entry = list.entries[clamped];
  const card = buildReviewCard(entry, clamped, total, "");
  const body = formatPaperMessage(entry);
  await editMessage(env2, query.message.chat.id, query.message.message_id, card.header + "\n\n" + body, card.keyboard, logger);
  await answerCallbackQuery(env2, query.id, `${clamped + 1}/${total}`, logger);
  return new Response("OK");
}
__name(renderReviewCard, "renderReviewCard");
async function voteReviewCard(env2, query, approve, index, logger) {
  const list = await getReviewList(env2);
  const total = list.entries.length;
  const entry = list.entries[index];
  if (!entry) {
    await answerCallbackQuery(env2, query.id, "That card is no longer available.", logger);
    return new Response("OK");
  }
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;
  if (!approve) {
    logger.info(`review \u{1F44E} ${entry.score} | ${entry.title.slice(0, 70)}`);
    const keyboard2 = index < total - 1 ? { inline_keyboard: [[{ text: "\u25B6 Next card", callback_data: `rc|${index + 1}` }]] } : void 0;
    await editMessage(
      env2,
      chatId,
      messageId,
      `\u{1F44E} <b>Kept out</b>
<i>${escapeHtml(entry.title)}</i>

Nothing in the taxonomy was changed \u2014 rejection never removes a term.`,
      keyboard2,
      logger
    );
    await answerCallbackQuery(env2, query.id, "Recorded", logger);
    return new Response("OK");
  }
  const published = await sendPaperToChats(env2, entry, logger);
  if (published.sent > 0) {
    await batchMarkPaperSent(env2, [entry.id]);
  }
  const taxonomy = await loadTaxonomy(env2);
  const candidates = extractCandidateTerms(entry, taxonomy, 1);
  let editLine = "\n\n<i>No new phrase found to add \u2014 the existing terms already cover this wording.</i>";
  let undoTag = null;
  if (candidates.length > 0) {
    const candidate = candidates[0];
    const result = addTerm(taxonomy, candidate.section, candidate.term);
    if (result.ok) {
      await saveTaxonomy(env2, result.taxonomy);
      undoTag = shortCode(candidate.section + "|" + candidate.term + "|" + Date.now());
      await env2.PAPER_KV.put(
        "undo:" + undoTag,
        JSON.stringify({ action: "add", section: candidate.section, term: candidate.term }),
        { expirationTtl: 86400 * 7 }
      );
      editLine = `

\u{1F9E0} Taxonomy: added <b>${escapeHtml(candidate.term)}</b> to <b>${escapeHtml(candidate.section)}</b>`;
      logger.info(`review \u{1F44D} taught taxonomy: ${candidate.section} += ${candidate.term}`);
    }
  }
  const keyboard = {
    inline_keyboard: [
      ...undoTag ? [[{ text: "\u21A9 Undo the taxonomy edit", callback_data: `ru|${undoTag}` }]] : [],
      ...index < total - 1 ? [[{ text: "\u25B6 Next card", callback_data: `rc|${index + 1}` }]] : []
    ]
  };
  await editMessage(
    env2,
    chatId,
    messageId,
    `\u{1F44D} <b>${published.sent > 0 ? "Published" : "Could not publish"}</b>
<i>${escapeHtml(entry.title)}</i>${editLine}`,
    keyboard.inline_keyboard.length > 0 ? keyboard : void 0,
    logger
  );
  logger.info(`review \u{1F44D} sent ${entry.id} (${published.sent} target)`);
  await answerCallbackQuery(env2, query.id, published.sent > 0 ? "Published" : "Send failed", logger);
  return new Response("OK");
}
__name(voteReviewCard, "voteReviewCard");
async function undoEdit(env2, query, tag, logger) {
  const rawRecord = await env2.PAPER_KV.get("undo:" + tag);
  if (!rawRecord) {
    await answerCallbackQuery(env2, query.id, "Nothing to undo (already undone, or expired).", logger);
    return new Response("OK");
  }
  const record = JSON.parse(rawRecord);
  const taxonomy = await loadTaxonomy(env2);
  if (record.action === "add") {
    const result = removeTerm(taxonomy, record.section, record.term);
    if (result.ok) await saveTaxonomy(env2, result.taxonomy);
  }
  await env2.PAPER_KV.delete("undo:" + tag);
  await editMessage(
    env2,
    query.message.chat.id,
    query.message.message_id,
    `\u21A9 <b>Undone</b>
Removed <b>${escapeHtml(record.term)}</b> from <b>${escapeHtml(record.section)}</b>.`,
    void 0,
    logger
  );
  await answerCallbackQuery(env2, query.id, "Undone", logger);
  return new Response("OK");
}
__name(undoEdit, "undoEdit");
async function botUsername(env2) {
  const me = await callTelegram(env2.TELEGRAM_BOT_TOKEN, "getMe");
  return me?.ok ? me.result?.username : void 0;
}
__name(botUsername, "botUsername");
async function setupUrl(env2) {
  const origin = await env2.PAPER_KV.get(ORIGIN_KEY);
  return origin ? `${origin}/setup` : "the /setup page of your Worker";
}
__name(setupUrl, "setupUrl");
async function applyPreset(env2, presetId) {
  await env2.PAPER_KV.put(TAXONOMY_KEY, PRESETS[presetId].text);
  return updateSettings(env2, { field: presetId });
}
__name(applyPreset, "applyPreset");
async function sendNextOnboardingScreen(env2, chatId, settings, logger, edit) {
  const step = nextOnboardingStep(settings);
  let screen;
  if (step === "field") screen = fieldScreen(1);
  else if (step === "delivery") screen = deliveryScreen(2, settings.channelTitle);
  else if (step === "offset") {
    screen = offsetScreen(3);
    if (settings.awaiting !== "offset") settings = await updateSettings(env2, { awaiting: "offset" });
  } else if (step === "hour") screen = hourScreen(settings.utcOffsetMinutes ?? 0);
  else {
    settings = await updateSettings(env2, { onboarded: true, awaiting: void 0 });
    const taxonomy = await loadTaxonomy(env2);
    screen = doneScreen(settings, resolveDeliveryTarget(settings, env2), anchorTermCount(taxonomy) === 0);
  }
  if (edit) await editMessage(env2, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}
__name(sendNextOnboardingScreen, "sendNextOnboardingScreen");
async function showSettingsMenu(env2, chatId, settings, logger, note = "", edit) {
  const screen = settingsMenu(settings, resolveDeliveryTarget(settings, env2), note);
  const owner = operatorIds(env2, settings.ownerId)[0];
  if (owner !== void 0) {
    screen.text += envOwnerId(env2) ? `
<b>Owner:</b> <code>${owner}</code> (locked by OWNER_ID \u2713)` : `
<b>Owner:</b> <code>${owner}</code>
<i>Optional: set OWNER_ID = ${owner} (Cloudflare \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets) to keep the bot locked to you even if storage is reset.</i>`;
  }
  screen.keyboard.inline_keyboard.push(...await updateMenuRows(env2));
  if (edit) await editMessage(env2, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}
__name(showSettingsMenu, "showSettingsMenu");
async function afterSettingChange(env2, chatId, messageId, settings, note, logger) {
  if (settings.onboarded === false) {
    await sendNextOnboardingScreen(env2, chatId, settings, logger, { messageId });
  } else {
    await showSettingsMenu(env2, chatId, settings, logger, note, { messageId });
  }
}
__name(afterSettingChange, "afterSettingChange");
async function handleSettingsCallback(env2, query, parts, settings, logger, fetchAndSendPapers2) {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const action = parts[1];
  const value = parts[2] || "";
  if (!chatId || !messageId) {
    await answerCallbackQuery(env2, query.id, "That message is too old.", logger);
    return new Response("OK");
  }
  if (action === "m") {
    if (value === "field") {
      const s = fieldScreen();
      await editMessage(env2, chatId, messageId, s.text, s.keyboard, logger);
    } else if (value === "delivery") {
      const s = deliveryScreen(void 0, settings.channelTitle);
      await editMessage(env2, chatId, messageId, s.text, s.keyboard, logger);
    } else if (value === "time") {
      await updateSettings(env2, { awaiting: "offset" });
      const s = offsetScreen();
      await editMessage(env2, chatId, messageId, s.text, s.keyboard, logger);
    } else {
      if (settings.awaiting) settings = await updateSettings(env2, { awaiting: void 0 });
      await showSettingsMenu(env2, chatId, settings, logger, "", { messageId });
    }
    await answerCallbackQuery(env2, query.id, "", logger);
    return new Response("OK");
  }
  if (action === "p" || action === "pc") {
    if (!isPresetId(value)) {
      await answerCallbackQuery(env2, query.id, "Unknown preset.", logger);
      return new Response("OK");
    }
    if (action === "p" && settings.onboarded !== false) {
      const taxonomy = await loadTaxonomy(env2);
      const terms = Object.values(taxonomy.sections).reduce((n, s2) => n + s2.terms.length, 0);
      const s = presetConfirmScreen(value, terms);
      await editMessage(env2, chatId, messageId, s.text, s.keyboard, logger);
      await answerCallbackQuery(env2, query.id, "", logger);
      return new Response("OK");
    }
    const next = await applyPreset(env2, value);
    logger.info(`field preset set to ${value}`);
    await answerCallbackQuery(env2, query.id, `${PRESETS[value].name} selected`, logger);
    await afterSettingChange(env2, chatId, messageId, next, `\u2705 Field set to <b>${escapeHtml(PRESETS[value].name)}</b>.`, logger);
    return new Response("OK");
  }
  if (action === "d") {
    if (value !== "chat" && value !== "channel") {
      await answerCallbackQuery(env2, query.id, "Unknown option.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env2, { delivery: value });
    await answerCallbackQuery(env2, query.id, value === "chat" ? "Papers will come here" : "Channel mode", logger);
    if (value === "channel" && !next.channelId) {
      await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, channelInstructions(await botUsername(env2)), logger);
    }
    const note = value === "chat" ? "\u2705 Papers will be sent to this chat." : next.channelId ? `\u2705 Papers will be posted to <b>${escapeHtml(next.channelTitle || "your channel")}</b>.` : "\u2705 Channel mode on \u2014 add me to your channel as an admin (see above).";
    await afterSettingChange(env2, chatId, messageId, next, note, logger);
    return new Response("OK");
  }
  if (action === "o") {
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || parseUtcOffset(formatUtcOffset(minutes)) !== minutes) {
      await answerCallbackQuery(env2, query.id, "Invalid offset.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env2, { utcOffsetMinutes: minutes, awaiting: void 0 });
    await answerCallbackQuery(env2, query.id, formatUtcOffset(minutes), logger);
    const s = hourScreen(minutes);
    await editMessage(env2, chatId, messageId, s.text, s.keyboard, logger);
    void next;
    return new Response("OK");
  }
  if (action === "h") {
    const hour = Number(value);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      await answerCallbackQuery(env2, query.id, "Invalid hour.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env2, { hour, awaiting: void 0 });
    await answerCallbackQuery(env2, query.id, `${String(hour).padStart(2, "0")}:00`, logger);
    await afterSettingChange(env2, chatId, messageId, next, `\u2705 Daily digest at <b>${String(hour).padStart(2, "0")}:00 ${escapeHtml(formatUtcOffset(next.utcOffsetMinutes ?? 0))}</b>.`, logger);
    return new Response("OK");
  }
  if (action === "scan") {
    await answerCallbackQuery(env2, query.id, "Scanning\u2026", logger);
    await runScan(env2, chatId, query.from.id, query.from?.username || "unknown", logger, fetchAndSendPapers2);
    return new Response("OK");
  }
  await answerCallbackQuery(env2, query.id, "Unknown action.", logger);
  return new Response("OK");
}
__name(handleSettingsCallback, "handleSettingsCallback");
async function handleOffsetText(env2, chatId, text, settings, logger) {
  const minutes = parseUtcOffset(text);
  if (minutes === null) {
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      chatId,
      "I couldn't read that offset. Try something like <code>+3:30</code>, <code>-5</code> or <code>+5:45</code> (between -12 and +14).",
      logger
    );
    return;
  }
  const next = await updateSettings(env2, { utcOffsetMinutes: minutes, awaiting: void 0 });
  void settings;
  const s = hourScreen(minutes);
  await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, s.text, logger, s.keyboard);
  void next;
}
__name(handleOffsetText, "handleOffsetText");
async function handleStart(env2, message, settings, logger) {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const payload = String(message.text || "").trim().split(/\s+/)[1] || "";
  const authorized = isAuthorizedUser(env2, userId, logger, settings.ownerId);
  const owned = hasOwner(env2, settings);
  if (owned && !authorized) {
    logger.debug(`ignored /start from user ${userId}`);
    return new Response("OK");
  }
  if (payload.startsWith("claim_") && !owned) {
    const result = await redeemClaim(env2, userId, payload.slice("claim_".length));
    if (result.ok) {
      logger.info(`bot claimed by user ${userId}`);
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>
You are now the owner of this bot; it answers nobody else. Three quick questions and you're done.

Your Telegram ID: <code>${userId}</code>
<i>Optional: to lock the bot to you even if its storage is ever reset, add <code>OWNER_ID</code> = this number in Cloudflare \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets (type Secret).</i>`,
        logger
      );
      await sendNextOnboardingScreen(env2, chatId, result.settings, logger);
      return new Response("OK");
    }
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      chatId,
      `This setup link is invalid or has expired. Open ${escapeHtml(await setupUrl(env2))} for a fresh one.`,
      logger
    );
    return new Response("OK");
  }
  if (authorized) {
    if (settings.onboarded === void 0 && !settings.field && envOwnerId(env2) === userId) {
      const next = await updateSettings(env2, { onboarded: false });
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>
This bot is locked to your Telegram ID, so it answers nobody else. Three quick questions and you're done.`,
        logger
      );
      await sendNextOnboardingScreen(env2, chatId, next, logger);
      return new Response("OK");
    }
    if (settings.onboarded === false) await sendNextOnboardingScreen(env2, chatId, settings, logger);
    else await showSettingsMenu(env2, chatId, settings, logger, `\u{1F44B} ${BOT_NAME} is running. /help lists every command.`);
    return new Response("OK");
  }
  await sendTelegramMessage(
    env2.TELEGRAM_BOT_TOKEN,
    chatId,
    `This bot is not set up yet. Its owner should open ${escapeHtml(await setupUrl(env2))} and tap \u201COpen in Telegram\u201D.`,
    logger
  );
  return new Response("OK");
}
__name(handleStart, "handleStart");
async function handleMyChatMember(env2, update, logger) {
  const settings = await loadSettings(env2);
  const event = decideChannelEvent(update, settings, env2);
  const ownerChat = operatorIds(env2, settings.ownerId)[0];
  logger.info(`my_chat_member: ${event.action}${event.action === "ignore" ? " (" + event.reason + ")" : ""}`);
  if (event.action === "ignore" || ownerChat === void 0) return new Response("OK");
  if (event.action === "removed") {
    const next2 = await updateSettings(env2, { channelId: void 0, channelTitle: void 0 });
    const fallback = next2.delivery === "channel" ? " Papers will come to this chat until you add me to a channel again." : "";
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, ownerChat, `\u26A0\uFE0F I was removed from <b>${escapeHtml(event.title)}</b>.${fallback}`, logger);
    return new Response("OK");
  }
  const next = await updateSettings(env2, { channelId: event.channelId, channelTitle: event.title });
  const permission2 = event.canPost ? "" : "\n\n\u26A0\uFE0F I can't post there yet: give me the <b>Post messages</b> permission.";
  if (next.delivery === "channel") {
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      ownerChat,
      `\u2705 Connected to <b>${escapeHtml(event.title)}</b>. Papers will be posted there.${permission2}`,
      logger
    );
  } else {
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      ownerChat,
      `I'm now an admin in <b>${escapeHtml(event.title)}</b>. Send papers there instead of this chat?${permission2}`,
      logger,
      {
        inline_keyboard: [[
          { text: "Yes, use the channel", callback_data: "s|d|channel" },
          { text: "Keep this chat", callback_data: "s|m|menu" }
        ]]
      }
    );
  }
  return new Response("OK");
}
__name(handleMyChatMember, "handleMyChatMember");
async function handleTaxonomyCommand(env2, chatId, text, settings, logger) {
  const command = text.split(/\s+/)[0].replace(/@.*$/, "");
  const args = text.slice(text.split(/\s+/)[0].length).trim();
  if (command === "/export") {
    const taxonomy = await loadTaxonomy(env2);
    await sendDocument(
      env2,
      chatId,
      "topics.txt",
      exportTaxonomyText(taxonomy),
      "Your topic list. Add your keywords under [include.keywords] (instructions at the top of the file), save it, and send the .txt back to me.",
      logger
    );
    return true;
  }
  if (command === "/topics") {
    const taxonomy = await loadTaxonomy(env2);
    const wanted = args.toLowerCase();
    const names = orderedSectionNames(taxonomy).filter((n) => !wanted || n === wanted || n.endsWith("." + wanted));
    if (names.length === 0) {
      await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, `No section matches \u201C${escapeHtml(args)}\u201D. Try /topics without a name.`, logger);
      return true;
    }
    let msg = "\u{1F4DA} <b>Topics</b>\n";
    for (const name of names) {
      const terms = taxonomy.sections[name].terms;
      msg += `
<b>[${escapeHtml(name)}]</b> (${terms.length})
`;
      msg += terms.length ? escapeHtml(terms.join(", ")) + "\n" : "<i>empty</i>\n";
    }
    if (anchorTermCount(taxonomy) === 0) msg += "\n" + NO_TOPICS_MESSAGE;
    await sendChunked(env2, chatId, msg, logger);
    return true;
  }
  if (command === "/add" || command === "/remove") {
    const [section, ...rest] = args.split(/\s+/);
    const term = rest.join(" ");
    if (!section || !term) {
      await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, `Usage: ${command} &lt;section&gt; &lt;term&gt;
Example: ${command} keywords graph neural network

Or use /export, edit the file and send it back.`, logger);
      return true;
    }
    const taxonomy = await loadTaxonomy(env2);
    const result = command === "/add" ? addTerm(taxonomy, section, term) : removeTerm(taxonomy, section, term);
    if (result.ok) await saveTaxonomy(env2, result.taxonomy);
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, (result.ok ? "\u2705 " : "") + escapeHtml(result.message), logger);
    return true;
  }
  if (command === "/config") {
    const taxonomy = await loadTaxonomy(env2);
    let msg = "\u{1F9FE} <b>Taxonomy</b>\n";
    for (const s of sectionCounts(taxonomy)) msg += `\u2022 ${escapeHtml(s.name)} (${s.role}): ${s.count}
`;
    msg += `
<b>Field:</b> ${escapeHtml(settings.field || "rf (default)")}`;
    msg += `
<b>Search:</b> ${escapeHtml(describeCoverage(buildFetchPlan(taxonomy, settings.field, await loadQueryState(env2))))}`;
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, msg, logger);
    return true;
  }
  if (command === "/reset") {
    const presetId = settings.field && settings.field !== "custom" ? settings.field : "rf";
    if (args !== "confirm") {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        `This restores the <b>${escapeHtml(PRESETS[presetId].name)}</b> topic list and drops your edits. Send <code>/reset confirm</code> to go ahead (or /export first to keep a copy).`,
        logger
      );
      return true;
    }
    await env2.PAPER_KV.put(TAXONOMY_KEY, presetId === "rf" ? DEFAULT_TAXONOMY : PRESETS[presetId].text);
    await updateSettings(env2, { field: presetId });
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, `\u2705 Restored the ${escapeHtml(PRESETS[presetId].name)} topic list.`, logger);
    return true;
  }
  return false;
}
__name(handleTaxonomyCommand, "handleTaxonomyCommand");
async function handleCallbackQuery(env2, query, logger, fetchAndSendPapers2) {
  const userId = query.from?.id;
  const data = String(query.data || "");
  const settings = await loadSettings(env2);
  if (!isAuthorizedUser(env2, userId, logger, settings.ownerId)) {
    logger.debug(`ignored callback from user ${userId}`);
    return new Response("OK");
  }
  logger.info(`callback_query from ${userId}: ${data}`);
  const parts = data.split("|");
  if (parts[0] === "noop") {
    await answerCallbackQuery(env2, query.id, "", logger);
    return new Response("OK");
  }
  if (parts[0] === "s") return handleSettingsCallback(env2, query, parts, settings, logger, fetchAndSendPapers2);
  if (parts[0] === "u") return handleUpdateCallback(env2, query, parts, settings, logger);
  if (parts[0] === "rc") return renderReviewCard(env2, query, Number(parts[1]), logger);
  if (parts[0] === "rv") return voteReviewCard(env2, query, parts[1] === "1", Number(parts[2]), logger);
  if (parts[0] === "ru") return undoEdit(env2, query, String(parts[1]), logger);
  if (parts[0] !== "f" || parts.length < 4) {
    await answerCallbackQuery(env2, query.id, "Unknown action.", logger);
    return new Response("OK");
  }
  const vote = parts[1] === "1" ? "up" : "down";
  const tag = parts[2];
  const code = parts[3];
  const record = await getFeedbackRecord(env2, tag, code);
  if (!record) {
    await answerCallbackQuery(env2, query.id, "Too old \u2014 feedback for this paper is no longer stored.", logger);
    return new Response("OK");
  }
  await recordFeedback(env2, tag, code, vote, record);
  await answerCallbackQuery(env2, query.id, vote === "up" ? "Logged \u{1F44D}" : "Logged \u{1F44E}", logger);
  if (query.message?.message_id) {
    await markVote(env2, query.message.chat.id, query.message.message_id, vote, logger);
  }
  logger.info(`feedback ${vote} | ${record.decision} ${record.score} | ${record.title.slice(0, 70)}`);
  return new Response("OK");
}
__name(handleCallbackQuery, "handleCallbackQuery");
async function runScan(env2, chatId, userId, username, logger, fetchAndSendPapers2) {
  const taxonomy = await loadTaxonomy(env2);
  if (anchorTermCount(taxonomy) === 0) {
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, NO_TOPICS_MESSAGE, logger);
    return;
  }
  logger.info(`/scan triggered by @${username} (${userId})`);
  const cooldown = await checkCooldown(env2, userId, SCAN_COOLDOWN_SECONDS, "scan:");
  if (!cooldown.allowed) {
    logger.warn(`/scan blocked by cooldown for @${username} (${userId}), retry in ${cooldown.retryAfter}s`);
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      chatId,
      `\u23F3 A scan ran less than a minute ago. Please wait ${cooldown.retryAfter}s before scanning again.`,
      logger
    );
    return;
  }
  const startedAt = Date.now();
  await sendTelegramMessage(
    env2.TELEGRAM_BOT_TOKEN,
    chatId,
    "\u{1F50D} <b>Scan started\u2026</b>\nQuerying the paper sources. A report follows when it finishes.",
    logger
  );
  let report2;
  logger.maxRetries = 1;
  logger.requestTimeoutMs = 12e3;
  try {
    const result = await fetchAndSendPapers2();
    const seconds = ((Date.now() - startedAt) / 1e3).toFixed(0);
    const found = result.papersFound ?? 0;
    const isNew = result.papersNew ?? 0;
    const header = result.errors.length > 0 ? "\u26A0\uFE0F <b>Scan finished with warnings</b>" : "\u2705 <b>Scan finished</b>";
    const accepted = result.papersAccepted ?? found;
    const tally = result.decisions ? ` (strong ${result.decisions.strong_accept}, accept ${result.decisions.accept}, review ${result.decisions.review}, reject ${result.decisions.reject})` : "";
    report2 = `${header}
<b>Fetched:</b> ${found} papers from the last 7 days
<b>Relevant:</b> ${accepted} passed the filter${tally}
<b>New since last run:</b> ${isNew}
<b>Delivered:</b> ${result.totalSent}
<b>Failed:</b> ${result.totalFailed}
<b>Took:</b> ${seconds}s`;
    if (result.sourceStatuses && result.sourceStatuses.length > 0) {
      report2 += "\n\n<b>Per source:</b>";
      for (const s of result.sourceStatuses) {
        report2 += `
\u2022 <b>${escapeHtml(s.source)}</b>: ${s.papersFound} found`;
        if (s.skipped) report2 += ` \u2014 skipped (${escapeHtml(s.skipped)})`;
        if (s.errors.length > 0) report2 += ` \u2014 ${s.errors.length} error(s)`;
      }
    }
    if (isNew === 0 && result.errors.length === 0) {
      report2 += "\n\n<i>Nothing new: no unsent papers in the 7-day window. That is normal when today's papers were already posted.</i>";
    }
    if (result.errors.length > 0) {
      report2 += "\n\n<b>Errors:</b>\n" + result.errors.map((e) => `\u2022 ${escapeHtml(e)}`).join("\n");
    }
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, report2, logger);
    logger.info(`/scan complete: found=${found}, new=${isNew}, sent=${result.totalSent} in ${seconds}s`);
  } catch (e) {
    logger.error(`/scan failed: ${e}`);
    report2 = `\u274C <b>Scan failed</b>
<b>Error:</b> ${escapeHtml(String(e))}

The daily run is unaffected.`;
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, report2, logger);
  }
}
__name(runScan, "runScan");
async function handleUpdateInner(env2, update, logger, fetchAndSendPapers2) {
  if (update.my_chat_member) {
    return handleMyChatMember(env2, update.my_chat_member, logger);
  }
  if (update.callback_query) {
    return handleCallbackQuery(env2, update.callback_query, logger, fetchAndSendPapers2);
  }
  const message = update.message;
  if (!message) {
    return new Response("OK");
  }
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const text = (message.text || "").trim();
  const username = message.from?.username || "unknown";
  void username;
  const isPrivateChat = message.chat.type === "private";
  const settings = await loadSettings(env2);
  if (isPrivateChat && (text === "/start" || text.startsWith("/start ") || text.startsWith("/start@"))) {
    return handleStart(env2, message, settings, logger);
  }
  const authorized = isAuthorizedUser(env2, userId, logger, settings.ownerId);
  if (!isPrivateChat || !authorized) {
    logger.debug(`ignored message from user ${userId} (private=${isPrivateChat})`);
    return new Response("OK");
  }
  logger.info(
    `Received ${message.document ? "document" : "message"} from ${userId}: ${settings.awaiting === "cloudflare_token" || settings.awaiting === "github_token" ? "[token]" : redactSecrets(text || message.document?.file_name || "")}`
  );
  if (text && !text.startsWith("/") && settings.awaiting === "cloudflare_token") {
    await handleCloudflareTokenMessage(env2, message, logger);
    return new Response("OK");
  }
  if (text && !text.startsWith("/") && (settings.awaiting === "github_token" || looksLikeGitHubToken(text))) {
    await handleTokenMessage(env2, message, logger);
    return new Response("OK");
  }
  if (text === "/update" || text.startsWith("/update@")) {
    await showUpdateCheck(env2, chatId, logger);
    return new Response("OK");
  }
  if (text === "/version" || text.startsWith("/version@")) {
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, versionText(env2), logger);
    return new Response("OK");
  }
  if (settings.awaiting === "offset" && text && !text.startsWith("/")) {
    await handleOffsetText(env2, chatId, text, settings, logger);
    return new Response("OK");
  }
  if (text === "/settings" || text.startsWith("/settings@")) {
    if (settings.onboarded === false) await sendNextOnboardingScreen(env2, chatId, settings, logger);
    else await showSettingsMenu(env2, chatId, settings, logger);
    return new Response("OK");
  }
  if (text.startsWith("/") && await handleTaxonomyCommand(env2, chatId, text, settings, logger)) {
    return new Response("OK");
  }
  if (message.document) {
    const doc = message.document;
    const fileName = String(doc.file_name || "");
    const looksTextual = fileName.toLowerCase().endsWith(".txt") || String(doc.mime_type || "").startsWith("text/");
    if (!looksTextual) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        "Send the taxonomy as a .txt file. Use /export to get the current one.",
        logger
      );
      return new Response("OK");
    }
    if (doc.file_size && doc.file_size > 2e5) {
      await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, "File too large for a taxonomy (200 KB max).", logger);
      return new Response("OK");
    }
    const content = await downloadTelegramFile(env2, doc.file_id, logger);
    if (content === null) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        "Could not download that file from Telegram \u2014 nothing was changed.",
        logger
      );
      return new Response("OK");
    }
    const imported = parseTaxonomy(content);
    const check = validateImportedTaxonomy(imported);
    if (!check.ok) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u274C Import refused: ${escapeHtml(check.reason || "invalid file")}
Nothing was changed.`,
        logger
      );
      return new Response("OK");
    }
    const before = await loadTaxonomy(env2);
    const saved = await saveTaxonomy(env2, imported);
    if (settings.field === "blank") await updateSettings(env2, { field: "custom" });
    const diff = diffTaxonomy(before, saved);
    let msg = "\u2705 <b>Topic list updated</b>\n";
    const ownKeywords = saved.sections["include.keywords"]?.terms.length ?? 0;
    if (ownKeywords > 0) msg += `<b>Your keywords:</b> ${ownKeywords} \u2014 searched on every scan.
`;
    msg += `<b>Terms:</b> ${diff.termCount} (was ${diff.previousTermCount}) \xB7 <b>sections:</b> ${Object.keys(saved.sections).length}
`;
    if (diff.sectionsAdded.length > 0) {
      msg += `
<b>New sections:</b> ${escapeHtml(diff.sectionsAdded.join(", "))}`;
    }
    if (diff.sectionsRemoved.length > 0) {
      msg += `
<b>Removed sections:</b> ${escapeHtml(diff.sectionsRemoved.join(", "))}`;
    }
    if (diff.added.length > 0) {
      msg += `

<b>+${diff.added.length} added</b>
`;
      msg += diff.added.slice(0, 20).map((x) => `+ ${escapeHtml(x.section)}: ${escapeHtml(x.term)}`).join("\n");
      if (diff.added.length > 20) msg += `
<i>...and ${diff.added.length - 20} more</i>`;
    }
    if (diff.removed.length > 0) {
      msg += `

<b>-${diff.removed.length} removed</b>
`;
      msg += diff.removed.slice(0, 20).map((x) => `- ${escapeHtml(x.section)}: ${escapeHtml(x.term)}`).join("\n");
      if (diff.removed.length > 20) msg += `
<i>...and ${diff.removed.length - 20} more</i>`;
    }
    if (diff.added.length === 0 && diff.removed.length === 0) {
      msg += "\n<i>No term changes \u2014 the file matched what was already stored.</i>";
    }
    msg += "\n\n<i>New terms are searched first on the next scan (/scan to run one now). /reset confirm restores the preset.</i>";
    await sendChunked(env2, chatId, msg, logger);
    logger.info(
      `taxonomy imported by @${username}: +${diff.added.length} -${diff.removed.length} (${diff.termCount} terms)`
    );
    return new Response("OK");
  }
  if (text === "/import") {
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      chatId,
      "Send the taxonomy as a .txt <b>file</b> in this chat \u2014 I will validate it and show exactly what changed.\nUse /export first to get the current one.",
      logger
    );
    return new Response("OK");
  }
  if (text === "/recent" || text.startsWith("/recent ")) {
    logger.info(`/recent triggered by @${username} (${userId})`);
    const cooldown = await checkCooldown(env2, userId);
    if (!cooldown.allowed) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        `Please wait ${cooldown.retryAfter} seconds before using /recent again.`,
        logger
      );
      return new Response("OK");
    }
    let limit = 5;
    const parts = text.split(" ");
    if (parts.length > 1) {
      const parsed = parseInt(parts[1], 10);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 10) {
        limit = parsed;
      }
    }
    const lastRun = await getLastRun(env2);
    if (!lastRun || !lastRun.papers || lastRun.papers.length === 0) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        "No previous run data yet. Run /scan or wait for the daily run.",
        logger
      );
      return new Response("OK");
    }
    const papersToSend = lastRun.papers.slice(0, limit);
    let sentCount = 0;
    for (const paper of papersToSend) {
      try {
        const result = await sendPaperToChats(env2, paper, logger);
        if (result.sent > 0) {
          sentCount++;
        }
        await sleep(MESSAGE_DELAY_MS);
      } catch (e) {
        logger.error(`Failed to re-send paper: ${e}`);
      }
    }
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      chatId,
      `Re-posted ${sentCount} papers from last run (${lastRun.runTime}).`,
      logger
    );
    return new Response("OK");
  }
  if (text === "/scan" || text.startsWith("/scan ") || text.startsWith("/scan@")) {
    await runScan(env2, chatId, userId, username, logger, fetchAndSendPapers2);
    return new Response("OK");
  }
  if (text === "/review" || text.startsWith("/review ")) {
    logger.info(`/review triggered by @${username} (${userId})`);
    const list = await getReviewList(env2);
    if (list.entries.length === 0) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F50E} Nothing in the review queue. Papers land here when they score 3.0\u20135.0 \u2014 plausible, but no strong topic match.",
        logger
      );
      return new Response("OK");
    }
    if (text.trim() === "/review list") {
      const runStamp = list.updatedAt ? list.updatedAt.slice(0, 16).replace("T", " ") + " UTC" : "unknown";
      let msg = "\u{1F50E} <b>Review queue</b> \u2014 scored 3.0 to 5.0, <u>not</u> sent\n";
      msg += `<i>Run of ${escapeHtml(runStamp)} \xB7 ${list.entries.length} stored</i>

`;
      for (const entry of list.entries.slice(0, REVIEW_LIST_CAP)) {
        msg += `<b>${entry.score.toFixed(1)}</b> \xB7 <a href="${escapeHtml(entry.url)}">${escapeHtml(entry.title)}</a>
`;
        msg += `<i>${escapeHtml(entry.matchedGroups.join(", ") || "-")}</i>

`;
      }
      msg += "<i>Use /review for the card view with \u{1F44D}/\u{1F44E} actions.</i>";
      await sendChunked(env2, chatId, msg, logger);
      return new Response("OK");
    }
    const first = list.entries[0];
    const card = buildReviewCard(first, 0, list.entries.length, "");
    const body = formatPaperMessage(first);
    await sendTelegramMessage(
      env2.TELEGRAM_BOT_TOKEN,
      chatId,
      card.header + "\n\n" + body,
      logger,
      card.keyboard
    );
    return new Response("OK");
  }
  if (text === "/feedback") {
    logger.info(`/feedback triggered by @${username} (${userId})`);
    const summary = await getFeedbackSummary(env2);
    let msg = "\u{1F4AC} <b>Feedback</b>\n";
    msg += `<b>\u{1F44D} ${summary.total.up}</b> \xB7 <b>\u{1F44E} ${summary.total.down}</b>
`;
    if (summary.updatedAt) {
      msg += `<i>last vote ${summary.updatedAt.slice(0, 16).replace("T", " ")} UTC</i>
`;
    }
    const byDecision = Object.entries(summary.byDecision);
    if (byDecision.length > 0) {
      msg += "\n<b>By decision</b>\n";
      for (const [decision, tally] of byDecision) {
        msg += `\u2022 ${escapeHtml(decision)}: \u{1F44D} ${tally.up} / \u{1F44E} ${tally.down}
`;
      }
    }
    const byGroup = Object.entries(summary.byGroup).sort((a, b) => b[1].up + b[1].down - (a[1].up + a[1].down)).slice(0, 10);
    if (byGroup.length > 0) {
      msg += "\n<b>By group</b>\n";
      for (const [group3, tally] of byGroup) {
        msg += `\u2022 ${escapeHtml(group3)}: \u{1F44D} ${tally.up} / \u{1F44E} ${tally.down}
`;
      }
    }
    if (summary.recent.length > 0) {
      msg += "\n<b>Recent votes</b>\n";
      for (const vote of summary.recent.slice(0, 5)) {
        msg += `${vote.vote === "up" ? "\u{1F44D}" : "\u{1F44E}"} ${vote.score.toFixed(1)} \xB7 ${escapeHtml(vote.title.slice(0, 60))}
`;
      }
    }
    if (summary.total.up === 0 && summary.total.down === 0) {
      msg += "\n<i>No votes yet \u2014 tap \u{1F44D} or \u{1F44E} under a delivered paper.</i>";
    }
    await sendChunked(env2, chatId, msg, logger);
    return new Response("OK");
  }
  if (text === "/report" || text.startsWith("/report ")) {
    logger.info(`/report triggered by @${username} (${userId})`);
    let days = 14;
    const parts = text.split(" ");
    if (parts.length > 1) {
      const parsed = parseInt(parts[1], 10);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 60) days = parsed;
    }
    const logs = await getRunLogs(env2, days);
    if (logs.length === 0) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F4C8} No run logs stored yet for the last ${days} days.`,
        logger
      );
      return new Response("OK");
    }
    let msg = `\u{1F4C8} <b>Runs \u2014 last ${days} days</b>
`;
    msg += "<i>fetched -> relevant -> sent</i>\n\n";
    let totalFetched = 0;
    let totalAccepted = 0;
    let totalSent = 0;
    for (const log3 of logs) {
      totalFetched += log3.fetched;
      totalAccepted += log3.accepted;
      totalSent += log3.sent;
      msg += `<b>${escapeHtml(log3.date)}</b> \xB7 ${log3.fetched} -> ${log3.accepted} -> ${log3.sent}`;
      const d = log3.decisions || {};
      if (d.review) msg += ` (review ${d.review})`;
      if (d.reject) msg += ` (reject ${d.reject})`;
      msg += "\n";
    }
    const pass = totalFetched > 0 ? Math.round(totalAccepted / totalFetched * 100) : 0;
    msg += `
<b>Totals:</b> ${totalFetched} fetched, ${totalAccepted} relevant (${pass}%), ${totalSent} sent`;
    const latest = logs[0];
    const newest = latest?.newestBySource || {};
    const entries = Object.entries(newest);
    if (entries.length > 0) {
      msg += "\n\n<b>Newest item seen per source</b> (last run)\n";
      for (const [source, date] of entries) {
        msg += `\u2022 ${escapeHtml(source)}: ${escapeHtml(String(date).slice(0, 10))}
`;
      }
      msg += "<i>If these dates sit outside the window, the source has nothing new \u2014 not a failure.</i>";
    }
    msg += "\n<i>Stored in KV for 60 days \u2014 Worker Logs only keeps about 3 days.</i>";
    await sendChunked(env2, chatId, msg, logger);
    return new Response("OK");
  }
  if (text === "/status" || text === "/status@rf_paper_digest_bot") {
    logger.info(`/status triggered by @${username} (${userId})`);
    const sourceStatuses = await getLastRunStatus(env2);
    const lastRun = await getLastRun(env2);
    let statusMsg = "\u{1F4CA} <b>Bot Status</b>\n\n";
    if (lastRun) {
      statusMsg += `<b>Last Run:</b> ${new Date(lastRun.runTime).toLocaleString()}
`;
      statusMsg += `<b>Total Papers Found:</b> ${lastRun.totalPapersFound}
`;
      statusMsg += `<b>Relevant (passed filter):</b> ${lastRun.totalPapersAccepted ?? "-"}
`;
      if (lastRun.decisions) {
        const d = lastRun.decisions;
        statusMsg += `<i>strong ${d.strong_accept ?? 0} \xB7 accept ${d.accept ?? 0} \xB7 review ${d.review ?? 0} \xB7 reject ${d.reject ?? 0}</i>
`;
      }
      statusMsg += `<b>New Papers:</b> ${lastRun.totalPapersNew}
`;
      statusMsg += `<b>Sent:</b> ${lastRun.totalSent}
`;
      statusMsg += `<b>Failed:</b> ${lastRun.totalFailed}

`;
    } else {
      statusMsg += "<b>No previous run data</b>\n\n";
    }
    statusMsg += "<b>Per-Source Status:</b>\n";
    for (const status of sourceStatuses) {
      statusMsg += `\u2022 <b>${status.source}:</b> ${status.papersFound} found`;
      if (status.skipped) {
        statusMsg += ` (skipped: ${status.skipped})`;
      }
      if (status.errors.length > 0) {
        statusMsg += `, ${status.errors.length} error(s)`;
      }
      statusMsg += "\n";
    }
    if (sourceStatuses.length === 0) {
      statusMsg += "No source runs recorded yet.\n";
    }
    const kvList = await env2.PAPER_KV.list({ prefix: "sent:", limit: 1e3 });
    statusMsg += `
<b>Tracked Papers in KV:</b> ${kvList.keys.length}`;
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, statusMsg, logger);
    return new Response("OK");
  }
  if (text === "/help" || text.startsWith("/help@")) {
    const helpMsg = "\u{1F916} <b>Paperboy Commands</b>\n\n/scan - Scan now: query the sources and deliver new papers.\n/settings - Field, where papers go (this chat or a channel), daily time.\n/review [list] - Borderline papers (score 3.0-5.0) that were not sent; \u{1F44D} publishes.\n/report [days] - Run history: fetched -> relevant -> sent (default 14 days).\n/feedback - Tally of the \u{1F44D}/\u{1F44E} buttons under delivered papers.\n/topics [section] - Show the topic list.\n/export - Get your topic list as a .txt. Add your own keywords under [include.keywords], then send the file back.\n/add, /remove <section> <term> - Edit one term, e.g. /add keywords graph neural network.\n/reset - Restore your field's preset topic list.\n/recent [n] - Re-send papers from the last run (default 5, max 10).\n/status - Last run time, papers per source, errors.\n/update - Check for a new version and update in one tap.\n/version - Show the running version.\n/help - Show this message.\n\nA digest runs automatically once a day at the time set in /settings.\nTap \u{1F44D}/\u{1F44E} under any paper \u2014 votes are kept for two weeks so thresholds can be tuned.";
    await sendTelegramMessage(env2.TELEGRAM_BOT_TOKEN, chatId, helpMsg, logger);
    return new Response("OK");
  }
  return new Response("OK");
}
__name(handleUpdateInner, "handleUpdateInner");
async function handleTelegramUpdate(env2, update, logger, fetchAndSendPapers2) {
  try {
    return await handleUpdateInner(env2, update, logger, fetchAndSendPapers2);
  } catch (e) {
    logger.error(`command handler threw: ${e}`);
    const chatId = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id;
    const fromId = update?.message?.from?.id ?? update?.callback_query?.from?.id;
    let operator = false;
    try {
      operator = isAuthorizedUser(env2, fromId, logger, (await loadSettings(env2)).ownerId);
    } catch {
      operator = false;
    }
    if (chatId && operator) {
      await sendTelegramMessage(
        env2.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u26A0\uFE0F That command failed: ${escapeHtml(String(e))}
<i>Nothing was changed.</i>`,
        logger
      );
    }
    return new Response("OK");
  }
}
__name(handleTelegramUpdate, "handleTelegramUpdate");

// src/handlers/setup.ts
var WEBHOOK_MARKER_KEY = "setup:webhook";
var ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];
async function sha256Hex2(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex2, "sha256Hex");
function page(title2, body, status = 200) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title2)} \xB7 ${BOT_NAME}</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --text:#1d2430; --muted:#5b6575; --accent:#2aabee; --ok:#1a7f37; --bad:#c62828; }
  @media (prefers-color-scheme: dark) { :root { --bg:#12151a; --card:#1c2128; --text:#e6e9ee; --muted:#9aa4b2; --ok:#4ac26b; --bad:#ff6b6b; } }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--text); }
  main { max-width:560px; margin:6vh auto; padding:0 16px; }
  .card { background:var(--card); border-radius:16px; padding:28px; box-shadow:0 2px 14px rgba(0,0,0,.08); }
  h1 { font-size:1.4rem; margin:0 0 8px; }
  p { margin:10px 0; } .muted { color:var(--muted); font-size:.92rem; }
  .ok { color:var(--ok); } .bad { color:var(--bad); }
  .btn { display:inline-block; margin:16px 0 8px; padding:14px 22px; border-radius:12px; background:var(--accent); color:#fff; font-weight:600; text-decoration:none; }
  code { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:.9em; word-break:break-all; }
  ol { padding-left:20px; } li { margin:6px 0; }
</style></head>
<body><main><div class="card">${body}</div>
<p class="muted" style="text-align:center">${BOT_NAME} \xB7 <a href="https://github.com/mmd-kad/Paper-Boy">GitHub</a></p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer"
    }
  });
}
__name(page, "page");
function errorPage(title2, detail, status = 500) {
  return page(title2, `<h1 class="bad">${escapeHtml(title2)}</h1><p>${detail}</p>`, status);
}
__name(errorPage, "errorPage");
function rootPage() {
  return page(
    "Running",
    `<h1>${BOT_NAME} is running</h1>
     <p>Finish (or re-check) the setup on the <a href="/setup">setup page</a>.</p>
     <p class="muted">Health check: <a href="/health">/health</a></p>`
  );
}
__name(rootPage, "rootPage");
async function handleSetupPage(request, env2, logger) {
  if (!env2.TELEGRAM_BOT_TOKEN) {
    return errorPage(
      "Bot token missing",
      "Add your BotFather token as the <code>TELEGRAM_BOT_TOKEN</code> secret (Cloudflare dashboard \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets), then reload this page."
    );
  }
  const origin = new URL(request.url).origin;
  if (!origin.startsWith("https://")) {
    return errorPage(
      "HTTPS address needed",
      `Telegram only delivers to HTTPS addresses, and this page was opened at <code>${escapeHtml(origin)}</code>. Open <code>/setup</code> on your deployed <code>workers.dev</code> address instead.`,
      400
    );
  }
  const me = await callTelegram(env2.TELEGRAM_BOT_TOKEN, "getMe");
  if (!me?.ok || !me.result?.username) {
    logger.error(`setup: getMe failed: ${me?.description}`);
    return errorPage(
      "Telegram rejected the bot token",
      `Telegram said: <code>${escapeHtml(String(me?.description || "no answer"))}</code>.<br>Check <code>TELEGRAM_BOT_TOKEN</code> (copy it again from @BotFather), save, and reload this page.`,
      502
    );
  }
  const username = me.result.username;
  const webhookUrl = `${origin}/webhook`;
  const secret = await expectedWebhookSecret(env2);
  const marker = (await sha256Hex2(`${webhookUrl}|${secret}|${ALLOWED_UPDATES.join(",")}`)).slice(0, 32);
  const info3 = await callTelegram(env2.TELEGRAM_BOT_TOKEN, "getWebhookInfo");
  const storedMarker = await env2.PAPER_KV.get(WEBHOOK_MARKER_KEY);
  let webhookNote = "Webhook already connected.";
  if (!(info3?.ok && info3.result?.url === webhookUrl && storedMarker === marker)) {
    const set = await callTelegram(env2.TELEGRAM_BOT_TOKEN, "setWebhook", {
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: ALLOWED_UPDATES
    });
    if (!set?.ok) {
      logger.error(`setup: setWebhook failed: ${set?.description}`);
      return errorPage(
        "Could not connect the webhook",
        `Telegram said: <code>${escapeHtml(String(set?.description || "no answer"))}</code>. Reload this page to try again.`,
        502
      );
    }
    const commands = await setBotCommands(env2.TELEGRAM_BOT_TOKEN, logger);
    if (!commands.ok) logger.warn(`setup: setMyCommands failed: ${commands.description}`);
    await env2.PAPER_KV.put(WEBHOOK_MARKER_KEY, marker);
    webhookNote = "Webhook connected and command menu published.";
    logger.info(`setup: webhook set to ${webhookUrl}`);
  }
  if (await env2.PAPER_KV.get(ORIGIN_KEY) !== origin) await env2.PAPER_KV.put(ORIGIN_KEY, origin);
  const settings = await loadSettings(env2);
  const botLink = `https://t.me/${encodeURIComponent(username)}`;
  if (envOwnerId(env2) !== void 0) {
    return page(
      "Set up",
      `<h1 class="ok">\u2713 Locked to your Telegram ID</h1>
       <p>Bot: <b>@${escapeHtml(username)}</b> \xB7 ${escapeHtml(webhookNote)}</p>
       <p>Open the bot and send <b>/start</b>. It answers only the Telegram account set in <code>OWNER_ID</code>; no claim step is needed.</p>
       <a class="btn" href="${botLink}">Open in Telegram</a>`
    );
  }
  if (hasOwner(env2, settings)) {
    return page(
      "Set up",
      `<h1 class="ok">\u2713 ${BOT_NAME} is set up</h1>
       <p>Bot: <b>@${escapeHtml(username)}</b> \xB7 ${escapeHtml(webhookNote)}</p>
       <p>This bot already has an owner. Change the field, delivery or daily time with <code>/settings</code> in the bot.</p>
       <a class="btn" href="${botLink}">Open @${escapeHtml(username)}</a>`
    );
  }
  const claim = await getOrCreateClaimCode(env2);
  const claimLink = `${botLink}?start=claim_${encodeURIComponent(claim.code)}`;
  const minutes = Math.max(1, Math.round((claim.expiresAt - Date.now()) / 6e4));
  return page(
    "Claim your bot",
    `<h1>Almost done \u{1F389}</h1>
     <p class="ok">\u2713 Bot <b>@${escapeHtml(username)}</b> found \xB7 ${escapeHtml(webhookNote)}</p>
     <ol>
       <li>Tap the button to open the bot in Telegram, then tap <b>Start</b>. That makes you its owner.</li>
       <li>Answer three quick questions with buttons: your field, where papers go, and the daily time.</li>
     </ol>
     <a class="btn" href="${claimLink}">Open in Telegram</a>
     <p class="muted">The link works once and expires in about ${minutes} min. Whoever opens it first becomes the owner, so do it now and don't share this page.
     If the button doesn't open Telegram, send this to @${escapeHtml(username)}: <code>/start claim_${escapeHtml(claim.code)}</code></p>`
  );
}
__name(handleSetupPage, "handleSetupPage");

// src/index.ts
function deduplicatePapers(papers) {
  const seen = /* @__PURE__ */ new Set();
  const unique = [];
  for (const paper of papers) {
    if (!seen.has(paper.id)) {
      seen.add(paper.id);
      unique.push(paper);
    }
  }
  return unique;
}
__name(deduplicatePapers, "deduplicatePapers");
function sortByScoreThenDate(papers) {
  return [...papers].sort((a, b) => {
    const byScore = (b.score ?? 0) - (a.score ?? 0);
    if (Math.abs(byScore) > 1e-3) return byScore;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });
}
__name(sortByScoreThenDate, "sortByScoreThenDate");
async function fetchSource(name, fetcher, fetchOptions, logger, apiKey) {
  const startTime = Date.now();
  logger.info(`Starting fetch from ${name}...`);
  const result = await fetcher(fetchOptions, logger, apiKey);
  const duration = Date.now() - startTime;
  logger.info(`${name} completed in ${duration}ms: ${result.papers.length} papers, ${result.errors.length} errors`);
  return { name, result };
}
__name(fetchSource, "fetchSource");
async function fetchAndSendPapers(env2, logger, opts = {}) {
  const runStartedAt = Date.now();
  const fetchDeadline = opts.budgetMs ? runStartedAt + Math.floor(opts.budgetMs * 0.7) : void 0;
  if (opts.budgetMs) {
    if (logger.maxRetries === void 0) logger.maxRetries = 1;
    if (logger.requestTimeoutMs === void 0) logger.requestTimeoutMs = 12e3;
  }
  const allErrors = [];
  let totalSent = 0;
  let totalFailed = 0;
  let papersFound = 0;
  let papersNew = 0;
  let papersAccepted = 0;
  const now = /* @__PURE__ */ new Date();
  const toDate = now.toISOString();
  const fromDate = new Date(now.getTime() - QUERY_WINDOW_HOURS * 60 * 60 * 1e3).toISOString();
  logger.info(`Fetching papers from ${fromDate} to ${toDate}`);
  const settings = await loadSettings(env2);
  const taxonomy = await loadTaxonomy(env2);
  const target = resolveDeliveryTarget(settings, env2);
  const emptyResult = /* @__PURE__ */ __name((reason) => ({
    totalSent: 0,
    totalFailed: 0,
    errors: [reason],
    papersFound: 0,
    papersAccepted: 0,
    papersNew: 0,
    decisions: { strong_accept: 0, accept: 0, review: 0, reject: 0 },
    allPapers: [],
    sourceStatuses: []
  }), "emptyResult");
  if (anchorTermCount(taxonomy) === 0) {
    logger.warn("No topics yet (blank taxonomy): skipping the run");
    return emptyResult("No topics yet: choose a field in /settings or import a taxonomy file");
  }
  if (!target) {
    logger.warn("No delivery target: claim the bot on /setup first");
    return emptyResult("No owner or channel yet: open /setup on the Worker and claim the bot");
  }
  const queryState = await loadQueryState(env2);
  const plan = buildFetchPlan(taxonomy, settings.field, queryState);
  logger.info(
    `Field: ${settings.field || "rf (default)"} \xB7 ${plan.chunks.length} query chunk(s), ${plan.keywords.length} of ${plan.totalTerms} terms this run \xB7 ${plan.categories.length} arXiv categories \xB7 delivering to ${target.kind}`
  );
  const n = plan.chunks.length;
  const otherPages = n >= 3 ? 1 : 2;
  const firstPages = n <= 1 ? ARXIV_MAX_PAGES : Math.max(1, ARXIV_MAX_PAGES - otherPages * (n - 1));
  const optionsFor = /* @__PURE__ */ __name((sourceName) => plan.chunks.map((chunk, i) => ({
    keywords: chunk,
    categories: i === 0 ? plan.categories : [],
    fromDate,
    toDate,
    maxResults: 200,
    maxPages: i === 0 ? firstPages : otherPages
  })).slice(0, sourceName === "Crossref" || sourceName === "arXiv" ? n : 1), "optionsFor");
  const allPapers = [];
  const sourceStatuses = [];
  const newestBySource = {};
  const sourcesToFetch = [
    { name: "Crossref", fetcher: fetchFromCrossref, enabled: SOURCES.crossref.enabled, apiKey: void 0 },
    { name: "arXiv", fetcher: fetchFromArxiv, enabled: SOURCES.arxiv.enabled, apiKey: void 0 },
    // IEEE is a single fast request; place it after arXiv so the two core
    // recency sources always run first. It is cut only if the budget is
    // already exhausted (a manual scan) - the daily cron always reaches it.
    { name: "IEEE", fetcher: fetchFromIEEE, enabled: SOURCES.ieee_xplore.enabled, apiKey: env2.IEEE_API_KEY },
    { name: "Semantic Scholar", fetcher: fetchFromSemanticScholar, enabled: SOURCES.semantic_scholar.enabled, apiKey: env2.SEMANTIC_SCHOLAR_API_KEY },
    { name: "OpenAlex", fetcher: fetchFromOpenAlex, enabled: SOURCES.openalex.enabled, apiKey: void 0 }
  ];
  for (let i = 0; i < sourcesToFetch.length; i++) {
    const source = sourcesToFetch[i];
    if (opts.budgetMs && Date.now() - runStartedAt > opts.budgetMs) {
      logger.warn(`Time budget reached \u2014 skipping ${source.name}`);
      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [],
        skipped: "time budget reached",
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      continue;
    }
    if (!source.enabled) {
      logger.info(`${source.name} is disabled, skipping`);
      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [],
        skipped: "disabled in config",
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      continue;
    }
    if ((source.name === "Semantic Scholar" || source.name === "IEEE") && !source.apiKey) {
      logger.warn(`${source.name} skipped: no API key provided`);
      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [],
        skipped: "no API key",
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      continue;
    }
    try {
      const name = source.name;
      const result = { source: name, papers: [], errors: [] };
      const requests = optionsFor(name);
      for (let r = 0; r < requests.length; r++) {
        if (r > 0 && fetchDeadline && Date.now() > fetchDeadline) {
          result.errors.push(`skipped ${requests.length - r} query chunk(s): time budget`);
          break;
        }
        const part = await fetchSource(name, source.fetcher, requests[r], logger, source.apiKey);
        result.papers.push(...part.result.papers);
        result.errors.push(...part.result.errors);
      }
      papersFound += result.papers.length;
      allPapers.push(...result.papers);
      for (const paper of result.papers) {
        const seen = newestBySource[name];
        if (!seen || paper.publishedAt > seen) newestBySource[name] = paper.publishedAt;
      }
      allErrors.push(...result.errors.map((e) => `${name}: ${e}`));
      sourceStatuses.push({
        source: name,
        papersFound: result.papers.length,
        papersNew: 0,
        // Will update after dedup/freshness filter
        errors: result.errors,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      logger.info(`${name} returned ${result.papers.length} papers from ${requests.length} request(s)`);
    } catch (e) {
      const errorMsg = `${source.name} fetch failed: ${e}`;
      allErrors.push(errorMsg);
      logger.error(errorMsg);
      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [String(e)],
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    if (i < sourcesToFetch.length - 1) {
      await sleep(opts.sourceDelayMs ?? SOURCE_DELAY_MS);
    }
  }
  await saveQueryState(env2, plan.nextState);
  const uniquePapers = deduplicatePapers(allPapers);
  logger.info(`Total unique papers after deduplication: ${uniquePapers.length}`);
  logger.deadlineAt = fetchDeadline;
  const compiled = compileTaxonomy(taxonomy, categoryPolicyFor(settings.field));
  const scoredPapers = uniquePapers.slice(0, MAX_SCORED_PAPERS).map((p) => scorePaper(p, compiled));
  const decisions = countDecisions(scoredPapers);
  for (const scored of scoredPapers) {
    logger.info(
      `[gate] ${scored.decision} ${scored.score.toFixed(1)} | ${scored.matchedGroups.join(",") || "-"} | ${scored.title.slice(0, 80)}`
    );
  }
  const acceptedPapers = scoredPapers.filter(isSendable);
  papersAccepted = acceptedPapers.length;
  const reviewEntries = scoredPapers.filter((p) => p.decision === "review").map((p) => ({
    id: p.id,
    title: p.title,
    score: p.score,
    matchedGroups: p.matchedGroups,
    reason: p.reason,
    url: p.url,
    publishedAt: p.publishedAt,
    abstract: p.abstract,
    authors: p.authors,
    journal: p.journal,
    doi: p.doi,
    arxivId: p.arxivId
  }));
  await saveReviewList(env2, reviewEntries);
  logger.info(
    `Relevance gate: ${scoredPapers.length} scored, ${papersAccepted} accepted (strong=${decisions.strong_accept}, accept=${decisions.accept}, review=${decisions.review}, reject=${decisions.reject})`
  );
  const sortedPapers = sortByScoreThenDate(acceptedPapers);
  const freshnessCutoff = new Date(now.getTime() - FRESHNESS_HOURS * 60 * 60 * 1e3);
  const paperIds = sortedPapers.filter((p) => new Date(p.publishedAt) >= freshnessCutoff).map((p) => p.id);
  const sentMap = paperIds.length > 0 ? await batchIsPaperSent(env2, paperIds) : /* @__PURE__ */ new Map();
  const papersToSend = [];
  for (const paper of sortedPapers) {
    const paperDate = new Date(paper.publishedAt);
    if (paperDate < freshnessCutoff) continue;
    if (sentMap.get(paper.id)) continue;
    papersToSend.push(paper);
  }
  papersNew = papersToSend.length;
  logger.info(`New accepted papers to send (within ${FRESHNESS_HOURS}h): ${papersNew}`);
  for (const status of sourceStatuses) {
    status.papersNew = Math.min(status.papersFound, papersNew);
  }
  if (papersToSend.length > 0) {
    const maxPapers = opts.maxPapers ?? SCHEDULED_MAX_PAPERS;
    const papersToSendNow = papersToSend.slice(0, maxPapers);
    if (papersToSend.length > maxPapers) {
      logger.warn(`Limiting to ${maxPapers} papers for this run (${papersToSend.length} total new papers; the rest go on the next run)`);
    }
    const sentPaperIds = [];
    for (const paper of papersToSendNow) {
      if (opts.budgetMs && Date.now() - runStartedAt > opts.budgetMs) {
        logger.warn(`Time budget of ${opts.budgetMs}ms reached \u2014 stopping sends early`);
        allErrors.push("Stopped early to stay within the time budget; remaining papers will be sent on the next run");
        break;
      }
      try {
        const result = await sendPaperToChats(env2, paper, logger, target);
        totalSent += result.sent;
        totalFailed += result.failed;
        if (result.sent > 0) {
          sentPaperIds.push(paper.id);
          logger.info(`Sent paper: ${paper.title} (${result.sent} targets)`);
        }
      } catch (e) {
        totalFailed++;
        allErrors.push(`Failed to send "${paper.title}": ${e}`);
        logger.error(`Failed to send paper: ${e}`);
      }
    }
    await saveFeedbackMap(
      env2,
      dayTag(),
      papersToSendNow.map((p) => ({
        code: shortCode(p.id),
        id: p.id,
        title: p.title,
        score: p.score ?? 0,
        decision: p.decision ?? "unknown",
        matchedGroups: p.matchedGroups || [],
        url: p.url
      }))
    );
    if (sentPaperIds.length > 0) {
      await batchMarkPaperSent(env2, sentPaperIds);
    }
    if (sentPaperIds.length < papersToSend.length) {
      allErrors.push(
        `Sent ${sentPaperIds.length} of ${papersToSend.length} new papers; the remaining ${papersToSend.length - sentPaperIds.length} will be sent on the next scheduled run`
      );
    }
  } else {
    logger.info("No new papers to send");
  }
  const lastRunData = {
    runTime: now.toISOString(),
    totalPapersFound: papersFound,
    totalPapersAccepted: papersAccepted,
    decisions,
    totalPapersNew: papersNew,
    totalSent,
    totalFailed,
    sources: sourceStatuses,
    papers: acceptedPapers
    // Only relevant papers, so /recent can't replay rejects
  };
  await saveLastRun(env2, lastRunData);
  await saveRunLog(env2, {
    date: dayTag(),
    runTime: now.toISOString(),
    fetched: papersFound,
    accepted: papersAccepted,
    newCount: papersNew,
    sent: totalSent,
    decisions,
    sources: sourceStatuses.map((s) => ({
      source: s.source,
      found: s.papersFound,
      skipped: s.skipped,
      errorCount: s.errors.length
    })),
    reviewTitles: reviewEntries.slice(0, REVIEW_LIST_CAP).map((e) => e.title),
    newestBySource
  });
  await saveLastRunStatus(env2, sourceStatuses);
  return { totalSent, totalFailed, errors: allErrors, papersFound, papersAccepted, papersNew, decisions, allPapers, sourceStatuses };
}
__name(fetchAndSendPapers, "fetchAndSendPapers");
async function runScheduledFetch(env2, scheduledTime, opts = {}) {
  const logger = createLogger(env2);
  logger.info(`Scheduled run triggered at ${new Date(scheduledTime).toISOString()}`);
  try {
    const result = await fetchAndSendPapers(env2, logger, opts);
    logger.info(`Scheduled run complete: sent=${result.totalSent}, failed=${result.totalFailed}, found=${result.papersFound}, new=${result.papersNew}`);
    if (result.errors.length > 0) {
      logger.warn(`Errors: ${result.errors.join("; ")}`);
    }
    return result;
  } catch (e) {
    logger.error(`Scheduled run failed: ${e}`);
    return null;
  }
}
__name(runScheduledFetch, "runScheduledFetch");
var index_default = {
  async fetch(request, env2, ctx) {
    const logger = createLogger(env2);
    const url = new URL(request.url);
    if (url.pathname === "/setup" && (request.method === "GET" || request.method === "HEAD")) {
      return handleSetupPage(request, env2, logger);
    }
    if (url.pathname === "/setup-commands") {
      if (request.method !== "POST") {
        return new Response("Method not allowed: use POST with X-Run-Token", { status: 405 });
      }
      if (!verifyRunToken(request, env2)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const result = await setBotCommands(env2.TELEGRAM_BOT_TOKEN, logger);
      return new Response(
        JSON.stringify({ ...result, commands: botCommandList() }, null, 2),
        { headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({
        status: "ok",
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        version: VERSION
      }), { headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname === "/fetch" && request.method === "POST") {
      if (!verifyRunToken(request, env2)) {
        logger.warn("Unauthorized /fetch attempt: invalid or missing X-Run-Token");
        return new Response("Unauthorized", { status: 401 });
      }
      logger.info("Manual fetch triggered via HTTP");
      const result = await fetchAndSendPapers(env2, logger, {
        maxPapers: MANUAL_MAX_PAPERS,
        budgetMs: MANUAL_RUN_BUDGET_MS,
        sourceDelayMs: 500
      });
      return new Response(JSON.stringify(result), {
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url.pathname === "/run-cron" && request.method === "POST") {
      if (!verifyRunToken(request, env2)) {
        logger.warn("Unauthorized /run-cron attempt: invalid or missing X-Run-Token");
        return new Response("Unauthorized", { status: 401 });
      }
      logger.info("Scheduled pipeline triggered manually via /run-cron");
      const full = url.searchParams.get("full") === "1";
      const result = await runScheduledFetch(
        env2,
        Date.now(),
        full ? {} : { budgetMs: MANUAL_RUN_BUDGET_MS, sourceDelayMs: 500 }
      );
      return new Response(JSON.stringify({ status: result ? "completed" : "failed", result }), {
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }
      if (!await verifyWebhookRequest(request, env2)) {
        logger.warn("Invalid webhook secret token");
        return new Response("Unauthorized", { status: 401 });
      }
      const update = await request.json();
      ctx.waitUntil(checkPendingUpdate(env2, logger).catch((e) => logger.warn(`pending-update check failed: ${e}`)));
      const promise = handleTelegramUpdate(
        env2,
        update,
        logger,
        () => fetchAndSendPapers(env2, logger, {
          maxPapers: MANUAL_MAX_PAPERS,
          budgetMs: MANUAL_RUN_BUDGET_MS,
          sourceDelayMs: 500
        })
      );
      ctx.waitUntil(promise);
      return new Response("OK");
    }
    if (url.pathname === "/" && request.method === "GET") return rootPage();
    return new Response("Not found", { status: 404 });
  },
  // Cron trigger handler.
  // MUST be a property of this default export object. A separate top-level
  // `export async function scheduled(...)` is IGNORED whenever a default export
  // exists, and every cron firing then dies instantly with
  // "Handler does not export a scheduled() function" (0 subrequests, KV untouched).
  //
  // The cron fires every 30 minutes; the digest runs once a day at the owner's
  // chosen local hour (see /settings). A tick that is not due costs one KV read.
  async scheduled(event, env2, _ctx) {
    const logger = createLogger(env2);
    await checkPendingUpdate(env2, logger).catch((e) => logger.warn(`pending-update check failed: ${e}`));
    const settings = await loadSettings(env2);
    if (!isDueHour(event.scheduledTime, settings)) return;
    const lastRunDate = await env2.PAPER_KV.get(SCHEDULE_GUARD_KEY);
    const { due, localDate } = isDue(event.scheduledTime, settings, lastRunDate);
    if (!due) return;
    await env2.PAPER_KV.put(SCHEDULE_GUARD_KEY, localDate, { expirationTtl: 3 * 86400 });
    await runScheduledFetch(env2, event.scheduledTime);
    const ownerChat = operatorIds(env2, settings.ownerId)[0];
    await notifyIfUpdateAvailable(env2, ownerChat, logger).catch((e) => logger.warn(`update check failed: ${e}`));
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
