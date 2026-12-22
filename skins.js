"use strict";

// "Import skin" button on the main menu. You pick a PNG (the same kind Java uses), check how it
// looks, and this adds it on the game's own Edit Profile screen for you.
(function() {
	if(window.ourMods.importSkin === false) return;

	const wait = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
	const make = function(tag, id, text) {
		const e = document.createElement(tag);
		if(id) e.id = id;
		if(text) e.textContent = text;
		if(tag === "button") e.type = "button";
		return e;
	};
	let screenName = "", width = 1, height = 1;

	// ---- The button and the box ----
	const button = make("button", "skinButton", "Import skin");
	const picker = make("input");
	picker.type = "file";
	picker.accept = "image/png,.png";
	const cover = make("div", "skinCover");
	cover.innerHTML =
		'<div id="skinBox" role="dialog" aria-labelledby="skinTitle">' +
		'<h2 id="skinTitle"></h2>' +
		'<canvas id="skinPicture" width="38" height="34"></canvas>' +
		'<fieldset id="skinArms"><legend>Arms</legend>' +
		'<label><input type="radio" name="skinArms" value="classic" /> Classic (like Steve)</label>' +
		'<label><input type="radio" name="skinArms" value="slim" /> Slim (like Alex)</label></fieldset>' +
		'<p id="skinMessage" role="status"></p>' +
		'<button id="skinUse" type="button">Use this skin</button>' +
		'<button id="skinOther" type="button">Pick another PNG</button>' +
		'<button id="skinClose" type="button">Cancel</button>' +
		'</div>';
	const $ = function(id) { return cover.querySelector("#" + id); };
	let chosen = null; // { file, picture, old }
	let busy = false;

	function show(title, parts, message) { // parts: which bits of the box to show
		$("skinTitle").textContent = title;
		$("skinMessage").textContent = message || "";
		$("skinMessage").hidden = !message;
		for(const id of ["skinPicture", "skinArms", "skinUse", "skinOther", "skinClose"]) $(id).hidden = !parts.includes(id);
		$("skinClose").textContent = parts.includes("skinUse") ? "Cancel" : "Close";
		if(!cover.isConnected) document.body.append(cover);
	}
	function hide() {
		if(busy) return;
		if(document.activeElement && cover.contains(document.activeElement)) document.activeElement.blur();
		cover.remove();
	}
	const slim = function() { return cover.querySelector("[value=slim]").checked; };

	function draw() { // the front and the back of the skin
		const c = $("skinPicture"), pen = c.getContext("2d"), p = chosen.picture, old = chosen.old;
		const arm = slim() ? 3 : 4;
		pen.clearRect(0, 0, c.width, c.height);
		pen.imageSmoothingEnabled = false;
		const put = function(sx, sy, w, h, x, y, flip) {
			pen.save();
			if(flip) { pen.translate(x + w, y); pen.scale(-1, 1); pen.drawImage(p, sx, sy, w, h, 0, 0, w, h); }
			else pen.drawImage(p, sx, sy, w, h, x, y, w, h);
			pen.restore();
		};
		for(const layer of [0, 1]) {
			const down = layer * 16;
			for(const [left, back] of [[1, false], [21, true]]) {
				const x = left + 4, side = back ? 8 : 0;
				put((layer ? 40 : 8) + side * 2, 8, 8, 8, x, 1); // head
				if(old && layer) continue; // old skins only have a hat
				const right = back ? x + 8 : x - arm, other = back ? x - arm : x + 8;
				put(20 + (back ? 12 : 0), 20 + down, 8, 12, x, 9);
				put(44 + (back ? 4 + arm : 0), 20 + down, arm, 12, right, 9);
				put(4 + (back ? 8 : 0), 20 + down, 4, 12, back ? x + 4 : x, 21);
				if(old) {
					put(44 + (back ? 4 + arm : 0), 20, arm, 12, other, 9, true);
					put(4 + (back ? 8 : 0), 20, 4, 12, back ? x : x + 4, 21, true);
				}else {
					put((layer ? 52 : 36) + (back ? 4 + arm : 0), 52, arm, 12, other, 9);
					put((layer ? 4 : 20) + (back ? 8 : 0), 52, 4, 12, back ? x : x + 4, 21);
				}
			}
		}
	}

	// ---- Reading the PNG ----
	async function read(file) {
		const start = new Uint8Array(await file.slice(0, 8).arrayBuffer());
		if([137, 80, 78, 71, 13, 10, 26, 10].some(function(b, i) { return start[i] !== b; })) throw new Error("That isn't a PNG picture. Skins have to be PNG files.");
		let picture;
		try { picture = await createImageBitmap(file); }catch(e) { throw new Error("That PNG couldn't be opened. It might be damaged."); }
		const w = picture.width, h = picture.height;
		if(w % 64 || w > 1024 || (h !== w && h !== w / 2)) {
			throw new Error("That picture is " + w + " x " + h + ". A Minecraft skin is 64 x 64 (or 64 x 32 for old ones).");
		}
		const c = make("canvas");
		c.width = 64;
		c.height = h * 64 / w;
		const pen = c.getContext("2d", { willReadFrequently: true });
		pen.imageSmoothingEnabled = false;
		pen.drawImage(picture, 0, 0, c.width, c.height);
		const old = c.height === 32;
		// Slim skins leave the last strip of the arm empty
		const strip = pen.getImageData(54, 20, 2, 12).data;
		let thin = !old;
		for(let i = 3; i < strip.length; i += 4) if(strip[i] > 12) thin = false;
		if(w !== 64) { // detailed skins: the game only takes the normal size
			const blob = await new Promise(function(r) { c.toBlob(r, "image/png"); });
			file = new File([blob], "skin.png", { type: "image/png" });
		}
		return { file: file, picture: c, old: old, thin: thin, shrunk: w !== 64 };
	}
	picker.addEventListener("change", async function() {
		const file = picker.files[0];
		picker.value = "";
		if(!file) return;
		try {
			chosen = await read(file);
			cover.querySelector(chosen.thin ? "[value=slim]" : "[value=classic]").checked = true;
			draw();
			show("Your new skin", ["skinPicture", "skinArms", "skinUse", "skinOther", "skinClose"],
				chosen.shrunk ? "This skin is extra detailed, so it was made smaller to fit the game." : "");
		}catch(e) {
			show("That won't work", ["skinOther", "skinClose"], e.message);
		}
	});

	// ---- Working the game's Edit Profile screen ----
	async function clickAt(x, y) {
		const canvas = document.querySelector("canvas._eaglercraftX_canvas_element");
		const r = canvas.getBoundingClientRect();
		const at = { bubbles: true, cancelable: true, view: window, button: 0,
			clientX: r.left + x * r.width / width, clientY: r.top + y * r.height / height };
		for(const type of ["mousemove", "mousedown", "mouseup"]) {
			canvas.dispatchEvent(new MouseEvent(type, at));
			await wait(120);
		}
	}
	async function until(test, seconds) {
		for(let i = 0; i < seconds * 20; ++i) {
			const found = test();
			if(found) return found;
			await wait(50);
		}
		throw new Error("timed out on " + screenName);
	}
	const saved = function() { return localStorage.getItem((window.eaglercraftXOpts.localStorageNamespace || "_eaglercraftX") + ".p"); };
	const onProfile = function() { return /^EaglerProfileScreen/.test(screenName); };

	async function putOn(file, thin) {
		const before = saved();
		await clickAt(width / 2 - 24, height / 4 + 106); // the face button
		await until(onProfile, 8);
		await wait(500);

		// The game asks for a file: on computers with a hidden file box, on phones with one on the page
		let asked = null;
		const click = HTMLInputElement.prototype.click;
		HTMLInputElement.prototype.click = function() {
			if(this.type === "file") asked = this;
			else click.call(this);
		};
		try {
			await clickAt(width / 2 + 14, height / 6 + 120); // Add Skin
			const box = await until(function() { return asked || document.querySelector("input[type=file]"); }, 6);
			const files = new DataTransfer();
			files.items.add(file);
			box.files = files.files;
			box.dispatchEvent(new Event("input", { bubbles: true }));
			box.dispatchEvent(new Event("change", { bubbles: true }));
			if(!asked) {
				await wait(150);
				let around = box.parentElement, done = null;
				while(around && !done) {
					done = [...around.querySelectorAll("button, input[type=button], input[type=submit]")].find(function(b) { return /^done$/i.test((b.textContent || b.value).trim()); });
					around = around.parentElement;
				}
				if(!done) throw new Error("no Done button");
				done.click();
			}
		}finally {
			HTMLInputElement.prototype.click = click;
		}
		await wait(1000);
		await clickAt(width / 2 + (thin ? 55 : -55), height / 6 + 155); // Steve or Alex
		await wait(700);
		await clickAt(width / 2, Math.min(height / 6 + 178, height - 35)); // Done
		await until(function() { return screenName === "TitleScreen"; }, 8);
		if(saved() === before) throw new Error("the skin was not saved");
	}

	$("skinUse").addEventListener("click", async function() {
		if(busy || !chosen) return;
		busy = true;
		this.blur();
		cover.classList.add("busy"); // hides the game's menus while they open and close
		show("Putting on your skin...", ["skinPicture"]);
		let ok = false;
		try {
			await putOn(chosen.file, slim());
			ok = true;
		}catch(e) {
			console.warn("Import skin:", e);
		}
		busy = false;
		cover.classList.remove("busy");
		if(ok) show("You're wearing it!", ["skinPicture", "skinClose"], "It's saved in this browser.");
		else show("That didn't work", ["skinClose"], "Try it by hand: press the face button on the main menu, then Add Skin.");
	});
	$("skinOther").addEventListener("click", function() { picker.click(); });
	$("skinClose").addEventListener("click", hide);
	$("skinArms").addEventListener("change", draw);
	button.addEventListener("click", function() { button.blur(); picker.click(); });
	for(const type of ["keydown", "keyup", "keypress"]) {
		cover.addEventListener(type, function(e) {
			e.stopPropagation();
			if(type === "keydown" && e.key === "Escape") hide();
		});
	}

	let timer = 0;
	window.ourScreenHooks.push(function(screen, menuWidth, menuHeight) {
		screenName = screen ? screen.split(".").pop() : "";
		width = menuWidth;
		height = menuHeight;
		clearTimeout(timer);
		if(screenName !== "TitleScreen") {
			button.remove();
			if(!busy) hide();
			return;
		}
		timer = setTimeout(function() { if(!button.isConnected) document.body.append(button); }, 400);
	});
})();
