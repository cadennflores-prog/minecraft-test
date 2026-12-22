"use strict";

// Makes the game lighter to draw. Works the same in singleplayer and multiplayer.
// Turn it on/off or adjust it in OUR SETTINGS.
(function() {
	const mods = window.ourMods;
	const cfg = { enabled: mods.fpsBoost, resolutionScale: mods.resolutionScale, settings: mods.settings };
	const MARK_KEY = "fpsBoost26.applied";
	const BACKUP_KEY = "fpsBoost26.backup";
	let SETTINGS_KEY = "_eaglercraftX.g"; // storage.js may move this

	// 1. Draw fewer pixels, then stretch the picture to fill the screen.
	//    The game sizes its picture from devicePixelRatio. A big screen would need
	//    millions of pixels every frame, so the picture never goes over maxPixels.
	//    If the game still runs slowly, it steps down a bit more by itself.
	//    Phones and tablets already have their own limit.
	const LEVEL_KEY = "fpsBoost26.level";
	const LEVELS = [1, 0.86, 0.74, 0.64]; // how sharp, compared to the normal boost
	const profile = window.__eaglerDeviceProfile;
	let level = 0;
	if(cfg.enabled && !(profile && profile.mobile)) {
		const scale = Math.min(1, Math.max(0.25, Number(mods.resolutionScale) || 1));
		const maxPixels = Number(mods.maxPixels) || Infinity;
		const proto = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
		const real = proto && proto.get ? function() { return proto.get.call(window) || 1; } : function() { return 1; };
		const ratio = function(atLevel) {
			const w = Math.max(1, window.innerWidth);
			const h = Math.max(1, window.innerHeight);
			const best = Math.min(Math.min(real(), 1) * scale, Math.sqrt(maxPixels / (w * h)));
			// Below 640x480 the menus would become tiny, so stop there
			const least = Math.min(best, Math.max(640 / w, 482 / h));
			return Math.max(best * LEVELS[atLevel], least);
		};
		Object.defineProperty(window, "devicePixelRatio", {
			configurable: true,
			get: function() { return ratio(level); }
		});
		if(mods.autoResolution) {
			try { level = Math.min(LEVELS.length - 1, Math.max(0, Number(localStorage.getItem(LEVEL_KEY)) || 0)); }catch(e) { /* start sharp */ }
			watchSpeed(ratio);
		}
	}

	// Measures the FPS while you play and lowers the level if it stays under 45.
	// If a step doesn't help, the slowdown isn't the picture, so it goes back.
	function watchSpeed(ratio) {
		const SLOW = 45;
		let playing = false;
		let frames = 0;
		let from = 0;
		let slowTimes = 0;
		let before = 0; // FPS before the last step, while checking if it helped
		let finished = false;

		function setLevel(n) {
			level = n;
			try { localStorage.setItem(LEVEL_KEY, String(n)); }catch(e) { /* only for this visit */ }
			window.dispatchEvent(new Event("resize"));
		}
		function restart(delay) {
			frames = 0;
			from = performance.now() + delay;
		}
		function frame(now) {
			if(!playing || finished) return;
			requestAnimationFrame(frame);
			if(document.hidden) { restart(2000); return; }
			if(now < from) return;
			frames++;
			const seconds = (now - from) / 1000;
			if(seconds < 4) return;
			const fps = frames / seconds;
			restart(0);
			if(before) {
				if(fps < before * 1.07) { // no real difference
					setLevel(level - 1);
					finished = true;
				}
				before = 0;
				return;
			}
			slowTimes = fps < SLOW ? slowTimes + 1 : 0;
			if(slowTimes < 2) return;
			slowTimes = 0;
			if(level + 1 >= LEVELS.length || ratio(level + 1) > ratio(level) * 0.95) {
				finished = true;
				return;
			}
			before = fps;
			setLevel(level + 1);
			restart(1500);
		}
		window.ourScreenHooks.push(function(screen) {
			const now = !screen;
			if(now === playing) return;
			playing = now;
			before = 0;
			slowTimes = 0;
			if(playing && !finished) {
				restart(15000); // the world is still loading at first
				requestAnimationFrame(frame);
			}
		});
		let size = window.innerWidth * window.innerHeight;
		window.addEventListener("resize", function() {
			const next = window.innerWidth * window.innerHeight;
			if(Math.abs(next - size) < size * 0.1) return;
			size = next; // fullscreen or a new window size: judge again
			finished = false;
			before = 0;
			slowTimes = 0;
			restart(3000);
			if(playing) requestAnimationFrame(frame);
		});
	}

	async function pipe(bytes, stream) {
		return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
	}

	async function readSettings() {
		const saved = localStorage.getItem(SETTINGS_KEY);
		if(!saved) return "";
		const bytes = Uint8Array.from(atob(saved), function(c) { return c.charCodeAt(0); });
		return new TextDecoder().decode(await pipe(bytes, new DecompressionStream("gzip")));
	}

	async function writeSettings(text) {
		if(!text.trim()) {
			localStorage.removeItem(SETTINGS_KEY);
			return;
		}
		const bytes = await pipe(new TextEncoder().encode(text), new CompressionStream("gzip"));
		let bin = "";
		for(const b of bytes) bin += String.fromCharCode(b);
		localStorage.setItem(SETTINGS_KEY, btoa(bin));
	}

	// 2. Change the video settings once per edit of OUR SETTINGS, so anything
	//    you change later in the game's own menu is kept.
	async function applySettings() {
		// The very first time, let the game make its own settings file.
		// The boost settings then go in the next time it is opened.
		if(!/^version:/m.test(await readSettings())) return;
		const mark = localStorage.getItem(MARK_KEY);
		if(!cfg.enabled) {
			if(mark === null) return;
			// Put back the original value of only the settings we changed
			const old = JSON.parse(localStorage.getItem(BACKUP_KEY) || "{}");
			await merge(old);
			localStorage.removeItem(MARK_KEY);
			localStorage.removeItem(BACKUP_KEY);
			return;
		}
		const want = cfg.settings || {};
		const id = JSON.stringify(want);
		if(mark === id) return;
		const before = await merge(want);
		const backup = JSON.parse(localStorage.getItem(BACKUP_KEY) || "{}");
		for(const k in before) if(!(k in backup)) backup[k] = before[k];
		localStorage.setItem(BACKUP_KEY, JSON.stringify(backup));
		localStorage.setItem(MARK_KEY, id);
	}

	// Sets the given options (null removes one, so the game uses its default) and returns the old values
	async function merge(values) {
		const before = {};
		for(const k in values) before[k] = null;
		const lines = (await readSettings()).split("\n").filter(function(line) {
			const i = line.indexOf(":");
			const k = line.slice(0, i);
			if(i < 1) return false;
			if(!Object.prototype.hasOwnProperty.call(values, k)) return true;
			before[k] = line.slice(i + 1);
			return false;
		});
		for(const k in values) if(values[k] !== null) lines.push(k + ":" + values[k]);
		await writeSettings(lines.join("\n") + "\n");
		return before;
	}

	// The game waits for this before starting. If it fails, the game still starts normally.
	window.fpsBoostReady = window.ourStorageReady.then(function() {
		SETTINGS_KEY = (window.eaglercraftXOpts.localStorageNamespace || "_eaglercraftX") + ".g";
		return applySettings();
	}).catch(function(e) {
		console.warn("FPS boost: could not change the settings", e);
	});
})();
