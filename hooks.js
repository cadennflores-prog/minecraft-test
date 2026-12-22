"use strict";

// The game calls this whenever a different screen opens (null = playing)
window.ourScreenHooks = [];
window.eaglercraftXOpts.hooks = {
	screenChanged: function(screen, menuWidth, menuHeight) {
		for(const f of window.ourScreenHooks) {
			try { f(screen, menuWidth, menuHeight); }catch(e) { console.error("Our mods:", e); }
		}
	}
};
