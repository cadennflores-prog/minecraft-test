"use strict";

// Opens and closes the game menu with one key (H, unless changed in config.js).
// It only listens while you are playing or on the game menu, so typing the letter
// in chat, on signs, in search boxes and so on works like normal. Esc still works too.
(function() {
	const letter = String(window.ourMods.menuKey || "").trim().toUpperCase();
	if(!/^[A-Z0-9]$/.test(letter)) return; // turned off
	const code = (letter >= "0" && letter <= "9" ? "Digit" : "Key") + letter;

	let screenName = "loading";
	let typingUntil = 0;
	let held = false;
	let f3 = false; // F3 plus a letter is one of Minecraft's own shortcuts
	window.ourScreenHooks.push(function(screen) {
		if(screen) screenName = screen.split(".").pop();
		else if(screenName !== "loading") screenName = ""; // "" means playing
	});

	function pressEsc() {
		for(const type of ["keydown", "keyup"]) {
			const e = new KeyboardEvent(type, { code: "Escape", key: "Escape", bubbles: true, cancelable: true });
			Object.defineProperty(e, "which", { value: 27 });
			Object.defineProperty(e, "keyCode", { value: 27 });
			window.dispatchEvent(e);
		}
	}

	window.addEventListener("keydown", function(e) {
		if(e.code === "F3") f3 = true;
		if(f3) return;
		// Chat takes a moment to open. If you type fast, the next letters belong to it.
		if(screenName === "" && (e.code === "KeyT" || e.code === "Slash")) typingUntil = performance.now() + 500;
		if(e.code !== code || e.ctrlKey || e.altKey || e.metaKey) return;
		if(/^(INPUT|TEXTAREA)$/.test(e.target && e.target.tagName)) return;
		if(screenName !== "" && screenName !== "PauseScreen") return;
		if(performance.now() < typingUntil) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		if(e.repeat || held) return;
		held = true;
		pressEsc();
	}, true);
	window.addEventListener("keyup", function(e) {
		if(e.code === "F3") f3 = false;
		if(e.code !== code || !held) return;
		held = false;
		e.preventDefault();
		e.stopImmediatePropagation();
	}, true);
	window.addEventListener("blur", function() { held = f3 = false; });
})();
