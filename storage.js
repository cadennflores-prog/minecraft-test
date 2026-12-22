"use strict";

// The 1.8 game and this one save in the same place in the browser, so each could
// change or delete the other's worlds and settings. This gives this game its own
// storage. The first time, everything is copied over and the originals are left alone.
(function() {
	const opts = window.eaglercraftXOpts;
	const OLD_PREFIX = "_eaglercraftX.";
	const NEW_NAME = "_eaglercraft26";
	const DB = "_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_1_8_8_";
	const NEW_WORLDS = "worlds26";
	const DONE_KEY = "ourMods.worldsCopied";

	async function unzip(saved) {
		const bytes = Uint8Array.from(atob(saved), function(c) { return c.charCodeAt(0); });
		return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
	}

	async function copySettings() {
		const keys = Object.keys(localStorage);
		if(!keys.some(function(k) { return k.startsWith(NEW_NAME + "."); })) {
			for(const k of keys) {
				if(!k.startsWith(OLD_PREFIX)) continue;
				const value = localStorage.getItem(k);
				if(k === OLD_PREFIX + "g") {
					// Video settings: only take them if this version wrote them
					let text = "";
					try { text = await unzip(value); }catch(e) { /* not ours */ }
					if(!/^version:/m.test(text)) continue;
				}
				localStorage.setItem(NEW_NAME + k.slice(OLD_PREFIX.length - 1), value);
			}
		}
		opts.localStorageNamespace = NEW_NAME;
	}

	function done(request) {
		return new Promise(function(resolve, reject) {
			request.onsuccess = function() { resolve(request.result); };
			request.onerror = function() { reject(request.error); };
			request.onblocked = function() { reject(new Error("the game is open in another tab")); };
		});
	}

	async function copyWorlds() {
		if(localStorage.getItem(DONE_KEY)) return;
		const names = (await indexedDB.databases()).map(function(d) { return d.name; });
		if(names.includes(DB + "worlds")) {
			await done(indexedDB.deleteDatabase(DB + NEW_WORLDS)); // clear a copy that was cut short
			const from = await done(indexedDB.open(DB + "worlds"));
			const stores = Array.from(from.objectStoreNames);
			const open = indexedDB.open(DB + NEW_WORLDS, from.version);
			open.onupgradeneeded = function() {
				for(const name of stores) {
					const old = from.transaction(name).objectStore(name);
					const made = open.result.createObjectStore(name, { keyPath: old.keyPath, autoIncrement: old.autoIncrement });
					for(const n of old.indexNames) {
						const x = old.index(n);
						made.createIndex(n, x.keyPath, { unique: x.unique, multiEntry: x.multiEntry });
					}
				}
			};
			const to = await done(open);
			for(const name of stores) {
				const keys = await done(from.transaction(name).objectStore(name).getAllKeys());
				for(let i = 0; i < keys.length; i += 50) { // small batches, so big worlds fit in memory
					const part = keys.slice(i, i + 50);
					const source = from.transaction(name).objectStore(name);
					const values = await Promise.all(part.map(function(k) { return done(source.get(k)); }));
					const tx = to.transaction(name, "readwrite");
					const target = tx.objectStore(name);
					values.forEach(function(v, n) {
						if(target.keyPath === null) target.put(v, part[n]); else target.put(v);
					});
					await new Promise(function(resolve, reject) {
						tx.oncomplete = resolve;
						tx.onerror = tx.onabort = function() { reject(tx.error); };
					});
				}
			}
			from.close();
			to.close();
		}
		localStorage.setItem(DONE_KEY, "1");
	}

	// Sharing a world needs a relay. If the saved list has none that can do it (they
	// can be deleted in the Relays menu), put the game's normal one back.
	function fixRelays() {
		const key = (opts.localStorageNamespace || "_eaglercraftX") + ".relay.list.v3";
		const saved = localStorage.getItem(key);
		if(!saved) return; // the game makes the normal list by itself
		const normal = function(name, use) {
			return { detected: use, private: false, address: "wss://relay.eaglercraft.net", capability: "auto", name: name };
		};
		let list = null;
		try { list = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(saved), function(c) { return c.charCodeAt(0); }))); }catch(e) { /* broken */ }
		if(!Array.isArray(list)) return; // not a list we understand, so leave it
		const canShare = list.some(function(r) {
			const use = r && (r.capability === "auto" ? r.detected : r.capability);
			return use === "singleplayer" || use === "both";
		});
		if(canShare) return;
		if(!list.length) list.push(normal("Java Edition", "multiplayer"));
		list.unshift(normal("Eaglercraft Public", "singleplayer"));
		let text = "";
		for(const b of new TextEncoder().encode(JSON.stringify(list))) text += String.fromCharCode(b);
		localStorage.setItem(key, btoa(text));
	}

	window.ourStorageReady = (async function() {
		if(!window.ourMods.separateWorlds) return;
		await copySettings();
		await copyWorlds();
		opts.worldsDB = NEW_WORLDS;
	})().catch(function(e) {
		// Keep using the shared storage, so no world goes missing. Tries again next time.
		console.warn("Our mods: could not separate the worlds", e);
		alert("Your worlds could not be copied, so this game is still sharing them with the 1.8 game.\n\nDon't open 1.8 worlds here. (" + (e && e.message || e) + ")");
	}).then(fixRelays).catch(function(e) {
		console.warn("Our mods: could not check the relays", e);
	});
})();
