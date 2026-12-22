"use strict";

// Turns on the "Wisp" button in Multiplayer > Add Server. The game already knows
// how to talk to a Wisp server; it only needs an address. Wisp carries the game's
// traffic to Java servers, like the relay does, but through a different service.
// It doesn't sign you in, so servers that check Microsoft accounts still say no.
(function() {
	const KEY = "ourMods.wispServer";

	function clean(text) {
		try {
			const url = new URL(String(text).trim());
			if(url.protocol !== "wss:" && url.protocol !== "ws:") return null;
			if(!url.pathname.endsWith("/")) url.pathname += "/"; // Wisp addresses end with a slash
			return url.href;
		}catch(e) {
			return null;
		}
	}

	let saved = null;
	try { saved = localStorage.getItem(KEY); }catch(e) { /* storage is off */ }
	const address = clean(saved) || clean(window.ourMods.wispServer);
	if(!address || window.wispcraft) return; // turned off, or the full Wispcraft add-on is here

	window.wispcraft = {
		wispUrl: address,
		authstore: { user: null, yggToken: "", msToken: "" }, // no account
		showSettingsUI: function() {
			const next = prompt("Wisp server address (leave empty for the normal one):", this.wispUrl);
			if(next === null) return;
			const url = clean(next);
			if(next.trim() && !url) {
				alert("That isn't a Wisp address. It should start with wss://");
				return;
			}
			try {
				if(url) localStorage.setItem(KEY, url); else localStorage.removeItem(KEY);
			}catch(e) { /* only lasts until the page closes */ }
			this.wispUrl = url || clean(window.ourMods.wispServer);
		}
	};
})();
