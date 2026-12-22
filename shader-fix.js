"use strict";

// Repairs for Java shader packs (Options > Video Settings > Quality > Shader Packs).
// The game can load them, but gets a few things wrong. None of this does anything
// while shaders are off.
(function() {
	if(window.ourMods.shaderFix === false || typeof WebGL2RenderingContext !== "function") return;
	const gl2 = WebGL2RenderingContext.prototype;

	// 1. White fog: the game never draws the shadow map, so a pack thinks sunlight is everywhere,
	// even inside the ground, and its light shafts cover the whole screen. Leave the shafts out.
	const SHAFTS = /\bvec([34])\s+(GetVolumetricLight|GetVolumetricLighting|GetLightShafts|getVolumetricRays|getVolumetricLight)\s*\([^(){};]*\)\s*\{/g;
	const shaderSource = gl2.shaderSource;
	gl2.shaderSource = function(shader, text) {
		if(typeof text === "string" && text.includes("gbufferProjection")) {
			packShaders.add(shader);
			text = text.replace(SHAFTS, function(start, size) { return start + " return vec" + size + "(0.0);"; });
		}
		return shaderSource.call(this, shader, text);
	};

	// 2. Blurry blocks and missing worlds: a "sampler" tells the graphics card how to read a picture
	// (sharp or smooth, normal or shadow). Packs often get the wrong one from the game. Just before a
	// pack draws, swap in a corrected copy, and put the game's own back afterwards.
	const BLOCKS = /^(tex|texture|gtexture|gcolor)$/;
	const programs = new WeakMap(); // program -> { places: [what each picture needs], units }
	const units = []; // the sampler the game attached to each slot
	const swapped = new Set(); // slots that hold one of our copies now
	const copies = new WeakMap(); // the game's sampler -> our copies of it
	let program = null, info = null, checked = false;

	const bindSampler = gl2.bindSampler;
	gl2.bindSampler = function(unit, sampler) {
		units[unit] = sampler;
		swapped.delete(unit);
		checked = false;
		return bindSampler.call(this, unit, sampler);
	};
	function copyOf(gl, sampler, kind) {
		let mine = copies.get(sampler);
		if(!mine) copies.set(sampler, mine = {});
		if(mine[kind]) return mine[kind];
		const c = mine[kind] = gl.createSampler();
		for(const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R, gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER, gl.TEXTURE_COMPARE_MODE, gl.TEXTURE_COMPARE_FUNC]) {
			gl.samplerParameteri(c, name, gl.getSamplerParameter(sampler, name));
		}
		for(const name of [gl.TEXTURE_MIN_LOD, gl.TEXTURE_MAX_LOD]) gl.samplerParameterf(c, name, gl.getSamplerParameter(sampler, name));
		gl.samplerParameteri(c, gl.TEXTURE_COMPARE_MODE, kind === "shadow" ? gl.COMPARE_REF_TO_TEXTURE : gl.NONE);
		if(kind === "shadow") gl.samplerParameteri(c, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
		if(kind === "sharp") {
			const small = gl.getSamplerParameter(sampler, gl.TEXTURE_MIN_FILTER);
			gl.samplerParameteri(c, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.samplerParameteri(c, gl.TEXTURE_MIN_FILTER, small === gl.LINEAR ? gl.NEAREST : small === gl.LINEAR_MIPMAP_LINEAR ? gl.NEAREST_MIPMAP_LINEAR : small);
		}
		return c;
	}
	const isShadow = new WeakMap(); // sampler -> is it the shadow kind
	const samplerParameteri = gl2.samplerParameteri;
	gl2.samplerParameteri = function(sampler, name, value) {
		if(name === this.TEXTURE_COMPARE_MODE && sampler) isShadow.set(sampler, value === this.COMPARE_REF_TO_TEXTURE);
		return samplerParameteri.call(this, sampler, name, value);
	};
	function findPictures(gl) {
		const list = [];
		for(let i = 0, n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i < n; ++i) {
			const u = gl.getActiveUniform(program, i);
			if(u.type !== gl.SAMPLER_2D && u.type !== gl.SAMPLER_2D_SHADOW) continue;
			const place = gl.getUniformLocation(program, u.name);
			list.push({ place: place, shadow: u.type === gl.SAMPLER_2D_SHADOW, blocks: BLOCKS.test(u.name), unit: gl.getUniform(program, place) });
		}
		return list;
	}
	function check(gl) {
		checked = true;
		if(!info.pictures) info.pictures = findPictures(gl);
		for(const p of info.pictures) {
			const sampler = units[p.unit];
			if(!sampler) continue;
			const shadow = isShadow.get(sampler) === true;
			const kind = p.shadow ? (shadow ? "" : "shadow") : p.blocks ? "sharp" : shadow ? "plain" : "";
			if(!kind) continue;
			bindSampler.call(gl, p.unit, copyOf(gl, sampler, kind));
			swapped.add(p.unit);
		}
	}
	function putBack(gl) {
		for(const unit of swapped) bindSampler.call(gl, unit, units[unit] || null);
		swapped.clear();
	}
	for(const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
		const draw = gl2[name];
		gl2[name] = function(a, b, c, d, e) {
			if(info && !checked) check(this);
			return draw.call(this, a, b, c, d, e);
		};
	}
	const uniform1i = gl2.uniform1i;
	gl2.uniform1i = function(place, value) {
		uniform1i.call(this, place, value);
		if(info && info.pictures) { info.pictures = null; checked = false; } // a slot may have changed
	};
	const packShaders = new WeakSet();
	const attachShader = gl2.attachShader;
	gl2.attachShader = function(p, shader) {
		if(packShaders.has(shader)) programs.set(p, { pictures: null });
		return attachShader.call(this, p, shader);
	};

	// 3. Still water and leaves: the clock that packs use for waves never starts.
	const clocks = new WeakMap(); // program -> where its clock is
	const getUniformLocation = gl2.getUniformLocation;
	gl2.getUniformLocation = function(program, name) {
		const place = getUniformLocation.call(this, program, name);
		if(name === "frameTimeCounter" && place) clocks.set(program, place);
		return place;
	};
	const useProgram = gl2.useProgram;
	gl2.useProgram = function(p) {
		if(swapped.size) putBack(this);
		program = p;
		info = p && programs.get(p) || null;
		checked = false;
		useProgram.call(this, p);
		const place = program && clocks.get(program);
		if(place) this.uniform1f(place, performance.now() / 1000 % 3600);
	};
})();
