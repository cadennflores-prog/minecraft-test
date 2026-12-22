"use strict";
		(async () => {
			try {
				await window.fpsBoostReady; // our mods
				window.__eagPrepareInlineAssets();
				// Compile once so worker instances can reuse the module.
				let tv;
				// The device profile picks the full or lite client. Each branch keeps a literal
				// URL: the standalone and IWA builds rewrite these fetches by file name.
				const liteClient = !!(window.__eaglerDeviceProfile && window.__eaglerDeviceProfile.clientWasm === "classes-lite.wasm");
				const jspiClient = !!(window.__eaglerDeviceProfile && window.__eaglerDeviceProfile.clientWasm === "classes-jspi.wasm");
				let jspiMesh = !!(window.__eaglerDeviceProfile && window.__eaglerDeviceProfile.meshWasm === "mesh-worker-jspi.wasm");
				let jspiServer = !!(window.__eaglerDeviceProfile && window.__eaglerDeviceProfile.serverWasm === "server-worker-jspi.wasm");
				const fetchClientWasm = () => jspiClient ? fetch("classes-jspi.wasm?v=5c66d02fc999a4a1") : liteClient ? fetch("classes-lite.wasm?v=5c66d02fc999a4a1") : fetch("classes.wasm?v=5c66d02fc999a4a1");
				window.__log.push("L:[shell] client module " + (jspiClient ? "classes-jspi.wasm" : liteClient ? "classes-lite.wasm" : "classes.wasm"));
				try {
					if (typeof window.__eaglerWasmGCInstantiate !== "function") {
						throw new Error("worker-bootstrap.js helper missing");
					}
					const compileClient = async (fetchWasm) => {
						try {
							const compiled = await WebAssembly.compileStreaming(fetchWasm(), { builtins: ["js-string"] });
							window.__log.push("L:[shell] wasm compileStreaming path OK");
							return compiled;
						} catch (streamErr) {
							window.__log.push("L:[shell] compileStreaming failed (" + streamErr + "), falling back to byte fetch");
							const resp = await fetchWasm();
							const bytes = await resp.arrayBuffer();
							window.__log.push("L:[shell] fetched the client module, " + bytes.byteLength + " bytes");
							return WebAssembly.compile(bytes, { builtins: ["js-string"] });
						}
					};
					let module;
					try {
						module = await compileClient(fetchClientWasm);
					} catch (clientErr) {
						if (!jspiClient) throw clientErr;
						window.__log.push("W:[shell] classes-jspi.wasm unavailable (" + clientErr + "), loading classes.wasm");
						jspiMesh = false;
						jspiServer = false;
						module = await compileClient(() => fetch("classes.wasm?v=5c66d02fc999a4a1"));
					}
					window.__eaglerWasmModule = module;
					window.__eagReleaseInlineWasm();
					window.__eaglerWasmRuntimeURL = null;
					window.__eaglerWasmWorkerBootstrapURL = (window.__eaglerInlineWorkerBlobURL || new URL("worker-bootstrap.js", location.href).href);
					if (typeof window.__eaglerWasmServerWorkerBootstrapURL !== "string") {
						window.__eaglerWasmServerWorkerBootstrapURL = window.__eaglerWasmWorkerBootstrapURL;
					}
					// Worker modules compile on demand and are shared while cached: the
					// title screen for mesh, or Singleplayer start for the server.
					// With no kind, both compile and the result is { mesh, server }.
					window.__eaglerWorkerWasm = {};
					let serverWasmGeneration = 0;
					window.__eaglerReleaseServerWasm = function () {
						++serverWasmGeneration;
						window.__eaglerServerWasmModule = null;
						window.__eaglerTerrainWasmModule = null;
						// The next world compiles again, so a failed attempt is not final.
						window.__eaglerServerWasmUnavailable = false;
						delete window.__eaglerWorkerWasm.server;
					};
					window.__eaglerLoadWorkerWasm = function (kind) {
						if (kind !== "mesh" && kind !== "server") {
							return { mesh: window.__eaglerLoadWorkerWasm("mesh"), server: window.__eaglerLoadWorkerWasm("server") };
						}
						if (window.__eaglerWorkerWasm[kind]) return window.__eaglerWorkerWasm[kind];
						const compileWorkerWasm = (fetchWasm, label) => Promise.resolve().then(() => WebAssembly.compileStreaming(
							fetchWasm(), { builtins: ["js-string"] }
						)).catch(async (streamErr) => {
							window.__log.push("W:[shell] " + label + " compileStreaming failed (" + streamErr + "), falling back to byte fetch");
							const resp = await fetchWasm();
							return WebAssembly.compile(await resp.arrayBuffer(), { builtins: ["js-string"] });
						}).catch((byteErr) => {
							window.__log.push("W:[shell] dedicated " + label + " Wasm unavailable (" + byteErr + ")");
							return null;
						});
						const generation = serverWasmGeneration;
						let task;
						if (kind === "server") {
							const terrainTask = true
								? Promise.resolve().then(() => fetch("terrain.wasm?v=5c66d02fc999a4a1"))
									.then((resp) => resp.ok ? resp.arrayBuffer() : null)
									.then((bytes) => bytes ? WebAssembly.compile(bytes) : null)
									.catch((terrainErr) => {
										window.__log.push("W:[shell] terrain Wasm unavailable (" + terrainErr + ")");
										return null;
									})
								: Promise.resolve(null);
							task = Promise.all([true
								? compileWorkerWasm(() => jspiServer ? fetch("server-worker-jspi.wasm?v=5c66d02fc999a4a1") : fetch("server-worker.wasm?v=5c66d02fc999a4a1"), "server")
									.then((serverModule) => serverModule || !jspiServer ? serverModule
										: compileWorkerWasm(() => fetch("server-worker.wasm?v=5c66d02fc999a4a1"), "server"))
								: Promise.resolve(null), terrainTask]).then(([serverModule, terrainModule]) => {
									// A cancelled start must not refill the cache after worker shutdown.
									if (generation !== serverWasmGeneration) return null;
									window.__eaglerTerrainWasmModule = terrainModule;
									if (serverModule) {
										window.__eaglerServerWasmModule = serverModule;
									} else {
										window.__eaglerServerWasmUnavailable = true;
									}
									return serverModule;
								});
						} else {
							task = compileWorkerWasm(() => jspiMesh ? fetch("mesh-worker-jspi.wasm?v=5c66d02fc999a4a1") : fetch("mesh-worker.wasm?v=5c66d02fc999a4a1"), "mesh")
								.then((meshModule) => meshModule || !jspiMesh ? meshModule
									: compileWorkerWasm(() => fetch("mesh-worker.wasm?v=5c66d02fc999a4a1"), "mesh"))
								.then((meshModule) => {
								if (meshModule) window.__eaglerMeshWasmModule = meshModule;
								return meshModule;
							});
						}
						window.__eaglerWorkerWasm[kind] = task.then((workerModule) => {
							// The decoded bytes of a standalone build are not needed once compiled.
							if (typeof window.__eagReleaseInlineWasm === "function") window.__eagReleaseInlineWasm();
							if (workerModule) window.__log.push("L:[shell] dedicated " + kind + " Wasm compiled");
							return workerModule;
						});
						return window.__eaglerWorkerWasm[kind];
					};
					tv = await window.__eaglerWasmGCInstantiate(module, { installImports(i) {} });
				} catch (helperErr) {
					// Fall back to TeaVM loading without workers.
					window.__log.push("W:[shell] compile-once path unavailable (" + helperErr + "); TeaVM.wasmGC.load fallback (workers disabled)");
					window.__eaglerWasmModule = null;
					window.__eaglerMeshWasmModule = null;
					window.__eaglerServerWasmModule = null;
					window.__eaglerLoadWorkerWasm = null;
					tv = await TeaVM.wasmGC.load(liteClient ? "classes-lite.wasm?v=5c66d02fc999a4a1" : "classes.wasm?v=5c66d02fc999a4a1", { installImports(i) {} });
					window.__log.push("L:[shell] wasm compileStreaming path OK");
				}
				window.__loaded = true;
				window.__eaglerCrashJournal.stage("wasm-instantiated");
				window.__tv = tv; // Exposes Wasm memory to diagnostics.
				window.__log.push("L:[shell] wasm compiled + instantiated");
				const main = tv.exports && tv.exports.main;
				if (typeof main !== "function") { window.__log.push("E:[shell] no exports.main"); return; }

				// Remove the splash immediately when PlatformBootSignal.gameReady() fires
				// (keeping a slower fallback poll for crash detection and timeout).
				const load = document.getElementById("loading_screen");
				const t0 = Date.now();
				let eagtekGone = false;
				function onGameReady() {
					if (eagtekGone) return;
					eagtekGone = true;
					window.__eaglerOnGameReady = null;
					window.__eaglerCrashJournal.stage("game-ready");
					if (load) {
						load.classList.add("is-ready");
						setTimeout(function () { load.style.display = "none"; }, 200);
					}
					document.body.style.backgroundColor = "black";
				}
				window.__eaglerOnGameReady = onGameReady;
				(function poll() {
					if (eagtekGone) return;
					const crashed = document.querySelector("._eaglercraftX_crash_element");
					if (crashed !== null || Date.now() - t0 > 300000) {
						eagtekGone = true;
						window.__eaglerOnGameReady = null;
						if (load && load.parentNode) { load.parentNode.removeChild(load); }
						document.body.style.backgroundColor = "black";
						return;
					}
					if (window.__eaglerGameReady === true) {
						onGameReady();
						return;
					}
					setTimeout(poll, 250);
				})();

				// Compile the worker modules this device will need while the title screen is idle.
				// Every profile leaves the server module to Singleplayer start, and a
				// profile without mesh workers never compiles the mesh module.
				(function startWorkerWasmAtMenu() {
					if (typeof window.__eaglerLoadWorkerWasm !== "function") return;
					if (window.__eaglerMenuReady === true) {
						const device = window.__eaglerDeviceProfile;
						const opts = window.eaglercraftXOpts;
						if (!(opts && opts.meshWorkers === false)) window.__eaglerLoadWorkerWasm("mesh");
						if (device && device.prewarmServerWasm) window.__eaglerLoadWorkerWasm("server");
						return;
					}
					if (document.querySelector("._eaglercraftX_crash_element") === null) setTimeout(startWorkerWasmAtMenu, 250);
				})();

				// Let the early-load layer paint before synchronous startup.
				setTimeout(() => {
					try {
						window.__eaglerCrashJournal.stage("java-main");
						main([]);
						window.__log.push("L:[shell] main([]) returned");
					} catch (e) {
						window.__err = (e && (e.name + ": " + e.message)) || String(e);
						console.error("SHELL_ERR " + window.__err + (e && e.stack ? "\n" + e.stack : ""));
						window.__eaglerShowShellCrash(e);
					}
				}, 0);
			} catch (e) {
				window.__err = (e && (e.name + ": " + e.message)) || String(e);
				console.error("SHELL_ERR " + window.__err + (e && e.stack ? "\n" + e.stack : ""));
				window.__eaglerShowShellCrash(e);
			}
		})();
	
