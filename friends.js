"use strict";

// "Join a friend" box on the main menu. It types the code into the game's own
// Singleplayer > Join LAN World screen for you.
(function() {
	if(!window.ourMods.joinFriend) return;

	const box = document.createElement("form");
	box.id = "joinFriend";
	box.hidden = true;
	box.innerHTML =
		'<button id="joinToggle" type="button" aria-expanded="false">Join a friend</button>' +
		'<div id="joinFields">' +
		'<label for="joinCode">Join a friend</label>' +
		'<input id="joinCode" type="text" maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Join code" aria-label="Join code" />' +
		'<button type="submit">Join</button>' +
		'<p id="joinMessage" role="status"></p>' +
		'</div>';
	const input = box.querySelector("#joinCode");
	const message = box.querySelector("#joinMessage");
	const toggle = box.querySelector("#joinToggle");
	let screenName = null;
	let width = 1;
	let height = 1;
	let joining = 0;

	function setOpen(open) {
		box.classList.toggle("open", open);
		toggle.setAttribute("aria-expanded", String(open));
	}
	for(const type of ["keydown", "keyup", "keypress"]) {
		box.addEventListener(type, function(e) { e.stopPropagation(); });
	}
	toggle.addEventListener("click", function() {
		const open = !box.classList.contains("open");
		setOpen(open);
		if(open) input.focus();
	});

	// ---- Working the game's menus ----
	const wait = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
	async function clickMenu(y) { // the middle of the screen, y menu pixels down
		const canvas = document.querySelector("canvas._eaglercraftX_canvas_element");
		const r = canvas.getBoundingClientRect();
		const at = { bubbles: true, cancelable: true, view: window, button: 0,
			clientX: r.left + r.width / 2, clientY: r.top + y * r.height / height };
		canvas.dispatchEvent(new MouseEvent("mousemove", at));
		await wait(120);
		canvas.dispatchEvent(new MouseEvent("mousedown", at));
		await wait(120);
		canvas.dispatchEvent(new MouseEvent("mouseup", at));
	}
	async function pressKey(code, key, which, shift) {
		for(const type of ["keydown", "keyup"]) {
			const e = new KeyboardEvent(type, { code: code, key: key, shiftKey: shift, bubbles: true, cancelable: true });
			Object.defineProperty(e, "which", { value: which });
			Object.defineProperty(e, "keyCode", { value: which });
			window.dispatchEvent(e);
			await wait(35);
		}
	}
	async function waitFor(names, seconds, me) {
		for(let i = 0; i < seconds * 10; i++) {
			if(me !== joining) throw new Error("cancelled");
			if(names.includes(screenName)) return screenName;
			await wait(100);
		}
		throw new Error("timed out on " + screenName);
	}
	async function join(code) {
		const me = ++joining;
		await clickMenu(height / 4 + 58); // Singleplayer
		const next = await waitFor(["SelectWorldScreen", "EaglerCreateWorldSelectionScreen"], 60, me);
		await wait(700);
		await clickMenu(next === "SelectWorldScreen" ? height - 67 : height / 4 + 105); // Join LAN World
		await waitFor(["DirectJoinServerScreen"], 10, me);
		await wait(500);
		for(const c of code) {
			const upper = c.toUpperCase();
			const digit = c >= "0" && c <= "9";
			await pressKey(digit ? "Digit" + c : /[a-z]/i.test(c) ? "Key" + upper : "", c, upper.charCodeAt(0), c !== c.toLowerCase());
		}
		await wait(200);
		await pressKey("Enter", "Enter", 13, false);
	}

	box.addEventListener("submit", function(e) {
		e.preventDefault();
		const code = input.value.trim();
		if(!/^[\w-]+$/.test(code)) {
			message.textContent = code ? "That doesn't look like a join code." : "Type a join code first.";
			input.focus();
			return;
		}
		input.blur();
		message.textContent = "Joining...";
		join(code).catch(function(err) {
			if(err.message === "cancelled") return;
			console.warn("Join a friend:", err);
			message.textContent = "That didn't work. Try Singleplayer > Join LAN World.";
		});
	});

	function place() {
		const px = window.innerWidth / width;
		const free = (width / 2 - 100) * px;
		const small = free < 175;
		const w = small ? 150 : Math.min(260, free - 30);
		box.classList.toggle("small", small);
		box.style.width = w + "px";
		box.style.right = (small ? 6 : (free - w) / 2) + "px";
		box.style.top = small ? 34 * px + "px" : "50%";
		box.style.transform = small ? "none" : "translateY(-50%)";
	}
	let showTimer = 0;
	window.ourScreenHooks.push(function(screen, menuWidth, menuHeight) {
		screenName = screen ? screen.split(".").pop() : null;
		width = menuWidth;
		height = menuHeight;
		clearTimeout(showTimer);
		if(screenName !== "TitleScreen") {
			box.hidden = true;
			input.blur();
			setOpen(false);
			message.textContent = "";
			return;
		}
		joining++; // back on the main menu, so stop any join in progress
		place();
		showTimer = setTimeout(function() {
			if(!box.isConnected) document.body.appendChild(box);
			box.hidden = false;
		}, 400);
	});
})();

