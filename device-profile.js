			// Device profile: what this device can afford, picked once before anything large
			// loads. Phones end a tab that runs short of memory without an error the page can
			// catch, and low-memory computers such as 4 GB Chromebooks run short too, so these
			// profiles load the lite client (no shader packs), start fewer Wasm-GC isolates,
			// compile a worker module only when its worker starts and render at a lower pixel
			// ratio. Java reads the result through DeviceProfile.current() and the shell below
			// reads it directly.
			// ?device=desktop|desktop-low|mobile|mobile-low forces a profile,
			// ?client=full|lite forces the client module, and ?gpu=weak|full turns the
			// weak GPU pixel budget on or off.
			(function () {
				var PROFILES = {
					// Adaptive mesh workers, mesh module compiled at the title screen,
					// the device's own pixel ratio, the full client.
					"desktop": { mobile: false, lite: false, meshWorkers: -1, prewarmServerWasm: false, maxPixelRatio: 0 },
					// A computer with 4 GB or less: one mesh worker, the server module compiles
					// when Singleplayer opens, a pixel ratio of 1, the lite client.
					"desktop-low": { mobile: false, lite: true, meshWorkers: 1, prewarmServerWasm: false, maxPixelRatio: 1 },
					// One mesh worker; the server module compiles when Singleplayer opens.
					"mobile": { mobile: true, lite: true, meshWorkers: 1, prewarmServerWasm: false, maxPixelRatio: 1.5 },
					// Meshing on the main thread, and the lowest pixel ratio that keeps GUI scale 2.
					"mobile-low": { mobile: true, lite: true, meshWorkers: 0, prewarmServerWasm: false, maxPixelRatio: 1 }
				};
				// The profile to use after the OS ended a session that ran with this one.
				var STEP_DOWN = { "mobile": "mobile-low", "desktop": "desktop-low" };
				// Whether this deployment ships classes-lite.wasm (set by deploy_wasm_web.sh).
				var LITE_CLIENT_AVAILABLE = false;
				var JSPI_CLIENT_AVAILABLE = false;
				var JSPI_MESH_AVAILABLE = false;
				var JSPI_SERVER_AVAILABLE = false;
				var LEARNED_KEY = "eaglercraft26.deviceProfile.v1";
				var LOST_SESSION_MAX_AGE_MS = 86400000;

				function media(query) {
					try { return !!(window.matchMedia && window.matchMedia(query).matches); } catch (e) { return false; }
				}
				function readLearned() {
					try { var value = localStorage.getItem(LEARNED_KEY); return value ? JSON.parse(value) : null; }
					catch (e) { return null; }
				}
				function writeLearned(value) {
					try {
						if (value) localStorage.setItem(LEARNED_KEY, JSON.stringify(value));
						else localStorage.removeItem(LEARNED_KEY);
					} catch (e) {}
				}
				// No error event fires when the OS kills a tab, so a session that stopped while
				// visible, still booting or playing, without leaving the page, is the sign. A
				// computer can also end a session by quitting the browser mid-game, so there only
				// a session that died while booting counts.
				function endedByOS(previous, mobile) {
					var age = Date.now() - (Number(previous.heartbeat) || 0);
					if (!(age >= 0 && age < LOST_SESSION_MAX_AGE_MS)) return false;
					if (previous.state === "fatal") return previous.fatalKind === "memory-pressure";
					if (previous.hidden !== false) return false;
					return previous.state === "booting" || (mobile && previous.state === "running");
				}

				var nav = window.navigator || {};
				var ua = String(nav.userAgent || "");
				var touchPoints = Number(nav.maxTouchPoints) || 0;
				var memoryGb = Number(nav.deviceMemory) || 0;
				// iPadOS asks for desktop sites and reports a Mac user agent.
				var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
				var screenShort = 0;
				try { screenShort = Math.min(screen.width, screen.height) || 0; } catch (e) {}
				var touchOnly = touchPoints > 0 && media("(pointer: coarse)") && !media("(any-pointer: fine)");
				var reasons = [];
				if (ios) reasons.push("ios");
				else if (/Android/.test(ua)) reasons.push("android");
				else if (/Mobi/.test(ua)) reasons.push("mobile browser");
				else if (touchOnly && screenShort > 0 && screenShort <= 1024) reasons.push("touch screen");
				var mobile = reasons.length > 0;
				// Chrome rounds deviceMemory to the nearest power of two, so 4 covers 3 to 6 GB
				// devices. Safari and Firefox do not report it, so their computers stay desktop.
				var lowMemory = memoryGb > 0 && memoryGb <= 4;
				var id = mobile ? (lowMemory ? "mobile-low" : "mobile") : (lowMemory ? "desktop-low" : "desktop");
				if (!mobile) {
					if (/CrOS/.test(ua)) reasons.push("chromebook");
					if (!lowMemory) reasons.push("not a phone or tablet");
				}
				if (memoryGb > 0 && (mobile || lowMemory)) reasons.push(memoryGb + " GB");

				var forcedMatch = /[?&]device=([a-z-]+)/.exec(location.search || "");
				var forced = !!(forcedMatch && PROFILES.hasOwnProperty(forcedMatch[1]));
				if (forced) {
					id = forcedMatch[1];
					reasons = ["forced by ?device=" + id];
				}

				var journal = window.__eaglerCrashJournal;
				var build = journal ? journal.build : "";
				var previous = journal ? journal.previousSession : null;
				var learned = readLearned();
				// A new build may fit where the old one did not, so start over with each build.
				if (learned && learned.build !== build) {
					learned = null;
					writeLearned(null);
				}
				if (!forced && STEP_DOWN[id] && previous && previous.build === build && previous.device
						&& previous.device.id === id && !previous.device.forced && endedByOS(previous, PROFILES[id].mobile)) {
					learned = { build: build, from: id, to: STEP_DOWN[id], at: Date.now(), stage: String(previous.stage || "") };
					writeLearned(learned);
				}
				if (!forced && learned && learned.from === id && PROFILES.hasOwnProperty(learned.to)) {
					reasons.push("stepped down from " + id + " after a session ended at " + (learned.stage || "an unknown stage"));
					id = learned.to;
				}

				var chosen = PROFILES[id];
				var meshWorkers = chosen.meshWorkers;
				// Safari's engine keeps far more memory per compiled module than Chrome's, so on
				// iOS the mesh module (and its worker's heap) costs more than meshing in place.
				if (ios && chosen.mobile && meshWorkers > 0 && !forced) {
					meshWorkers = 0;
					reasons.push("no mesh workers on WebKit");
				}
				// Chrome and Firefox hand a preloaded file to the fetch that asks for it. WebKit
				// (Safari and every iOS browser) downloads classes.wasm a second time and keeps
				// both copies, about 200 MB on a phone, so it preloads nothing. A worker module is
				// preloaded only where the title screen compiles it.
				var webkit = ios || (/AppleWebKit\//.test(ua) && !/(Chrome|Chromium|Edg|OPR|Firefox)\//.test(ua));
				// The lite client leaves out shader packs, about 4 MB of Wasm code, which Safari's
				// engine turns into roughly 25 MB of memory.
				var clientMatch = /[?&]client=(full|lite)(?:&|$)/.exec(location.search || "");
				var lite = clientMatch ? clientMatch[1] === "lite" : chosen.lite;
				if (lite && !LITE_CLIENT_AVAILABLE) {
					lite = false;
					if (chosen.lite) reasons.push("no lite client in this build");
				}
				var wasmApi = window.WebAssembly || {};
				var jspiSupported = typeof wasmApi.Suspending === "function" && typeof wasmApi.promising === "function";
				var jspiMatch = /[?&]jspi=(on|off)(?:&|$)/.exec(location.search || "");
				var jspi = jspiSupported && !(jspiMatch && jspiMatch[1] === "off");
				var jspiClient = jspi && JSPI_CLIENT_AVAILABLE && !(clientMatch && clientMatch[1] === "lite");
				if (jspiClient) {
					if (lite) reasons.push("full client on JSPI");
					lite = false;
				}
				var clientWasm = jspiClient ? "classes-jspi.wasm" : (lite ? "classes-lite.wasm" : "classes.wasm");
				var meshWasm = jspi && JSPI_MESH_AVAILABLE ? "mesh-worker-jspi.wasm" : "mesh-worker.wasm";
				var serverWasm = jspi && JSPI_SERVER_AVAILABLE ? "server-worker-jspi.wasm" : "server-worker.wasm";
				// Computers with a weak GPU draw at most about 1366x768 pixels. Chromebooks and
				// low-memory computers count as weak here; on other computers Java decides from
				// the WebGL renderer name once the context exists ("auto"). Phones and tablets
				// keep their own pixel ratio caps.
				var gpuMatch = /[?&]gpu=(weak|full)(?:&|$)/.exec(location.search || "");
				var gpu = gpuMatch ? gpuMatch[1] : (chosen.mobile ? "full" : ((/CrOS/.test(ua) || lowMemory) ? "weak" : "auto"));
				if (gpuMatch) reasons.push("gpu forced " + gpu + " by ?gpu=");
				var preload = [];
				if (!webkit) {
					preload.push(clientWasm, "assets.epk", "sounds-boot.epk");
					if (meshWorkers !== 0) preload.push(meshWasm);
					if (chosen.prewarmServerWasm) preload.push(serverWasm);
				}
				var preloads = document.getElementById("eagler-preloads");
				if (preloads && preloads.content && document.head) {
					var links = preloads.content.querySelectorAll("link[rel=preload]");
					for (var i = 0; i < links.length; i++) {
						var file = String(links[i].getAttribute("href") || "").split("?")[0];
						if (preload.indexOf(file) >= 0) document.head.appendChild(links[i].cloneNode(true));
					}
				}
				window.__eaglerDeviceProfile = Object.freeze({
					id: id,
					mobile: chosen.mobile,
					ios: ios,
					webkit: webkit,
					forced: forced,
					clientWasm: clientWasm,
					meshWasm: meshWasm,
					serverWasm: serverWasm,
					jspi: jspi,
					meshWorkers: meshWorkers,
					prewarmServerWasm: chosen.prewarmServerWasm,
					maxPixelRatio: chosen.maxPixelRatio,
					gpu: gpu,
					preload: Object.freeze(preload),
					reasons: Object.freeze(reasons)
				});
				if (journal) {
					try { journal.device({ id: id, forced: forced, clientWasm: clientWasm, gpu: gpu, reasons: reasons.slice() }); } catch (e) {}
				}
			})();
		
