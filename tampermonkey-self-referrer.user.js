// ==UserScript==
// @name         Self-Referer Origin (Chrome)
// @namespace    https://example.com/userscripts
// @version      1.5.2
// @description  Erzwingt einen document.referrer, der auf den Origin der aktuellen Seite zeigt.
// @author       Mike
// @match        *://*/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/henosch/self-referrer-origin/main/tampermonkey-self-referrer.user.js
// @updateURL    https://raw.githubusercontent.com/henosch/self-referrer-origin/main/tampermonkey-self-referrer.user.js
// ==/UserScript==

(function () {
  'use strict';

  const scriptId = 'self-referrer-origin';
  const logPrefix = `[${scriptId}]`;

  const getCurrentOrigin = () => {
    if (typeof location.origin === 'string' && location.origin.length > 0) {
      return location.origin;
    }
    return `${location.protocol}//${location.host}`;
  };

  const overrideTargets = () => [
    typeof Document === 'function' ? Document.prototype : undefined,
    typeof HTMLDocument === 'function' ? HTMLDocument.prototype : undefined,
    Object.getPrototypeOf(document),
    document,
  ].filter(Boolean);

  const descriptorHasGetter = (descriptor) => descriptor && typeof descriptor.get === 'function';

  const isOurGetter = (descriptor) => descriptorHasGetter(descriptor) && descriptor.get === getCurrentOrigin;

  const getDescriptor = (target) => Object.getOwnPropertyDescriptor(target, 'referrer');

  const hasOurOverride = () => overrideTargets().some((target) => isOurGetter(getDescriptor(target)));

  const logOverrideChange = (target, descriptor, action) => {
    const targetName = target === document
      ? 'document'
      : target === Object.getPrototypeOf(document)
        ? 'document.__proto__'
        : target === Document.prototype
          ? 'Document.prototype'
          : target === HTMLDocument.prototype
            ? 'HTMLDocument.prototype'
            : String(target);

    // Suppress noise for our own housekeeping steps.
    if (action === 'delete' && descriptorHasGetter(descriptor) && descriptor.get.name === 'get referrer') {
      return;
    }
    if (action === 'define' && descriptorHasGetter(descriptor) && descriptor.get === getCurrentOrigin) {
      return;
    }

    const info = {
      action,
      target: targetName,
      configurable: descriptor ? Boolean(descriptor.configurable) : undefined,
      enumerable: descriptor ? Boolean(descriptor.enumerable) : undefined,
      getter: descriptorHasGetter(descriptor) ? descriptor.get.name || 'anonymous' : undefined,
      timestamp: new Date().toISOString(),
      stack: new Error().stack,
    };

    console.warn(`${logPrefix} referrer override change`, info);
  };

  const deleteIfPossible = (target) => {
    try {
      const before = getDescriptor(target);
      const result = Reflect.deleteProperty(target, 'referrer');
      if (before) {
        logOverrideChange(target, before, 'delete');
      }
      return result;
    } catch (error) {
      return false;
    }
  };

  const defineOverride = (target) => {
    const descriptor = {
      configurable: false,
      enumerable: false,
      get: getCurrentOrigin,
    };
    try {
      Object.defineProperty(target, 'referrer', descriptor);
      logOverrideChange(target, descriptor, 'define');
      return true;
    } catch (error) {
      return false;
    }
  };

  const applyOverride = () => {
    let changed = false;

    for (const target of overrideTargets()) {
      const descriptorBefore = getDescriptor(target);
      if (!isOurGetter(descriptorBefore)) {
        deleteIfPossible(target);
        if (defineOverride(target)) {
          changed = true;
        }
      }
    }

    if (!hasOurOverride() && typeof document.__defineGetter__ === 'function') {
      try {
        document.__defineGetter__('referrer', getCurrentOrigin);
        console.warn(`${logPrefix} applied __defineGetter__ fallback`);
        changed = true;
      } catch (error) {
        console.warn(`${logPrefix} __defineGetter__ failed`, error);
      }
    }

    return changed;
  };

  const ensureOverride = () => {
    applyOverride();

    if (!hasOurOverride()) {
      const deadline = Date.now() + 15000;

      const retry = () => {
        applyOverride();
        if (hasOurOverride()) {
          return;
        }
        if (Date.now() < deadline) {
          setTimeout(retry, 25);
        }
      };

      retry();
    }
  };

  const guardRedefinition = () => {
    const originalDefineProperty = Object.defineProperty;
    const originalDeleteProperty = Reflect.deleteProperty;

    Object.defineProperty = function patchedDefineProperty(target, propertyKey, descriptor) {
      if (propertyKey === 'referrer' && overrideTargets().includes(target)) {
        logOverrideChange(target, descriptor, 'intercepted-define');
        descriptor = {
          configurable: false,
          enumerable: false,
          get: getCurrentOrigin,
        };
      }
      return originalDefineProperty.call(Object, target, propertyKey, descriptor);
    };

    Reflect.deleteProperty = function patchedDeleteProperty(target, propertyKey) {
      if (propertyKey === 'referrer' && overrideTargets().includes(target)) {
        const descriptor = getDescriptor(target);
        logOverrideChange(target, descriptor, 'intercepted-delete');
        return false;
      }
      return originalDeleteProperty.call(Reflect, target, propertyKey);
    };
  };

  const monitorOverride = () => {
    if (!hasOurOverride()) {
      applyOverride();
    }
  };

  const installMonitors = () => {
    guardRedefinition();

    const intervalId = setInterval(monitorOverride, 500);
    let rafActive = true;
    const rafLoop = () => {
      if (!rafActive) {
        return;
      }
      monitorOverride();
      requestAnimationFrame(rafLoop);
    };
    requestAnimationFrame(rafLoop);

    const shutDown = () => {
      rafActive = false;
      clearInterval(intervalId);
    };

    window.addEventListener('pagehide', shutDown, { once: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        shutDown();
      }
    }, { once: true });

    document.addEventListener('readystatechange', monitorOverride, true);
    document.addEventListener('visibilitychange', monitorOverride, true);
    window.addEventListener('pageshow', monitorOverride, true);

    const reapply = () => {
      setTimeout(monitorOverride, 0);
      setTimeout(monitorOverride, 10);
      setTimeout(monitorOverride, 25);
    };

    const originalOpen = document.open;
    if (typeof originalOpen === 'function') {
      document.open = function patchedOpen(...args) {
        const result = originalOpen.apply(this, args);
        reapply();
        return result;
      };
    }

    const originalWrite = document.write;
    if (typeof originalWrite === 'function') {
      document.write = function patchedWrite(...args) {
        const result = originalWrite.apply(this, args);
        reapply();
        return result;
      };
    }

    const originalWriteln = document.writeln;
    if (typeof originalWriteln === 'function') {
      document.writeln = function patchedWriteln(...args) {
        const result = originalWriteln.apply(this, args);
        reapply();
        return result;
      };
    }
  };

  ensureOverride();
  installMonitors();

  console.warn(`${logPrefix} initialised on`, location.href);
})();