// "Invite code" button on the game menu. The game only shows the code once, in chat,
// so this remembers it for as long as your world is shared.
(function() {
	if(!window.ourMods.joinFriend) return;

	let code = "";
	let room = null; // the connection that keeps the world shared

	function bytesOf(data) {
		if(data instanceof ArrayBuffer) return new Uint8Array(data);
		if(ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		return null;
	}
	// The relay's answer is: 0, two numbers we don't need, how long the code is, the code
	function readCode(data) {
		const b = bytesOf(data);
		if(!b || b.length < 5 || b[0] !== 0 || b[3] === 0 || b.length !== 4 + b[3]) return "";
		const text = String.fromCharCode.apply(null, b.subarray(4));
		return /^[\w-]+$/.test(text) ? text : "";
	}
	const send = WebSocket.prototype.send;
	WebSocket.prototype.send = function(data) {
		const socket = this;
		const b = bytesOf(data);
		if(b && b.length > 4 && b[0] === 0 && b[1] === 1 && b.length === 4 + b[3] && !socket.ourInvite) { // "I want to share a world"
			socket.ourInvite = true;
			socket.addEventListener("message", function read(e) {
				const found = readCode(e.data);
				if(!found) return;
				socket.removeEventListener("message", read);
				room = socket;
				code = found;
				update();
			});
			socket.addEventListener("close", function() {
				if(room !== socket) return; // a newer code is already here
				room = null;
				code = "";
				update();
			});
		}
		return send.apply(socket, arguments);
	};

	const button = document.createElement("button");
	button.id = "inviteButton";
	button.type = "button";
	button.hidden = true;
	const box = document.createElement("div");
	box.id = "inviteBox";
	box.hidden = true;
	box.setAttribute("role", "dialog");
	box.setAttribute("aria-label", "Invite code");
	box.innerHTML =
		'<div id="inviteShared">' +
		'<p>Your invite code</p>' +
		'<p id="inviteCode"></p>' +
		'<p>Your friend types it in the "Join a friend" box on the main menu. Keep your world open while they play.</p>' +
		'<button id="inviteCopy" type="button">Copy code</button>' +
		'</div>' +
		'<div id="inviteHow">' +
		'<p>No code yet. To get one:</p>' +
		'<ol><li>Press <b>Open to LAN</b></li><li>Turn <b>Relay LAN</b> to <b>ON</b></li><li>Press <b>Apply Changes</b></li></ol>' +
		'<p>Then come back to this menu to see your code.</p>' +
		'</div>' +
		'<button id="inviteClose" type="button">Close</button>';
	const codeText = box.querySelector("#inviteCode");
	const copy = box.querySelector("#inviteCopy");

	function update() {
		button.textContent = code ? "Invite code: " + code : "Invite code";
		codeText.textContent = code;
		copy.textContent = "Copy code";
		box.querySelector("#inviteShared").hidden = !code;
		box.querySelector("#inviteHow").hidden = !!code;
	}
	update();

	button.addEventListener("click", function() {
		button.blur(); // so the keyboard goes back to the game
		update();
		box.hidden = !box.hidden;
	});
	box.querySelector("#inviteClose").addEventListener("click", function() {
		this.blur();
		box.hidden = true;
	});
	copy.addEventListener("click", async function() {
		copy.blur();
		try {
			await navigator.clipboard.writeText(code);
			copy.textContent = "Copied!";
		}catch(e) { // not allowed here, so select it for copying by hand
			getSelection().selectAllChildren(codeText);
			copy.textContent = "Couldn't copy. Write it down!";
		}
	});

	let visiting = false; // on a server or in a friend's world, there is no code of yours
	window.ourScreenHooks.push(function(screen, menuWidth) {
		const name = screen ? screen.split(".").pop() : "";
		if(name === "TitleScreen") visiting = false;
		if(/Connect(ing)?Screen$/.test(name) && !/Disconnect/.test(name)) visiting = true;
		const show = name === "PauseScreen" && !visiting;
		if(show) {
			const above = document.getElementById("fullscreenButton");
			button.style.bottom = 34 * window.innerWidth / menuWidth + (above ? 50 : 0) + "px";
			if(!button.isConnected) document.body.append(button, box);
		}
		button.hidden = !show;
		box.hidden = true;
	});
})();
