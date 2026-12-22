"use strict";

// Only in the .bat version: shows on the main menu which graphics system is really being used.
(function() {
	const box = document.createElement("div");
	box.id = "graphicsCheck";
	box.style.cssText = "position: fixed; z-index: 199; top: 108px; left: 10px; max-width: 250px; padding: 6px 10px; background: rgba(0, 0, 0, 0.65); color: white; font: bold 13px/1.35 'Courier New', monospace;";
	let name = "";
	try {
		const gl = document.createElement("canvas").getContext("webgl2");
		const info = gl.getExtension("WEBGL_debug_renderer_info");
		name = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
		gl.getExtension("WEBGL_lose_context").loseContext(); // only needed it for a moment
	}catch(e) { /* the message below covers it */ }

	const card = document.createElement("div");
	card.style.cssText = "color: #BBBBBB; font-size: 11px;";
	// Looks like: ANGLE (NVIDIA, Vulkan 1.4.312 (NVIDIA GeForce RTX 3060 (0x00002504)), NVIDIA-572.16)
	card.textContent = name.replace(/^ANGLE \(|\)$/g, "").replace(/ ?\(0x[0-9a-f]+\)/gi, "").slice(0, 90);
	let text = "Vulkan is OFF", color = "#FFFFFF";
	if(!name || /SwiftShader|llvmpipe|Basic Render|WARP/i.test(name)) {
		text = "Your graphics card isn't being used! Close this and open normal.bat.";
		color = "#FF9C8A";
	}else if(/Vulkan/i.test(name)) {
		text = "Vulkan is ON";
		color = "#7CFF9C";
	}else if(/Direct3D ?11|D3D11/i.test(name)) text = "Vulkan is OFF (using Direct3D 11)";
	const line = document.createElement("div");
	line.style.color = color;
	line.textContent = text;
	box.append(line, card);
	window.ourGraphics = { text: text, name: name };

	window.ourScreenHooks.push(function(screen) {
		if(screen && screen.endsWith(".TitleScreen")) document.body.append(box);
		else box.remove();
	});
})();
