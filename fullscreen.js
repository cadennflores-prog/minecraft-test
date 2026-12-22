"use strict";

// Fullscreen on computers. Esc opens the game menu instead of leaving fullscreen,
// and a button on the main menu and pause menu turns fullscreen on and off.
// (Browsers always let you leave by HOLDING Esc. That can't be turned off.)
(function() {
	const root = document.documentElement;
	const isTouch = navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches;
	if(!window.ourMods.fullscreenButton || isTouch || !root.requestFullscreen) return; // phones have their own

	// The game makes only its picture fullscreen, which would hide our buttons
	const full = Element.prototype.requestFullscreen;
	Element.prototype.requestFullscreen = function(options) {
		return full.call(root, options);
	};

	// Ask the browser to give Esc to the game while in fullscreen (Chrome and Edge)
	async function holdEsc() {
		if(!navigator.keyboard || !navigator.keyboard.lock) return;
		try {
			if(document.fullscreenElement) await navigator.keyboard.lock(["Escape"]);
			else navigator.keyboard.unlock();
		}catch(e) {
			console.warn("Fullscreen: this browser kept the Esc key", e);
		}
	}

	async function toggle() {
		try {
			if(document.fullscreenElement) await document.exitFullscreen();
			else await root.requestFullscreen({ navigationUI: "hide" });
		}catch(e) {
			console.warn("Fullscreen:", e);
		}
		update();
	}

	const button = document.createElement("button");
	button.id = "fullscreenButton";
	button.type = "button";
	button.hidden = true;
	button.addEventListener("click", function() {
		button.blur(); // so the keyboard goes back to the game
		toggle();
	});
	function update() {
		button.textContent = document.fullscreenElement ? "Exit fullscreen" : "Fullscreen";
	}
	update();
	document.addEventListener("fullscreenchange", function() {
		update();
		holdEsc();
	});

	// F11 on its own is the browser's fullscreen, where Esc can't be kept. Use ours.
	window.addEventListener("keydown", function(e) {
		if(e.key !== "F11") return;
		e.preventDefault();
		e.stopImmediatePropagation();
		if(!e.repeat) toggle();
	}, true);

	window.ourScreenHooks.push(function(screen, menuWidth) {
		const name = screen ? screen.split(".").pop() : "";
		const show = name === "TitleScreen" || name === "PauseScreen";
		if(show) {
			button.style.bottom = 34 * window.innerWidth / menuWidth + "px"; // above the text at the bottom
			if(!button.isConnected) document.body.appendChild(button);
		}
		button.hidden = !show;
	});
})();
