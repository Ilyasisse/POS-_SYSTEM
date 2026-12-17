import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { after, afterEach } from "node:test";
import { JSDOM } from "jsdom";
import ts from "typescript";
import React from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost",
  pretendToBeVisual: true,
});
for (const name of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLSelectElement",
  "HTMLTextAreaElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "HTMLAnchorElement",
  "Node",
  "NodeFilter",
  "Element",
  "DocumentFragment",
  "MutationObserver",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
  "CustomEvent",
  "FormData",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
]) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value:
      typeof dom.window[name] === "function" &&
      /^(getComputedStyle|requestAnimationFrame|cancelAnimationFrame)$/.test(name)
        ? dom.window[name].bind(dom.window)
        : dom.window[name],
  });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = () => ({
  matches: false,
  media: "",
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent() {
    return false;
  },
});
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.IntersectionObserver = globalThis.IntersectionObserver;
if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
if (!HTMLElement.prototype.setPointerCapture) HTMLElement.prototype.setPointerCapture = () => {};
if (!HTMLElement.prototype.releasePointerCapture)
  HTMLElement.prototype.releasePointerCapture = () => {};
if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};

const rtl = createRequire(path.join(process.cwd(), "package.json"))("@testing-library/react");
export const { render, fireEvent, screen, within, waitFor, act } = rtl;
afterEach(() => {
  rtl.cleanup();
  window.sessionStorage.clear();
  window.localStorage.clear();
});
after(() => dom.window.close());

const require = createRequire(path.join(process.cwd(), "package.json"));
export function json(body, ok = true) {
  return { ok, status: ok ? 200 : 400, json: async () => body };
}

export function loadReactModule(file, options = {}) {
  const root = options.root ?? process.cwd();
  const cache = new Map();
  const navigation = [];
  const toasts = [];
  const actions = [];
  const intervals = [];
  const clearedIntervals = [];
  const toast = (value) => toasts.push(value);
  const location = {
    assign: (url) => navigation.push(["assign", url]),
    reload: () => navigation.push(["reload"]),
  };
  const router = {
    refresh: () => navigation.push(["refresh"]),
    replace: (url) => navigation.push(["replace", url]),
    push: (url) => navigation.push(["push", url]),
  };
  const fakeWindow = new Proxy(window, {
    get(target, key) {
      if (key === "location") return location;
      if (key === "prompt") return options.prompt ?? (() => null);
      if (key === "setInterval")
        return (callback, delay) => {
          const id = window.setInterval(callback, delay);
          intervals.push({ callback, delay, id });
          return id;
        };
      if (key === "clearInterval")
        return (id) => {
          clearedIntervals.push(id);
          window.clearInterval(id);
        };
      if (key === "setTimeout" && options.onTimeout)
        return (callback, delay) => {
          options.onTimeout(callback, delay);
          return window.setTimeout(callback, delay);
        };
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const defaults = {
    "next/navigation": {
      useRouter: () => router,
      useSearchParams: () => new URLSearchParams(),
      notFound() {
        throw new Error("notFound");
      },
    },
    "next/link": {
      __esModule: true,
      default: ({ prefetch: _prefetch, children, ...props }) => {
        void _prefetch;
        return React.createElement("a", props, children);
      },
    },
    "next/image": {
      __esModule: true,
      default: ({ priority: _priority, fill: _fill, ...props }) => {
        void _priority;
        void _fill;
        return React.createElement("img", props);
      },
    },
    "@/components/ui/toast": { useToast: () => ({ toast }), ToastOnMount: () => null },
    "@/components/AosInitializer": { useAos() {} },
    "@/lib/admin/order-typography": { orderFont: { className: "order-font" } },
    "@/lib/prisma": {
      prisma: new Proxy(
        {},
        {
          get(_target, key) {
            throw new Error("Unexpected database access: " + String(key));
          },
        },
      ),
    },
    "posthog-js": { __esModule: true, default: { capture() {} } },
    "server-only": {},
  };
  const overrides = { ...defaults, ...options.overrides };
  function resolve(file) {
    for (const candidate of [
      file,
      file + ".tsx",
      file + ".ts",
      file + ".mjs",
      path.join(file, "index.tsx"),
      path.join(file, "index.ts"),
    ])
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    throw new Error("Missing test module " + file);
  }
  function load(filename, entry = false) {
    filename = resolve(filename);
    if (cache.has(filename)) return cache.get(filename).exports;
    const compiledModule = { exports: {} };
    cache.set(filename, compiledModule);
    const source = fs.readFileSync(filename, "utf8");
    const exposed =
      entry && options.expose?.length
        ? "\nexports.exposed = { " + options.expose.join(", ") + " };"
        : "";
    const js = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    const context = {
      module: compiledModule,
      exports: compiledModule.exports,
      console,
      Date: options.Date ?? Date,
      crypto: globalThis.crypto,
      window: fakeWindow,
      document,
      navigator: options.navigator ?? navigator,
      FormData: window.FormData,
      sessionStorage: window.sessionStorage,
      localStorage: window.localStorage,
      fetch:
        options.fetch ??
        (() => {
          throw new Error("Unexpected fetch");
        }),
      process: { env: { NODE_ENV: "test" } },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      URL,
      URLSearchParams,
      AbortController,
      require(specifier) {
        if (Object.hasOwn(overrides, specifier)) return overrides[specifier];
        let resolved;
        if (specifier.startsWith("@/")) resolved = path.join(root, "src", specifier.slice(2));
        else if (specifier.startsWith("."))
          resolved = path.resolve(path.dirname(filename), specifier);
        else return require(specifier);
        if (/[/\\]actions(?:\.ts)?$/.test(resolved))
          return new Proxy(
            { __esModule: true },
            {
              get(target, key) {
                if (key in target) return target[key];
                return async (...args) => {
                  actions.push({ name: key, args });
                  return { message: "Saved", redirectTo: "/saved" };
                };
              },
            },
          );
        return load(resolved);
      },
      ...(options.globals ?? {}),
    };
    vm.runInNewContext(js + exposed, context, { filename });
    return compiledModule.exports;
  }
  const exports = load(path.join(root, file), true);
  return { ...exports, navigation, toasts, actions, intervals, clearedIntervals };
}
