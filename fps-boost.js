"use strict";

// Makes the game lighter to draw. Works the same in singleplayer and multiplayer.
// Turn it on/off or adjust it in OUR SETTINGS.
(function() {
	const mods = window.ourMods;
	const cfg = { enabled: mods.fpsBoost, resolutionScale: mods.resolutionScale, settings: mods.settings };
	const MARK_KEY = "fpsBoost26.applied";
	const BACKUP_KEY = "fpsBoost26.backup";
	let SETTINGS_KEY = "_eaglercraftX.g"; // storage.js may move this

	// 1. Draw fewer pixels. The game sizes its picture from devicePixelRatio.
	//    Phones and tablets already have their own limit.
	const profile = window.__eaglerDeviceProfile;
	if(cfg.enabled && !(profile && profile.mobile)) {
		const scale = Math.min(1, Math.max(0.25, Number(cfg.resolutionScale) || 1));
		const proto = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
		const real = proto && proto.get ? function() { return proto.get.call(window); } : function() { return 1; };
		Object.defineProperty(window, "devicePixelRatio", {
			configurable: true,
			get: function() { return Math.min(real() || 1, 1) * scale; }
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
