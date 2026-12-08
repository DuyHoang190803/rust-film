  function createHlsPrefetch() {
    const maxParallel = 10;
    const maxBytes = 48 * 1024 * 1024;
    const pools = new WeakMap();
    let activePool;

    function poolFor(config) {
      if (!pools.has(config)) {
        pools.set(config, { segments: new Map(), ahead: new Map(), cooldown: 0, parallel: maxParallel });
      }
      return pools.get(config);
    }

    function registerPlaylist(config, data, baseUrl) {
      if (/^#EXT-X-(?:BYTERANGE|GAP|DEFINE|PART|SKIP):?/m.test(data)) return;
      const urls = [];
      let segment = false;
      try {
        for (const line of data.split(/\r?\n/)) {
          const value = line.trim();
          if (value.startsWith("#EXTINF:")) segment = true;
          if (!segment || !value || value.startsWith("#")) continue;
          const url = new URL(value, baseUrl);
          if (url.protocol !== "https:" || url.username || url.password) return;
          urls.push(url.href);
          segment = false;
        }
      } catch (_) { return; }
      if (new Set(urls).size !== urls.length) return;

      const { segments } = poolFor(config);
      urls.forEach((url, index) => segments.set(url, { urls, index }));
    }

    function discard(pool, url, entry) {
      pool.ahead.delete(url);
      entry.cancel();
    }

    function stopPrefetch() {
      if (!activePool) return;
      for (const [url, entry] of activePool.ahead) discard(activePool, url, entry);
    }

    window.addEventListener("pagehide", stopPrefetch, { once: true });
    document.addEventListener("pause", stopPrefetch, true);

    function prefetch(pool, config, policy, url, estimate) {
      const loader = new config.loader(config);
      let resolve;
      const entry = {
        bytes: estimate,
        promise: new Promise(done => { resolve = done; }),
        cancel() {
          loader.destroy();
          resolve(null);
        },
      };
      pool.ahead.set(url, entry);

      function fail() {
        if (pool.ahead.get(url) === entry) pool.ahead.delete(url);
        pool.cooldown = performance.now() + 10000;
        entry.cancel();
      }

      try {
        loader.load({ url, responseType: "arraybuffer", headers: {}, rangeStart: 0, rangeEnd: 0 }, { ...policy }, {
          onSuccess(response, stats, _, networkDetails) {
            entry.bytes = response.data.byteLength;
            const reserved = [...pool.ahead.values()].reduce((sum, item) => sum + item.bytes, 0);
            if (pool.ahead.get(url) === entry && reserved > maxBytes) {
              discard(pool, url, entry);
              return;
            }
            resolve({ response, stats, networkDetails });
            loader.destroy();
          },
          onError: fail,
          onTimeout: fail,
          onAbort: fail,
        });
      } catch (_) { fail(); }
    }

    function fragmentLoader(config) {
      const delegate = new config.loader(config);
      const pool = poolFor(config);
      const stats = this.stats = delegate.stats;
      let adopted = null;

      this.load = function(context, policy, callbacks) {
        this.context = context;
        const entry = !config.progressive && !context.rangeEnd && !context.part &&
          context.frag?.type === "main" && typeof context.frag.sn === "number" &&
          !Object.keys(context.headers || {}).length ? pool.segments.get(context.url) : null;
        if (activePool !== pool) {
          stopPrefetch();
          activePool = pool;
        }
        if (!entry) return delegate.load(context, policy, callbacks);

        const loadPolicy = {
          ...policy.loadPolicy,
          maxTimeToFirstByteMs: Math.max(policy.loadPolicy?.maxTimeToFirstByteMs || 0, 20000),
          maxLoadTimeMs: Math.max(policy.loadPolicy?.maxLoadTimeMs || 0, 60000),
        };
        const vodPolicy = { ...policy, timeout: loadPolicy.maxLoadTimeMs, loadPolicy };
        const next = entry.urls.slice(entry.index + 1, entry.index + 1 + maxParallel);
        const ready = pool.ahead.get(context.url);
        pool.ahead.delete(context.url);
        for (const [url, item] of pool.ahead) {
          if (!next.includes(url)) discard(pool, url, item);
        }

        function onSuccess(response, received, originalContext, networkDetails, fromPrefetch = false) {
          const estimate = Math.max(256 * 1024, response.data.byteLength);
          callbacks.onSuccess(response, received, originalContext, networkDetails);
          const video = document.querySelector("video");
          if (!video || video.paused || document.hidden || performance.now() < pool.cooldown) return;

          const transferMs = received.loading?.end - received.loading?.start;
          if (!fromPrefetch && transferMs > 0) {
            pool.parallel = Math.max(1, Math.min(maxParallel, Math.floor(30000 / transferMs)));
          }
          let reserved = [...pool.ahead.values()].reduce((sum, item) => sum + item.bytes, 0);
          for (const url of next) {
            if (pool.ahead.has(url)) continue;
            if (pool.ahead.size >= pool.parallel || reserved + estimate > maxBytes) break;
            prefetch(pool, config, vodPolicy, url, estimate);
            reserved += estimate;
          }
        }

        const loadNormally = () => delegate.load(context, vodPolicy, { ...callbacks, onSuccess });
        if (!ready) return loadNormally();

        adopted = { entry: ready, context, callbacks };
        ready.promise.then(result => {
          if (adopted?.entry !== ready) return;
          adopted = null;
          if (!result) return loadNormally();
          Object.assign(stats, result.stats);
          callbacks.onProgress?.(stats, context, result.response.data, result.networkDetails);
          onSuccess(result.response, stats, context, result.networkDetails, true);
        });
      };

      this.abort = function() {
        if (!adopted) return delegate.abort();
        const { entry, context, callbacks } = adopted;
        adopted = null;
        entry.cancel();
        stats.aborted = true;
        callbacks.onAbort?.(stats, context, null);
      };

      this.destroy = function() {
        adopted?.entry.cancel();
        adopted = null;
        delegate.destroy();
      };
    }

    return { registerPlaylist, fragmentLoader };
  }
