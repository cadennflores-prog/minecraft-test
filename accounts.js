"use strict";

// Log in / create account screen, shown before the game starts.
// Accounts are saved only in this browser, so names are checked against the other
// accounts on this device. Passwords are never saved: only a scrambled version
// (PBKDF2) that can check a password but can't be turned back into it.
(function() {
	if(!window.ourMods.accounts) return;

	const LIST_KEY = "ourMods.accounts";
	const NOW_KEY = "ourMods.loggedIn";
	const GUEST_KEY = "ourMods.guestName";
	const ROUNDS = 310000;

	function load() {
		try {
			const list = JSON.parse(localStorage.getItem(LIST_KEY));
			if(list && typeof list === "object" && !Array.isArray(list)) return new Map(Object.entries(list));
		}catch(e) { /* no accounts yet */ }
		return new Map();
	}
	function save(accounts) {
		localStorage.setItem(LIST_KEY, JSON.stringify(Object.fromEntries(accounts)));
	}
	// "Steve" and "steve" count as the same name
	const idOf = function(name) { return "u:" + name.toLowerCase(); };

	const toText = function(bytes) { return btoa(String.fromCharCode.apply(null, bytes)); };
	const toBytes = function(text) { return Uint8Array.from(atob(text), function(c) { return c.charCodeAt(0); }); };
	async function scramble(password, salt, rounds) {
		const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
		const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt, iterations: rounds }, key, 256);
		return toText(new Uint8Array(bits));
	}

	function nameProblem(name) {
		if(name.length < 3 || name.length > 16) return "Usernames need 3 to 16 characters.";
		if(!/^\w+$/.test(name)) return "Use only letters, numbers and _ in your username.";
		return "";
	}
	async function create(name, password, again) {
		const problem = nameProblem(name);
		if(problem) throw new Error(problem);
		if(load().has(idOf(name))) throw new Error("That username is already taken. Try another one.");
		if(password.length < 6) throw new Error("Your password needs at least 6 characters.");
		if(password.toLowerCase() === name.toLowerCase()) throw new Error("Your password can't be the same as your username.");
		if(password !== again) throw new Error("The two passwords don't match. Type them again.");
		const salt = crypto.getRandomValues(new Uint8Array(16));
		const check = await scramble(password, salt, ROUNDS);
		const accounts = load(); // look again, in case another tab just took the name
		if(accounts.has(idOf(name))) throw new Error("That username is already taken. Try another one.");
		accounts.set(idOf(name), { name: name, salt: toText(salt), rounds: ROUNDS, check: check });
		save(accounts);
		return name;
	}
	async function logIn(name, password) {
		const account = load().get(idOf(name));
		// Do the same work either way, so the answer doesn't show which part was wrong
		const check = await scramble(password, account ? toBytes(account.salt) : new Uint8Array(16), account ? account.rounds : ROUNDS);
		if(!account || check !== account.check) {
			await new Promise(function(r) { setTimeout(r, 700); });
			throw new Error("Wrong username or password.");
		}
		return account.name;
	}

	function current() {
		for(const store of ["sessionStorage", "localStorage"]) {
			try {
				const account = load().get(window[store].getItem(NOW_KEY));
				if(account) return account.name;
			}catch(e) { /* storage is off */ }
		}
		return null;
	}
	function remember(name, stay) {
		sessionStorage.removeItem(NOW_KEY);
		localStorage.removeItem(NOW_KEY);
		if(name) (stay ? localStorage : sessionStorage).setItem(NOW_KEY, idOf(name));
	}

	// ---- The screen ----
	function ask() {
		return new Promise(function(resolve) {
			const screen = document.createElement("div");
			screen.id = "accountScreen";
			screen.innerHTML =
				'<form id="accountForm" novalidate>' +
				'<h1 id="accountTitle"></h1>' +
				'<label for="accountName">Username</label>' +
				'<input id="accountName" name="username" type="text" maxlength="16" autocomplete="username" autocapitalize="off" spellcheck="false" />' +
				'<label for="accountPassword">Password</label>' +
				'<input id="accountPassword" name="password" type="password" maxlength="100" />' +
				'<div id="againRow"><label for="accountAgain">Confirm password</label>' +
				'<input id="accountAgain" name="confirm" type="password" maxlength="100" autocomplete="new-password" /></div>' +
				'<label id="stayRow"><input id="accountStay" type="checkbox" /> Stay logged in on this device</label>' +
				'<p id="accountError" role="alert"></p>' +
				'<button id="accountGo" type="submit"></button>' +
				'<button id="accountSwitch" type="button" class="plain"></button>' +
				'<button id="accountGuest" type="button" class="plain">Play as a guest</button>' +
				'<p id="accountNote">This account is only for this game, in this browser. Don\'t use your Minecraft, Microsoft or email password.</p>' +
				'</form>';
			const $ = function(id) { return screen.querySelector("#" + id); };
			let creating = load().size === 0;
			let busy = false;

			function show() {
				$("accountTitle").textContent = creating ? "Create account" : "Log in";
				$("accountGo").textContent = creating ? "Create account" : "Log in";
				$("accountSwitch").textContent = creating ? "I already have an account" : "Create a new account";
				$("againRow").hidden = !creating;
				$("accountPassword").autocomplete = creating ? "new-password" : "current-password";
				$("accountPassword").value = $("accountAgain").value = "";
				$("accountError").textContent = "";
			}
			function finish(name) {
				screen.remove();
				resolve(name);
			}
			$("accountSwitch").addEventListener("click", function() {
				if(busy) return;
				creating = !creating;
				show();
				$("accountName").focus();
			});
			$("accountGuest").addEventListener("click", function() {
				if(!busy) finish(null);
			});
			$("accountForm").addEventListener("submit", async function(e) {
				e.preventDefault();
				if(busy) return;
				const name = $("accountName").value.trim();
				const password = $("accountPassword").value;
				$("accountError").textContent = "";
				if(!name || !password) {
					$("accountError").textContent = "Type your username and password.";
					return;
				}
				if(!window.crypto || !crypto.subtle) {
					$("accountError").textContent = "Accounts need an https:// address. You can still play as a guest.";
					return;
				}
				busy = true;
				$("accountGo").disabled = true;
				try {
					const who = creating ? await create(name, password, $("accountAgain").value) : await logIn(name, password);
					remember(who, $("accountStay").checked);
					finish(who);
				}catch(err) {
					$("accountError").textContent = err.message;
					$("accountGo").disabled = false;
				}
				busy = false;
			});
			show();
			document.body.appendChild(screen);
			$("accountName").focus();
		});
	}

	// ---- Log out button on the main menu ----
	const bar = document.createElement("div");
	bar.id = "accountBar";
	bar.hidden = true;
	bar.innerHTML = '<span></span> <button type="button"></button>';
	bar.lastChild.addEventListener("click", function() {
		remember(null);
		location.reload();
	});
	window.ourScreenHooks.push(function(screen) {
		const show = !!screen && screen.endsWith(".TitleScreen");
		if(show && !bar.isConnected) document.body.appendChild(bar);
		bar.hidden = !show;
	});

	const ready = window.fpsBoostReady;
	window.fpsBoostReady = (async function() {
		await ready; // storage.js has picked where this game saves by now
		if(document.readyState === "loading") await new Promise(function(r) { document.addEventListener("DOMContentLoaded", r); });
		const name = current() || await ask();
		bar.firstChild.textContent = name || "Guest";
		bar.lastChild.textContent = name ? "Log out" : "Log in";
		// Play under the account's name. Guests get back the name they had before.
		const nameKey = (window.eaglercraftXOpts.localStorageNamespace || "_eaglercraftX") + ".username";
		const saved = localStorage.getItem(nameKey);
		let isAccount = false;
		try { isAccount = !!saved && load().has(idOf(atob(saved))); }catch(e) { /* not a plain name */ }
		if(saved && !isAccount) localStorage.setItem(GUEST_KEY, saved);
		if(name) localStorage.setItem(nameKey, btoa(name));
		else if(isAccount) {
			const guest = localStorage.getItem(GUEST_KEY);
			if(guest) localStorage.setItem(nameKey, guest); else localStorage.removeItem(nameKey);
		}
	})();
})();
