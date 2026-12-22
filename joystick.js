"use strict";

// Roblox-style joystick for phones and tablets. It sits on top of the game's
// W A S D buttons. The game's own RUN, SNK and JMP buttons still work.
(function() {
	const isTouch = navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches;
	if(!isTouch) return;
	document.documentElement.classList.add("touch");

	// The game makes only its picture fullscreen, which would hide our buttons
	const full = Element.prototype.requestFullscreen;
	if(full) {
		Element.prototype.requestFullscreen = async function() {
			await full.call(document.documentElement, { navigationUI: "hide" });
			try { await screen.orientation.lock("landscape"); }catch(e) { /* not allowed on this phone */ }
		};
	}

	// Keep the screen from turning off while playing
	let wakeLock = null;
	async function keepAwake() {
		if(!navigator.wakeLock || document.visibilityState !== "visible" || (wakeLock && !wakeLock.released)) return;
		try { wakeLock = await navigator.wakeLock.request("screen"); }catch(e) { /* battery saver */ }
	}
	window.addEventListener("touchend", keepAwake, { capture: true });

	if(!window.ourMods.joystick) return;

	const KEYS = {
		forward: ["KeyW", "w", 87],
		left: ["KeyA", "a", 65],
		back: ["KeyS", "s", 83],
		right: ["KeyD", "d", 68]
	};
	const down = new Set();
	function send(name, pressed) {
		const k = KEYS[name];
		const e = new KeyboardEvent(pressed ? "keydown" : "keyup", { code: k[0], key: k[1], bubbles: true, cancelable: true });
		Object.defineProperty(e, "which", { value: k[2] });
		Object.defineProperty(e, "keyCode", { value: k[2] });
		window.dispatchEvent(e);
	}
	function setKey(name, pressed) {
		if(down.has(name) === pressed) return;
		if(pressed) down.add(name); else down.delete(name);
		send(name, pressed);
	}

	// Running: Minecraft starts a run when forward is tapped twice quickly
	let running = false;
	let runTimers = [];
	function setRun(on) {
		if(on === running) return;
		running = on;
		base.classList.toggle("run", on);
		runTimers.forEach(clearTimeout);
		runTimers = [];
		if(!on) {
			if(down.has("forward")) { // let go for a moment to drop back to walking
				send("forward", false);
				runTimers.push(setTimeout(function() { if(down.has("forward")) send("forward", true); }, 80));
			}
			return;
		}
		[false, true, false, true].forEach(function(pressed, i) {
			runTimers.push(setTimeout(function() { if(down.has("forward")) send("forward", pressed); }, i * 75));
		});
	}

	const base = document.createElement("div");
	base.id = "stickBase";
	base.hidden = true;
	base.innerHTML = '<div id="stickKnob"></div>';
	const knob = base.firstChild;
	let radius = 60;
	let finger = null;

	function steer(e) {
		const r = base.getBoundingClientRect();
		const dx = e.clientX - (r.left + r.width / 2);
		const dy = e.clientY - (r.top + r.height / 2);
		const dist = Math.hypot(dx, dy);
		const reach = radius * 0.7;
		const pull = Math.min(1, reach / (dist || 1));
		knob.style.transform = "translate(" + dx * pull + "px, " + dy * pull + "px)";
		const moving = dist > radius * 0.2;
		const x = moving ? dx / dist : 0;
		const y = moving ? dy / dist : 0;
		setKey("forward", y < -0.38);
		setKey("back", y > 0.38);
		setKey("left", x < -0.38);
		setKey("right", x > 0.38);
		setRun(y < -0.7 && dist > radius * (running ? 1 : 1.15)); // past the edge, forward
	}
	function letGo() {
		finger = null;
		runTimers.forEach(clearTimeout);
		runTimers = [];
		running = false;
		for(const k in KEYS) setKey(k, false);
		knob.style.transform = "";
		base.classList.remove("held", "run");
	}
	base.addEventListener("pointerdown", function(e) {
		e.preventDefault();
		if(finger !== null) return;
		finger = e.pointerId;
		try { base.setPointerCapture(finger); }catch(err) { /* finger already lifted */ }
		base.classList.add("held");
		steer(e);
	});
	base.addEventListener("pointermove", function(e) { if(e.pointerId === finger) steer(e); });
	for(const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
		base.addEventListener(type, function(e) { if(e.pointerId === finger) letGo(); });
	}
	base.addEventListener("contextmenu", function(e) { e.preventDefault(); });
	window.addEventListener("blur", letGo);
	document.addEventListener("visibilitychange", letGo);

	let started = false;
	window.ourScreenHooks.push(function(screen, menuWidth) {
		if(screen) started = true;
		const playing = started && !screen;
		if(!playing) letGo();
		else {
			// Exactly over the W A S D buttons. One unit is one menu pixel.
			const px = window.innerWidth / menuWidth;
			radius = 49 * px;
			base.style.width = base.style.height = radius * 2 + "px";
			base.style.left = 57.5 * px - radius + "px";
			base.style.bottom = 46.5 * px - radius + "px";
			if(!base.isConnected) document.body.appendChild(base);
		}
		base.hidden = !playing;
	});
})();
