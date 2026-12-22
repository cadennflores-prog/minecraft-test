			// Harness logging.
		window.__log = [];
		// Keep enough history for lifecycle/performance gates and crash reports,
		// but do not retain every log line for the lifetime of a long browser
		// session. Perf-debug entity/worldgen traces otherwise grow without bound.
		(function (log) {
			var push = Array.prototype.push;
			log.push = function () {
				var length = push.apply(log, arguments);
				if (length > 8192) {
					log.splice(0, length - 4096);
				}
				return log.length;
			};
		})(window.__log);
		window.__err = null;
		(function () {
			var _l = console.log, _e = console.error, _w = console.warn;
			function push(tag, a) { try { window.__log.push(tag + Array.prototype.join.call(a, " ")); } catch (x) {} }
			console.log = function () { push("L:", arguments); _l.apply(console, arguments); };
			console.error = function () { push("E:", arguments); _e.apply(console, arguments); };
			console.warn = function () { push("W:", arguments); _w.apply(console, arguments); };
			window.addEventListener("error", function (ev) {
				window.__err = "ERROR: " + (ev && ev.message) + " @ " + (ev && ev.filename) + ":" + (ev && ev.lineno);
				window.__log.push("WINERR:" + window.__err);
				// Preserve named Wasm frames for uncaught traps.
				try {
					var st = ev && ev.error && ev.error.stack;
					if (st) {
						(window.__winErrStacks = window.__winErrStacks || []).push("" + st);
						window.__log.push("WINERRSTACK:" + st);
					}
				} catch (x) {}
			});
			window.addEventListener("unhandledrejection", function (ev) {
				var r = ev && ev.reason;
				window.__log.push("REJECT:" + (r && (r.stack || r.message || r)) );
			});
		})();

		// TeaVM may construct WeakReference(null), which native WeakRef rejects.
		(function () {
			var RealWeakRef = window.WeakRef;
			window.WeakRef = class {
				constructor(t) { try { this._r = new RealWeakRef(t); } catch (e) { this._r = { deref: function () { return t; } }; } }
				deref() { return this._r.deref(); }
			};
		})();

		// Audio unlock.
		(function () {
			var Real = window.AudioContext || window.webkitAudioContext;
			if (!Real) return;
			var live = [];
			if (window.__eaglerAudioContext && window.__eaglerAudioContext.state !== "closed") {
				live.push(window.__eaglerAudioContext);
			}
			function Wrapped() {
				if (!arguments.length && window.__eaglerAudioContext && window.__eaglerAudioContext.state !== "closed") {
					return window.__eaglerAudioContext;
				}
				var c = arguments.length ? new Real(arguments[0]) : new Real();
				live.push(c);
				return c;
			}
			Wrapped.prototype = Real.prototype;
			window.AudioContext = Wrapped;
			if (window.webkitAudioContext) window.webkitAudioContext = Wrapped;
			function resumeAll() { for (var i = 0; i < live.length; ++i) { try { if (live[i].state === "suspended") { var p = live[i].resume(); if (p && p.catch) p.catch(function () {}); } } catch (e) {} } }
			window.addEventListener("pointerdown", resumeAll, true);
			window.addEventListener("mousedown", resumeAll, true);
			window.addEventListener("keydown", resumeAll, true);
			window.addEventListener("touchstart", resumeAll, true);
		})();

		// Wasm-GC workers have separate Java heaps. Normal mode deliberately does not
		// guess an eager pool size here: the Java pool starts one isolate, observes
		// frame/queue/heap headroom, and proves each additional worker with a measured
		// trial. ?meshworkers=N remains an exact diagnostic A/B override only.
		function chooseMeshWorkerCount() {
			var match = /[?&]meshworkers=([1-4])(?:&|$)/.exec(window.location.search);
			if (match) return Number(match[1]);
			return -1;
		}
		// The hosted release may point this at a signed bundle on a separate
		// large-file origin. An empty value keeps the preview download disabled.
		window.eaglercraftXIwaBundleURL = "";
		window.eaglercraftXOpts = {
			container: "game_frame",
			assetsURI: [
				{ url: "assets.epk?v=5c66d02fc999a4a1", path: "" },
				// The menu sounds, and a list of the other sounds, which sounds.epk brings after the
				// title screen (background: true) so that its 26 MB does not hold up startup.
				{ url: "sounds-boot.epk?v=5c66d02fc999a4a1", path: "" },
				{ url: "sounds.epk?v=5c66d02fc999a4a1", path: "", background: true }
			],
			localesURI: "lang/",
			worldsDB: "worlds",
			resourcePacksDB: "resourcePacks",
			crashOnUncaughtExceptions: true,
			enableEPKVersionCheck: false,
			allowBootMenu: false,
			inputSelfTest: false,
			webgl2SelfTest: false,
			// Use data URLs instead of the blob-origin probe.
			disableBlobURLs: true,
			// ?singlethread disables all workers; ?nomesh disables mesh workers, and so does a
			// device profile that allows none.
			singleThreadMode: true,
				serverWorker: window.location.search.indexOf("singlethread") < 0,
				meshWorkers: window.location.search.indexOf("singlethread") < 0
					&& window.location.search.indexOf("nomesh") < 0
					&& !(window.__eaglerDeviceProfile && window.__eaglerDeviceProfile.meshWorkers === 0),
				meshWorkerVerify: false,
				perfDebug: window.__eaglerPerfEnabled,
				chunkUnloadHardCap: window.__eaglerChunkUnloadHardCap,
			// -1 means adaptive. Java also honors an embedder-supplied positive override.
			meshWorkerCount: chooseMeshWorkerCount()
		};

		// Java updates the early boot UI and harness log.
		window.__eaglerBoot = function (pct, text) {
			try { window.__log.push("BOOTSTAGE:" + pct + ":" + text); } catch (e) {}
			try { window.__eaglerCrashJournal.stage("boot-" + pct + "-" + (text || "")); } catch (e) {}
			try {
				var st = document.getElementById("boot_status");
				if (st && text) { st.textContent = text; }
				var load = document.getElementById("loading_screen");
				if (load && typeof pct === "number" && pct >= 80) {
					load.classList.add("minecraft-stage");
				}
			} catch (e) {}
		};
		(function () {
			var total = Number("15683508") || 0;
			var loadedByUrl = Object.create(null);
			window.__eaglerAssetDownloadProgress = function (url, loaded) {
				loadedByUrl[String(url).replace(/[?#].*$/, "")] = Math.max(0, Number(loaded) || 0);
				var sum = 0;
				for (var key in loadedByUrl) sum += loadedByUrl[key];
				if (total > 0) sum = Math.min(sum, total);
				var mb = 1024 * 1024;
				var pct = total > 0 ? 30 + Math.floor(30 * sum / total) : 30;
				window.__eaglerBoot(pct, "Downloading assets… " + (sum / mb).toFixed(1)
					+ " MB / " + (total / mb).toFixed(1) + " MB");
			};
		})();
	
