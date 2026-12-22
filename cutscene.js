"use strict";

// Outer space! Clicking Singleplayer shows your worlds as planets. Pick one, and your player
// (with your own skin) flies there and dives in while the world loads. New worlds get a flight too.
// Turn it off with worldCutscene in config.js.
(function() {
	if(!window.ourMods.worldCutscene) return;

	// ==== THE 3D SCENE ====
	// This runs in the background (a worker), so it stays smooth while the game is busy.
	// It must not use anything from outside itself.
	function spaceScene(canvas, start, tell) {
		const MENU = !!start.menu, FLIGHT = MENU ? 5 : 6.4, DIVE = 2.9; // seconds; the flight gets longer if the world isn't ready
		const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
		if(!gl) throw new Error("no WebGL2");

		// ---- small maths helpers ----
		const mix = (a, b, k) => a + (b - a) * k;
		const clamp = (v) => Math.min(1, Math.max(0, v));
		const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
		let seed = 7;
		const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
		const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
		const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
		const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
		const mul = (a, b) => {
			const o = new Float32Array(16);
			for(let c = 0; c < 4; ++c) for(let r = 0; r < 4; ++r) {
				o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
			}
			return o;
		};
		const move = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
		const size = (x, y, z) => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]);
		const turnX = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); };
		const turnY = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };
		const turnZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); };
		const all = (...m) => m.reduce(mul);
		const perspective = (fov, aspect, near, far) => {
			const f = 1 / Math.tan(fov / 2);
			return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
		};

		// ---- shaders ----
		function program(vertex, fragment) {
			const p = gl.createProgram();
			for(const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
				const s = gl.createShader(type);
				gl.shaderSource(s, "#version 300 es\nprecision highp float;\n" + text);
				gl.compileShader(s);
				if(!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
				gl.attachShader(p, s);
			}
			["pos", "normal", "uv", "color"].forEach((name, i) => gl.bindAttribLocation(p, i, name));
			gl.linkProgram(p);
			if(!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
			const u = {};
			for(let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); ++i) {
				const name = gl.getActiveUniform(p, i).name;
				u[name] = gl.getUniformLocation(p, name);
			}
			return { p: p, u: u };
		}
		const SCREEN = "out vec2 at; void main() { at = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0); }";
		const solid = program(
			"in vec3 pos; in vec3 normal; in vec2 uv; in vec3 color; uniform mat4 view, model; out vec3 n, c; out vec2 t;" +
			"void main() { n = mat3(model) * normal; c = color; t = uv; gl_Position = view * model * vec4(pos, 1.0); }",
			"in vec3 n, c; in vec2 t; uniform sampler2D skin; uniform vec3 sun, tint; uniform float useSkin, glow; out vec4 o;" +
			"void main() { vec4 b = vec4(c * tint, 1.0); if(useSkin > 0.5) { b = texture(skin, t); if(b.a < 0.5) discard; }" +
			"vec3 m = normalize(n); float d = max(dot(m, sun), 0.0);" +
			"vec3 l = vec3(0.20, 0.25, 0.44) + vec3(0.05, 0.08, 0.16) * m.y + vec3(1.08, 1.0, 0.88) * d;" +
			"o = vec4(mix(min(b.rgb * l, vec3(useSkin > 0.5 ? 0.86 : 0.88)), b.rgb, glow), 1.0); }");
		const dots = program(
			"in vec3 pos; in vec3 color; uniform mat4 view; uniform vec3 shift; uniform float near, scale; out vec3 c; out float a;" +
			"void main() { vec3 p = pos; a = 1.0; if(near > 0.5) { p.z = mod(p.z + shift.z, 70.0) - 60.0; a = smoothstep(-60.0, -42.0, p.z); }" +
			"gl_Position = view * vec4(p, near); if(near < 0.5) gl_Position.z = gl_Position.w * 0.9999;" +
			"gl_PointSize = max(1.0, near > 0.5 ? scale * 0.075 / gl_Position.w : scale * color.r * 0.0052); c = near > 0.5 ? color : mix(vec3(0.5, 0.75, 1.0), vec3(1.0), color.g); }",
			"in vec3 c; in float a; out vec4 o; void main() { o = vec4(c * a, 1.0); }");
		const sky = program(SCREEN,
			"in vec2 at; uniform vec3 right, up, ahead; uniform vec3 sun; out vec4 o;" +
			"float h(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }" +
			"float noise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);" +
			"return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y)," +
			"mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }" +
			"void main() { vec2 s = at * 2.0 - 1.0; vec3 d = normalize(ahead + right * s.x + up * s.y); vec3 a = abs(d); vec3 cube = d / max(a.x, max(a.y, a.z));" +
			"vec3 cell = (floor(cube * 13.0) + 0.5) / 13.0;" + // blocky clouds of light
			"float big = noise(cell * 1.7 + 4.0) * 0.65 + noise(cell * 4.1) * 0.35; float soft = noise(cube * 1.3 + 9.0);" +
			"vec3 c = mix(vec3(0.004, 0.012, 0.085), vec3(0.0, 0.075, 0.46), smoothstep(0.25, 0.8, soft));" +
			"c += vec3(0.0, 0.13, 0.42) * floor(smoothstep(0.42, 0.85, big) * 4.0) / 4.0; c += vec3(0.10, 0.02, 0.22) * smoothstep(0.55, 0.9, noise(cube * 1.1 + 20.0));" +
			"c += vec3(0.16, 0.26, 0.5) * pow(max(dot(d, sun), 0.0), 9.0); o = vec4(c, 1.0); }");
		const blur = program(SCREEN,
			"in vec2 at; uniform sampler2D from; uniform vec2 step_; uniform float cut; out vec4 o;" +
			"void main() { vec3 c = vec3(0.0); float w = 0.0; for(int i = -4; i <= 4; ++i) { float k = exp(-float(i * i) / 7.0); vec3 s = texture(from, at + step_ * float(i)).rgb;" +
			"c += max(s - cut, 0.0) / (1.0 - cut) * k; w += k; } o = vec4(c / w, 1.0); }");
		const finish = program(SCREEN,
			"in vec2 at; uniform sampler2D from, glow1, glow2; uniform float white, dark; out vec4 o;" +
			"void main() { vec2 e = (at - 0.5) * 0.007; vec3 c = vec3(texture(from, at - e).r, texture(from, at).g, texture(from, at + e).b);" + // slightly split colours, like a camera lens
			"vec3 g = vec3(texture(glow2, at - e * 5.0).r, texture(glow2, at).g, texture(glow2, at + e * 5.0).b);" +
			"c += texture(glow1, at).rgb * 0.55 + g * 0.95; c *= 1.0 - 0.45 * dot(at - 0.5, at - 0.5) * 1.6; o = vec4(mix(c * dark, vec3(1.0), white), 1.0); }");
		const flat = program(
			"uniform vec4 box; out vec2 at; void main() { at = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = vec4(mix(box.xy, box.zw, at), 0.0, 1.0); at.y = 1.0 - at.y; }",
			"in vec2 at; uniform sampler2D from; uniform float show; out vec4 o; void main() { o = texture(from, at) * show; }");

		// ---- shapes: 11 numbers per corner (position, direction, texture, colour) ----
		function mesh(list) {
			const v = gl.createVertexArray();
			gl.bindVertexArray(v);
			gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW);
			[[3, 0], [3, 12], [2, 24], [3, 32]].forEach(([n, at], i) => {
				gl.enableVertexAttribArray(i);
				gl.vertexAttribPointer(i, n, gl.FLOAT, false, 44, at);
			});
			return { v: v, n: list.length / 11 };
		}
		function quad(out, corners, normal, uv, color) {
			for(const i of [0, 1, 2, 0, 2, 3]) out.push(...corners[i], ...normal, ...(uv ? uv[i] : [0, 0]), ...color);
		}
		// A box from a to b. "skin" is where its picture starts on the skin, and how big it is there.
		function box(out, a, b, color, skin) {
			const [x, y, z] = a, [X, Y, Z] = b;
			const sides = [
				[[[X, Y, z], [x, Y, z], [x, y, z], [X, y, z]], [0, 0, -1]], // front (the player looks this way)
				[[[X, Y, Z], [X, Y, z], [X, y, z], [X, y, Z]], [1, 0, 0]], // the player's right
				[[[x, Y, z], [x, Y, Z], [x, y, Z], [x, y, z]], [-1, 0, 0]], // left
				[[[x, Y, Z], [X, Y, Z], [X, y, Z], [x, y, Z]], [0, 0, 1]], // back
				[[[X, Y, Z], [x, Y, Z], [x, Y, z], [X, Y, z]], [0, 1, 0]], // top
				[[[X, y, Z], [x, y, Z], [x, y, z], [X, y, z]], [0, -1, 0]] // bottom
			];
			let places = null;
			if(skin) {
				const [u, v, w, h, d] = skin;
				places = [[u + d, v + d, w, h], [u, v + d, d, h], [u + d + w, v + d, d, h], [u + 2 * d + w, v + d, w, h], [u + d, v, w, d], [u + d + w, v, w, d]];
			}
			sides.forEach(([corners, normal], i) => {
				let uv = null;
				if(places) {
					const [u, v, w, h] = places[i], e = 0.02;
					uv = [[u + e, v + e], [u + w - e, v + e], [u + w - e, v + h - e], [u + e, v + h - e]].map((q) => [q[0] / 64, q[1] / 64]);
				}
				quad(out, corners, normal, uv, color);
			});
		}
		const W3 = [1, 1, 1];
		let list = [];
		box(list, [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5], W3);
		const cube = mesh(list);

		// ---- the player ----
		const arm = start.slim ? 3 : 4;
		function part(w, h, d, x, y, u, v, u2, v2, puff) {
			const out = [];
			box(out, [x - w / 2, y - h, -d / 2], [x + w / 2, y, d / 2], W3, [u, v, w, h, d]);
			box(out, [x - w / 2 - puff, y - h - puff, -d / 2 - puff], [x + w / 2 + puff, y + puff, d / 2 + puff], W3, [u2, v2, w, h, d]);
			return mesh(out);
		}
		const parts = {
			head: part(8, 8, 8, 0, 8, 0, 0, 32, 0, 0.5),
			body: part(8, 12, 4, 0, 6, 16, 16, 16, 32, 0.25),
			rightArm: part(arm, 12, 4, arm / 2, 1, 40, 16, 40, 32, 0.25),
			leftArm: part(arm, 12, 4, -arm / 2, 1, 32, 48, 48, 48, 0.25),
			rightLeg: part(4, 12, 4, 0, 0, 0, 16, 0, 32, 0.25),
			leftLeg: part(4, 12, 4, 0, 0, 16, 48, 0, 48, 0.25)
		};
		function texture(pixels, w, h, how) {
			const t = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, t);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			for(const n of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, n, how);
			for(const n of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, n, gl.CLAMP_TO_EDGE);
			return t;
		}
		const skin = texture(start.skin, 64, 64, gl.NEAREST);

		// ---- the planet: a cube of blocks with seas, beaches, hills and snow. Every world gets its own ----
		function makePlanet(name, dead) { // dead: a grey rock nobody would want to live on
			let nameNumber = 11;
			for(const c of name) nameNumber = (nameNumber * 31 + c.codePointAt(0)) % 100003;
			seed = nameNumber + 1;
			const table = Array.from({ length: 4096 }, random);
			const at3 = (x, y, z) => table[(x & 15) + (y & 15) * 16 + (z & 15) * 256];
			function noise(x, y, z) {
				const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
				let sum = 0;
				for(let q = 0; q < 8; ++q) {
					const a = q & 1, b = (q >> 1) & 1, c = q >> 2;
					const u = x - i, v = y - j, w = z - k;
					sum += at3(i + a, j + b, k + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
				}
				return sum;
			}
			const HALF = 8, land = [], fluff = [];
			const axes = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]]];
			for(const [n, u, v] of axes) for(const side of [1, -1]) {
				const spot = (h, a, b) => [0, 1, 2].map((i) => n[i] * side * h + u[i] * a + v[i] * b);
				const tile = (out, a, b, low, high, color) => {
					const c = [[a, b], [a + 1, b], [a + 1, b + 1], [a, b + 1]];
					quad(out, c.map(([p, q]) => spot(high, p, q)), n.map((i) => i * side), null, color);
					if(high <= low) return;
					[[0, 1, v, -1], [1, 2, u, 1], [2, 3, v, 1], [3, 0, u, -1]].forEach(([i, j, dir, way]) => {
						quad(out, [spot(low, ...c[i]), spot(low, ...c[j]), spot(high, ...c[j]), spot(high, ...c[i])], dir.map((d) => d * way), null, color.map((x) => x * 0.86));
					});
				};
				for(let a = -HALF; a < HALF; ++a) for(let b = -HALF; b < HALF; ++b) {
					const p = spot(HALF, a + 0.5, b + 0.5);
					const ground = noise(p[0] * 0.23 + 20, p[1] * 0.23 + 20, p[2] * 0.23 + 20) * 0.7 + noise(p[0] * 0.55 + 40, p[1] * 0.55 + 40, p[2] * 0.55 + 40) * 0.3;
					const cold = Math.abs(p[1]) / HALF + (random() - 0.5) * 0.16;
					let high = 0, color = ground < 0.4 ? [0.03, 0.16, 0.78] : [0.10, 0.36, 0.95];
					if(ground > 0.49) { high = 0.18; color = [0.93, 0.83, 0.36]; }
					if(ground > 0.525) { high = 0.42; color = [0.16, 0.66, 0.14]; }
					if(ground > 0.6) { high = 0.8; color = [0.07, 0.46, 0.10]; }
					if(ground > 0.68) { high = 1.3; color = [0.50, 0.52, 0.56]; }
					if(cold > 0.97 && ground > 0.42) { color = [0.88, 0.95, 1.0]; high = Math.max(high, 0.3); }
					if(dead) {
						const grey = ground < 0.4 ? 0.16 : ground < 0.56 ? 0.25 : 0.33;
						color = [grey, grey * 0.96, grey * 1.02];
						high = ground < 0.4 ? 0 : 0.35;
					}
					const shade = 0.88 + random() * 0.24;
					tile(land, a, b, HALF, HALF + high, color.map((x) => x * shade));
					if(!dead && noise(p[0] * 0.3 + 70, p[1] * 0.5 + 70, p[2] * 0.3 + 70) > 0.63) tile(fluff, a, b, HALF + 2.0, HALF + 2.35, [0.96, 0.98, 1]);
				}
			}
			return { land: mesh(land), clouds: mesh(fluff) };
		}

		const planets = {}; // made when first needed
		const planetOf = (name, dead) => planets[name + !!dead] || (planets[name + !!dead] = makePlanet(name, dead));
		if(!MENU) planetOf(start.name);

		// ---- stars, dust and floating blocks ----
		function points(count, make) {
			const out = [];
			for(let i = 0; i < count; ++i) {
				const [p, c] = make();
				out.push(...p, 0, 0, 0, 0, 0, ...c);
			}
			return mesh(out);
		}
		const stars = points(1100, () => [unit([random() - 0.5, random() - 0.5, random() - 0.5]), [0.35 + Math.pow(random(), 6) * 0.9, random(), 0]]);
		const dustColors = [[0.75, 0.9, 1], [0.6, 0.8, 1], [1, 1, 1], [0.35, 1, 0.75], [1, 0.7, 0.35]];
		const dust = points(420, () => [[(random() - 0.5) * 46, (random() - 0.5) * 30, random() * 70], dustColors[Math.floor(random() * random() * 5)]]);
		const rocks = Array.from({ length: 26 }, () => ({
			x: (random() < 0.5 ? -1 : 1) * (3.5 + random() * 15), y: (random() - 0.5) * 17, z: random() * 70, s: 0.12 + random() * 0.42, a: random() * 6, b: random() * 6,
			c: [[0.35, 0.5, 0.95], [0.55, 0.62, 0.8], [0.3, 0.42, 0.75]][Math.floor(random() * 3)]
		}));
		const puffs = Array.from({ length: 60 }, () => ({ a: random() * 6.283, r: 2.6 + random() * 8, z: -random() * 50, s: 0.4 + random() * 1.1, t: random() * 3 }));

		// ---- picture buffers ----
		let W = 0, H = 0, wantW = start.width, wantH = start.height, sharp = 1, buffers = null;
		function target(w, h) {
			const t = texture(null, w, h, gl.LINEAR), f = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, f);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
			return { t: t, f: f, w: w, h: h };
		}
		function resize() {
			const w = Math.max(2, Math.round(wantW * sharp)), h = Math.max(2, Math.round(wantH * sharp));
			if(w === W && h === H) return;
			canvas.width = W = w;
			canvas.height = H = h;
			if(buffers) {
				for(const b of buffers.targets) { gl.deleteTexture(b.t); gl.deleteFramebuffer(b.f); }
				buffers.stores.forEach((r) => gl.deleteRenderbuffer(r));
				gl.deleteFramebuffer(buffers.draw);
			}
			const draw = gl.createFramebuffer(), stores = [gl.createRenderbuffer(), gl.createRenderbuffer()];
			gl.bindFramebuffer(gl.FRAMEBUFFER, draw);
			const can = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA8, gl.SAMPLES);
			const smoothing = can && can.length ? Math.min(4, can[0]) : 0;
			[[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([kind, place], i) => {
				gl.bindRenderbuffer(gl.RENDERBUFFER, stores[i]);
				gl.renderbufferStorageMultisample(gl.RENDERBUFFER, smoothing, kind, W, H);
				gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, stores[i]);
			});
			const small = (n) => target(Math.max(1, Math.ceil(W / n)), Math.max(1, Math.ceil(H / n)));
			const scene = target(W, H), a = small(4), b = small(4), c = small(16), d = small(16);
			buffers = { draw: draw, stores: stores, scene: scene, a: a, b: b, c: c, d: d, targets: [scene, a, b, c, d] };
			barShown = "";
		}

		// ---- the loading bar, written with the game's own letters ----
		const paper = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(2, 2) : document.createElement("canvas");
		const pen = paper.getContext("2d", { willReadFrequently: true });
		let letters = null, lettersShadow = null, widths = [], barTexture = null, barShown = "";
		if(start.font) createImageBitmap(start.font).then((image) => {
			const make = (color) => {
				const c = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(128, 128) : Object.assign(document.createElement("canvas"), { width: 128, height: 128 });
				const p = c.getContext("2d", { willReadFrequently: true });
				p.imageSmoothingEnabled = false;
				p.drawImage(image, 0, 0, 128, 128);
				p.globalCompositeOperation = "source-in";
				p.fillStyle = color;
				p.fillRect(0, 0, 128, 128);
				return [c, p];
			};
			const [c, p] = make("#ffffff"), d = p.getImageData(0, 0, 128, 128).data;
			for(let i = 0; i < 256; ++i) {
				let w = 0;
				for(let x = 0; x < 8; ++x) for(let y = 0; y < 8; ++y) if(d[(((i >> 4) * 8 + y) * 128 + (i & 15) * 8 + x) * 4 + 3] > 40) w = x + 1;
				widths[i] = i === 32 ? 4 : w + 1;
			}
			lettersShadow = make("#3f3f3f")[0];
			letters = c;
			barShown = "";
		}).catch(() => {});
		function write(text, x, y, k, fromRight) {
			if(letters && /^[ -~]*$/.test(text)) {
				let w = 0;
				for(const c of text) w += widths[c.charCodeAt(0)];
				if(fromRight) x -= w;
				for(const [sheet, off] of [[lettersShadow, 1], [letters, 0]]) {
					let at = x;
					for(const c of text) {
						const i = c.charCodeAt(0);
						pen.drawImage(sheet, (i & 15) * 8, (i >> 4) * 8, 8, 8, (at + off) * k, (y + off) * k, 8 * k, 8 * k);
						at += widths[i];
					}
				}
				return;
			}
			pen.font = "bold " + 8 * k + "px sans-serif"; // names with letters the sheet above doesn't have
			pen.textAlign = fromRight ? "right" : "left";
			pen.textBaseline = "top";
			pen.fillStyle = "#3f3f3f";
			pen.fillText(text, (x + 1) * k, (y + 1) * k);
			pen.fillStyle = "#ffffff";
			pen.fillText(text, x * k, y * k);
		}
		function drawBar(label, part, show) {
			if(show <= 0) return;
			const k = Math.max(1, Math.round(Math.min(wantW / 260, wantH / 200)));
			const wide = Math.min(240, Math.floor(wantW / k) - 16), tall = 22, percent = Math.floor(part * 100) + "%";
			const key = label + percent + k + wide;
			if(key !== barShown) {
				barShown = key;
				paper.width = wide * k;
				paper.height = tall * k;
				pen.imageSmoothingEnabled = false;
				write(label, 1, 1, k, false);
				write(percent, wide - 1, 1, k, true);
				pen.fillStyle = "rgba(0, 0, 0, 0.75)";
				pen.fillRect(0, 12 * k, wide * k, 8 * k);
				pen.fillStyle = "#3a4668";
				pen.fillRect(k, 13 * k, (wide - 2) * k, 6 * k);
				const full = Math.round((wide - 2) * part) * k;
				pen.fillStyle = "#12a83c";
				pen.fillRect(k, 13 * k, full, 6 * k);
				pen.fillStyle = "#4be070";
				pen.fillRect(k, 13 * k, full, 2 * k);
				if(barTexture) gl.deleteTexture(barTexture);
				barTexture = texture(new Uint8Array(pen.getImageData(0, 0, paper.width, paper.height).data.buffer), paper.width, paper.height, sharp < 1 ? gl.LINEAR : gl.NEAREST);
			}
			const w = wide * k / wantW, h = tall * k * 2 / wantH, y = -1 + 2 * 0.09;
			gl.useProgram(flat.p);
			gl.uniform4f(flat.u.box, -w, y, w, y + h);
			gl.uniform1f(flat.u.show, show);
			gl.bindTexture(gl.TEXTURE_2D, barTexture);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.disable(gl.BLEND);
		}

		let labelTexture = null, labelW = 0, labelH = 0;
		function drawLabel(text, show) {
			const k = Math.max(2, Math.round(Math.min(wantW / 190, wantH / 110)));
			if(!labelTexture) {
				paper.width = 130 * k;
				paper.height = 12 * k;
				barShown = "";
				pen.imageSmoothingEnabled = false;
				let w = 0;
				for(const c of text) w += letters ? widths[c.charCodeAt(0)] : 6;
				write(text, 65 - w / 2, 1, k, false);
				labelW = paper.width;
				labelH = paper.height;
				labelTexture = texture(new Uint8Array(pen.getImageData(0, 0, labelW, labelH).data.buffer), labelW, labelH, sharp < 1 ? gl.LINEAR : gl.NEAREST);
			}
			const w = labelW / wantW, h = labelH * 2 / wantH;
			gl.useProgram(flat.p);
			gl.uniform4f(flat.u.box, -w, 0.62, w, 0.62 + h);
			gl.uniform1f(flat.u.show, show);
			gl.bindTexture(gl.TEXTURE_2D, labelTexture);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.disable(gl.BLEND);
		}

		// ---- one picture ----
		const SUN = unit([-0.56, 0.3, -0.77]), FRONT = unit([-0.62, 0.52, 0.58]);
		let time = 0, progress = 0, ready = false, dive = -1, travel = 0, ended = false;
		// The menu: where each planet is on the screen, which one you point at, and which one you picked
		let spots = start.spots || null, hover = -2, picked = -1, focus = 0, closing = false, searching = !!start.search, search = searching ? 1 : 0, found = -1, flying = -1, away = 0, plusGrow = 0;
		const homeName = start.name;
		const mix3 = (a, b, k) => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
		function draw() {
			resize();
			const d = dive < 0 ? 0 : clamp(dive / DIVE);
			const swing = MENU ? 1 : smooth(2.1, 5.6, time);
			const rush = d * d * d;

			// The camera starts in front of the player, swings round the side and ends up behind
			const tall = H > W ? 1.35 : 1;
			const angle = mix(-0.3 + time * 0.09, 2.72 + Math.sin(time * 0.35) * 0.12, swing);
			const far = mix(mix(4.6, 5.2, swing), 4.4, d) * tall;
			let eye = [Math.sin(angle) * far, mix(0.25, 1.5, swing) + Math.sin(time * 0.6) * 0.12, -Math.cos(angle) * far];
			const planetAt = [-1.6 * (1 - d), 0.9 * (1 - d) - 0.4, -mix(mix(MENU ? 74 : 120, 38, smooth(0, 1, progress)), 11, Math.pow(d, 1.5))];
			const ahead = MENU ? 1 : smooth(3.5, 6, time); // look at the player first, then at where they're going
			const look = [mix(0, -0.5, ahead), mix(-0.1, 0.45, ahead) * (1 - d), mix(0, -9, ahead)];
			let back = unit(sub(eye, look));
			const fov = mix(1.02, 1.3, rush) * (H > W ? 1.15 : clamp(2.1 / (W / H))), tan = Math.tan(fov / 2);
			let sunAt = SUN.map((x) => x * 150), sunSize = 21, place = null, body0 = [0, 0, 0], facing = 0, leave = 1;
			if(MENU) { // blend from the menu's view to the flight's view
				leave = smooth(0, 1.9, away);
				const w = tan * W / H, start0 = [2.1, 1.5, 4.7];
				place = (spot, far) => [start0[0] + spot.x * w * far, start0[1] + spot.y * tan * far, start0[2] - far];
				let eye0 = [start0[0] + Math.sin(time * 0.23) * 0.25, start0[1] + Math.sin(time * 0.31) * 0.15, start0[2]];
				const looking = smooth(0, 1, search);
				body0 = mix3(place(spots.player, spots.player.far), place(spots.searcher, spots.searcher.far), looking);
				facing = mix(2.62, mix(2.95 + Math.sin(time * 0.55) * 0.5, 0.55, smooth(0, 0.5, found)), looking); // looks around, then at the planet
				if(focus > 0 && spots.planets[picked]) { // closer to the planet you picked
					const f = smooth(0, 1, focus), to = place(spots.planets[picked], 30 + picked * 3);
					const left = (start0[2] - to[2]) * 0.58, m = spots.focusPlayer;
					const near = [to[0] - spots.focus.x * w * left, to[1] - spots.focus.y * tan * left, to[2] + left];
					eye0 = mix3(eye0, near, f);
					body0 = mix3(body0, [near[0] + m.x * w * m.far, near[1] + m.y * tan * m.far, near[2] - m.far], f);
					facing = mix(facing, 0.35, f);
				}
				eye = mix3(eye0, eye, leave);
				back = unit(mix3([0, 0, 1], back, leave));
				sunAt = mix3(mix3(place(spots.sun, 130), place(spots.searchSun, 130), looking), sunAt, leave);
				sunSize = mix(15, 21, leave);
				body0 = body0.map((x) => x * (1 - leave));
				facing *= 1 - leave;
			}
			const sunDirection = unit(sub(sunAt, eye));
			const right = unit(cross([Math.sin(time * 0.4) * 0.05, 1, 0], back)), up = cross(back, right);
			const dot = (a) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
			const turn = new Float32Array([right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, 0, 0, 0, 1]);
			const placed = new Float32Array(turn);
			placed.set([dot(right), dot(up), dot(back)], 12);
			const lens = perspective(fov, W / H, 0.1, 400), view = mul(lens, placed);

			gl.bindFramebuffer(gl.FRAMEBUFFER, buffers.draw);
			gl.viewport(0, 0, W, H);
			gl.disable(gl.DEPTH_TEST);
			gl.depthMask(true);
			gl.clear(gl.DEPTH_BUFFER_BIT);
			gl.useProgram(sky.p);
			gl.uniform3f(sky.u.right, ...right.map((x) => x * tan * W / H));
			gl.uniform3f(sky.u.up, ...up.map((x) => x * tan));
			gl.uniform3f(sky.u.ahead, ...back.map((x) => -x));
			gl.uniform3f(sky.u.sun, ...sunDirection);
			gl.drawArrays(gl.TRIANGLES, 0, 3);

			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ONE, gl.ONE);
			gl.useProgram(dots.p);
			gl.uniform1f(dots.u.scale, H);
			gl.uniform1f(dots.u.near, 0);
			gl.uniformMatrix4fv(dots.u.view, false, mul(lens, turn));
			gl.bindVertexArray(stars.v);
			gl.drawArrays(gl.POINTS, 0, stars.n);
			gl.disable(gl.BLEND);
			gl.enable(gl.DEPTH_TEST);

			gl.useProgram(solid.p);
			gl.uniformMatrix4fv(solid.u.view, false, view);
			gl.uniform3f(solid.u.sun, ...SUN);
			gl.uniform1f(solid.u.useSkin, 0);
			gl.uniform1f(solid.u.glow, 0);
			const put = (shape, model, tint, glow) => {
				gl.uniformMatrix4fv(solid.u.model, false, model);
				gl.uniform3f(solid.u.tint, ...(tint || W3));
				gl.uniform1f(solid.u.glow, glow || 0);
				gl.bindVertexArray(shape.v);
				gl.drawArrays(gl.TRIANGLES, 0, shape.n);
			};
			// The sun, planet, its clouds, and a little moon
			put(cube, all(move(...sunAt), turnY(0.5 + time * 0.05), turnX(0.35), size(sunSize, sunSize, sunSize)), [1, 0.98, 0.93], 1);
			const spin = time * 0.11 * (1 - d * 0.7);
			gl.uniform3f(solid.u.sun, ...FRONT); // lit from our side too, or we'd only see its dark half
			const drawPlanet = (name, where, big, turned, dead) => {
				const p = planetOf(name, dead), world = all(move(...where), turnX(0.5), turnY(spin + turned), size(big, big, big));
				put(p.land, world);
				if(!dead) put(p.clouds, mul(world, turnY(Math.sin(time * 0.1) * 0.05)));
			};
			if(!MENU) drawPlanet(homeName, planetAt, 1, 0);
			else {
				spots.planets.forEach((spot, i) => {
					const far = 30 + i * 3, to = place(spot, far), mine = i === flying;
					if(!mine && leave > 0.98) return;
					spot.grow = mix(spot.grow || 0, hover === i ? 1 : 0, 0.18);
					to[1] += Math.sin(time * 0.7 + i * 2) * 0.12;
					let big = spot.r * tan * far / 9.6 * (1 + spot.grow * 0.12);
					if(spot.fresh) { // the planet you just found pops up in a shower of sparks
						const pop = clamp(found / 0.55);
						big *= pop <= 0 ? 0 : 1 + 2.7 * Math.pow(pop - 1, 3) + 1.7 * Math.pow(pop - 1, 2);
						const fly = clamp((found - 0.15) / 1.3);
						if(fly > 0 && fly < 1) for(let k = 0; k < 22; ++k) {
							const a = k * 2.4, up1 = 1 - 2 * (k + 0.5) / 22, out = Math.sqrt(1 - up1 * up1), dist = 3 + (1 - Math.pow(1 - fly, 3)) * (7 + k % 4), z = 0.55 * (1 - fly);
							put(cube, all(move(to[0] + Math.cos(a) * out * dist, to[1] + up1 * dist, to[2] + Math.sin(a) * out * dist), turnY(a + time * 3), turnX(time * 2), size(z, z, z)), k % 2 ? [0.6, 1, 0.75] : [1, 0.95, 0.7], 1);
						}
					}else big *= 1 - smooth(0, 0.8, search);
					if(big < 0.001) return;
					drawPlanet(spot.name, mine ? mix3(to, planetAt, leave) : to, mine ? mix(big, 1, leave) : big * (1 - leave), i * 1.3);
				});
				if(search > 0.01 && leave < 0.98) spots.rocks.forEach((spot, i) => { // not these ones...
					const far = 34 + i * 5;
					drawPlanet("rock" + i, place({ x: spot.x, y: spot.y + Math.sin(time * 0.5 + i * 2) * 0.02 }, far), spot.r * tan * far / 9.6 * smooth(0, 1, search) * (1 - leave), i * 2, true);
				});
				if(leave < 0.98 && search < 0.8) { // the green plus for a new world
					plusGrow = mix(plusGrow, hover === -1 ? 1 : 0, 0.18);
					const big = spots.plus.r * tan * 34 / 1.5 * (1 + plusGrow * 0.2) * (1 - leave) * (1 - smooth(0, 0.8, search)), at = all(move(...place(spots.plus, 34)), turnY(Math.sin(time * 0.8) * 0.5), turnZ(Math.sin(time * 0.5) * 0.12));
					for(const [a, b] of [[3, 1], [1, 3]]) {
						put(cube, all(at, size(a * big, b * big, big)), [0.10, 0.88, 0.42], 1);
						put(cube, all(at, size(a * big * 0.8, b * big * (a > b ? 0.4 : 0.8) * (a > b ? 1 : 1), big * 1.1), size(a > b ? 1 : 0.5, 1, 1)), [0.8, 1, 0.88], 1);
					}
				}
			}
			if(leave > 0.5) put(cube, all(move(planetAt[0] + 21, planetAt[1] + 7, planetAt[2] - 6), turnY(time * 0.2), turnX(0.4), size(3, 3, 3)), [0.62, 0.66, 0.78]);
			for(const r of rocks) {
				const z = (r.z + travel * 0.8) % 70 - 60;
				put(cube, all(move(r.x, r.y, z), turnX(r.a + time * 0.5), turnY(r.b + time * 0.4), size(r.s, r.s, r.s)), r.c);
			}
			if(dive >= 0) for(const p of puffs) { // clouds rushing past on the way down
				const z = p.z + (dive - 0.5) * 34 - 45;
				if(z < -60 || z > 12) continue;
				put(cube, all(move(Math.cos(p.a) * p.r, Math.sin(p.a) * p.r, z), turnZ(p.t), size(p.s * 1.5, p.s, p.s * 1.5)), W3, 0.85);
			}

			// The player: arms out, legs trailing
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, skin);
			gl.uniform1i(solid.u.skin, 0);
			gl.uniform1f(solid.u.useSkin, 1);
			gl.uniform3f(solid.u.sun, ...unit(mix3([-0.45, 0.6, 0.9], [Math.sin(angle - 0.7), 0.8, -Math.cos(angle - 0.7)], leave)));
			const lean = mix(mix(0.22, MENU ? mix(0.12, 0.85, leave) : 0.85, swing), 1.35, smooth(0, 0.6, d));
			const wave = Math.sin(time * 1.9), wave2 = Math.sin(time * 1.4 + 1);
			const body = all(move(body0[0] + Math.sin(time * 0.8) * 0.12, body0[1] + Math.sin(time * 1.1) * 0.1 - rush + (found > 0.3 && found < 1.5 ? Math.abs(Math.sin((found - 0.3) * 5.24)) * 0.35 : 0), body0[2] - rush * 16), turnY(facing), turnZ(Math.sin(time * 0.7) * 0.16 + d * 1.2), turnX(-lean), size(0.115, 0.115, 0.115));
			const cheer = found < 0 ? 0 : smooth(0.25, 0.55, found) * (1 - smooth(1.5, 2.1, found));
			const wings = mix((MENU ? mix(0.75, 1.32, leave) : 1.32) - smooth(0.05, 0.6, d) * 0.95, 2.75, cheer);
			const peek = MENU ? smooth(0.3, 1, search) * (1 - smooth(0, 0.3, found)) : 0; // a hand above the eyes, to see far away
			put(parts.body, body);
			put(parts.head, all(body, move(0, 6, 0), turnX(lean * 0.62 + wave2 * 0.05), turnY(mix(Math.sin(time * 0.5) * 0.18, Math.sin(time * 1.25) * 0.6, peek))));
			put(parts.rightArm, all(body, move(4, 5, 0), turnY(0.62 * peek), turnZ((wings + wave * 0.12) * (1 - peek)), turnX(mix(0.12 + wave2 * 0.12, 2.62, peek))));
			put(parts.leftArm, all(body, move(-4, 5, 0), turnZ(-wings - wave2 * 0.12), turnX(0.12 + wave * 0.12)));
			put(parts.rightLeg, all(body, move(2, -6, 0), turnZ(0.1), turnX(-0.16 + wave * 0.2)));
			put(parts.leftLeg, all(body, move(-2, -6, 0), turnZ(-0.1), turnX(-0.16 - wave * 0.2)));

			gl.enable(gl.BLEND);
			gl.depthMask(false);
			gl.useProgram(dots.p);
			gl.uniform1f(dots.u.near, 1);
			gl.uniform3f(dots.u.shift, 0, 0, travel);
			gl.uniformMatrix4fv(dots.u.view, false, view);
			gl.bindVertexArray(dust.v);
			gl.drawArrays(gl.POINTS, 0, dust.n);
			gl.disable(gl.BLEND);
			gl.depthMask(true);
			gl.disable(gl.DEPTH_TEST);

			// Glow
			gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buffers.draw);
			gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, buffers.scene.f);
			gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
			const smear = (from, to, x, y, cut) => {
				gl.bindFramebuffer(gl.FRAMEBUFFER, to.f);
				gl.viewport(0, 0, to.w, to.h);
				gl.useProgram(blur.p);
				gl.uniform2f(blur.u.step_, x / to.w, y / to.h);
				gl.uniform1f(blur.u.cut, cut);
				gl.bindTexture(gl.TEXTURE_2D, from.t);
				gl.drawArrays(gl.TRIANGLES, 0, 3);
			};
			const { scene, a, b, c, d: e } = buffers;
			smear(scene, a, 1, 0, 0.86);
			smear(a, b, 0, 1, 0);
			smear(b, c, 1, 0, 0);
			smear(c, e, 0, 1, 0);
			smear(e, c, 1, 0, 0);
			smear(c, e, 0, 1, 0);

			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, W, H);
			gl.useProgram(finish.p);
			[scene, b, e].forEach((x, i) => {
				gl.activeTexture(gl.TEXTURE0 + i);
				gl.bindTexture(gl.TEXTURE_2D, x.t);
			});
			gl.activeTexture(gl.TEXTURE0);
			gl.uniform1i(finish.u.from, 0);
			gl.uniform1i(finish.u.glow1, 1);
			gl.uniform1i(finish.u.glow2, 2);
			gl.uniform1f(finish.u.white, smooth(0.62, 0.97, d));
			gl.uniform1f(finish.u.dark, smooth(0, 0.7, time));
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			if(found > 0.35 && found < 2.3) drawLabel("New planet found!", smooth(0.35, 0.6, found) * (1 - smooth(1.8, 2.3, found)));
			if(dive < 0) drawBar("Flying to " + start.name, progress, MENU ? smooth(0.5, 1.2, away) : smooth(0.4, 1, time));
			else drawBar("Entering the world", smooth(0, 0.85, d), 1 - smooth(0.75, 0.95, d));
		}

		const later = typeof requestAnimationFrame === "function" ? requestAnimationFrame.bind(globalThis) : (f) => setTimeout(f, 16);
		let last = 0, slow = 0, frames = 0;
		function tick() {
			if(ended) return;
			const now = performance.now(), real = last ? (now - last) / 1000 : 0, step = Math.min(real, 0.12);
			last = now;
			time += step;
			if(MENU) focus = clamp(focus + (picked >= 0 && !closing ? step : -step) / 0.8);
			if(searching) search = Math.min(1, search + step / 1.3);
			if(found >= 0) {
				found += step;
				if(found > 1.7) flying = 0; // off we go
			}
			if(flying >= 0) away += step;
			const clock = MENU ? away : time; // how long the flight has taken
			travel += step * (dive < 0 ? (MENU ? mix(1.2, 14, smooth(0, 2, away)) : 9) : 9 + dive * 24);
			if(dive >= 0) dive += step;
			else if(MENU && flying < 0) progress = 0;
			else if(ready && clock > FLIGHT - 1.4) { // the world is done: fill the bar, then dive
				progress = Math.min(1, progress + step * 0.55);
				if(progress >= 1 && clock >= FLIGHT) dive = 0;
			}else progress = Math.max(progress, 0.93 * (1 - Math.exp(-clock / (MENU ? 6 : 8))));
			if(++frames > 8) { // lower the picture quality on slow computers
				slow = mix(slow, real, 0.12);
				if(slow > 0.036 && sharp > 0.55 && frames > 24) { sharp *= 0.8; frames = 9; slow = 0.02; }
			}
			draw();
			if(frames === 1) tell("started");
			if(dive >= DIVE) {
				ended = true;
				tell("done");
				return;
			}
			later(tick);
		}
		later(tick);
		return function(message) {
			if(message.type === "size") { wantW = message.width; wantH = message.height; }
			if(message.type === "ready") ready = true;
			if(message.type === "name" && message.name) { start.name = message.name; }
			if(message.type === "stop") ended = true;
			if(message.type === "spots") spots = message.spots;
			if(message.type === "search") searching = true;
			if(message.type === "found" && found < 0) {
				start.name = message.name || start.name;
				spots.planets = [Object.assign({ name: start.name, fresh: true }, spots.fresh)];
				searching = true;
				hover = -2;
				found = 0;
			}
			if(message.type === "hover") hover = message.at;
			if(message.type === "pick" && flying < 0) {
				if(message.at >= 0 && message.at !== picked && focus > 0) focus = 0;
				if(message.at >= 0) picked = message.at;
				else closing = true;
				if(message.at >= 0) closing = false;
			}
			if(message.type === "fly") { start.name = message.name; picked = flying = message.at; closing = false; }
			if(message.type === "jump") { time = message.time; if(message.found !== undefined) found = message.found; if(message.away !== undefined) away = message.away; if(message.focus !== undefined) focus = message.focus; if(message.dive !== undefined) { progress = 1; dive = message.dive; } }
		};
	}

	// ==== YOUR SKIN ====
	function readTags(b) { // the game saves your profile and worlds in Minecraft's own format
		const v = new DataView(b.buffer, b.byteOffset, b.byteLength), td = new TextDecoder();
		let at = 0;
		const text = function() { const n = v.getUint16(at); at += 2 + n; return td.decode(b.subarray(at - n, at)); };
		function value(type) {
			if(type === 1) return v.getInt8(at++);
			if(type === 2) { at += 2; return v.getInt16(at - 2); }
			if(type === 3) { at += 4; return v.getInt32(at - 4); }
			if(type === 4) { at += 8; return Number(v.getBigInt64(at - 8)); }
			if(type === 6) { at += 8; return null; }
			if(type === 5) { at += 4; return null; }
			if(type === 7) { const n = v.getInt32(at); at += 4 + n; return b.subarray(at - n, at); }
			if(type === 8) return text();
			if(type === 9) {
				const of = v.getInt8(at++), out = [];
				let n = v.getInt32(at);
				at += 4;
				if(n > 0 && of === 0) throw new Error("bad list");
				while(n-- > 0) out.push(value(of));
				return out;
			}
			if(type === 10) {
				const out = {};
				for(let t; (t = v.getInt8(at++)) !== 0;) { const name = text(); out[name] = value(t); }
				return out;
			}
			if(type === 11) { at += 4 + 4 * v.getInt32(at); return null; }
			if(type === 12) { at += 4 + 8 * v.getInt32(at); return null; }
			throw new Error("unknown tag " + type);
		}
		if(v.getInt8(at++) !== 10) throw new Error("not a profile");
		text();
		return value(10);
	}
	function fromBase64(text) { return Uint8Array.from(atob(text), function(c) { return c.charCodeAt(0); }); }
	async function getSkin() {
		const built = window.ourCutsceneData.skins;
		let number = 0;
		try {
			const saved = localStorage.getItem((window.eaglercraftXOpts.localStorageNamespace || "_eaglercraftX") + ".p");
			if(saved) {
				const profile = readTags(fromBase64(saved));
				const own = profile.customSkin >= 0 && profile.skins && profile.skins[profile.customSkin];
				if(own && own.data && own.data.length === 64 * 64 * 4) {
					const pixels = new Uint8Array(own.data.length);
					for(let i = 0; i < pixels.length; i += 4) { // saved back to front
						for(let k = 0; k < 4; ++k) pixels[i + k] = own.data[i + 3 - k];
					}
					return { skin: pixels, slim: own.model === 1 };
				}
				if(built[profile.presetSkin]) number = profile.presetSkin;
			}
		}catch(e) {
			console.warn("Cutscene: could not read your skin, using the first one", e);
		}
		const image = await createImageBitmap(new Blob([fromBase64(built[number].png)], { type: "image/png" }));
		const c = document.createElement("canvas");
		c.width = c.height = 64;
		const pen = c.getContext("2d");
		pen.drawImage(image, 0, 0);
		return { skin: new Uint8Array(pen.getImageData(0, 0, 64, 64).data.buffer), slim: built[number].slim };
	}

	// ==== YOUR WORLDS ====
	async function getWorlds() { // newest first, the same order as the game's own list
		const name = "_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_1_8_8_" + (window.eaglercraftXOpts.worldsDB || "worlds");
		const db = await new Promise(function(yes, no) {
			const q = indexedDB.open(name);
			q.onupgradeneeded = function() { q.transaction.abort(); }; // no worlds yet, so don't make an empty one
			q.onsuccess = function() { yes(q.result); };
			q.onerror = function() { no(q.error); };
		});
		try {
			const read = function(path) {
				return new Promise(function(yes, no) {
					const q = db.transaction("filesystem").objectStore("filesystem").get([path]);
					q.onsuccess = function() { yes(q.result ? new Uint8Array(q.result.data) : null); };
					q.onerror = function() { no(q.error); };
				});
			};
			const list = await read("worlds_list.txt");
			const folders = list ? new TextDecoder().decode(list).split(/[\r\n]+/).filter(Boolean) : [];
			const worlds = [];
			for(const folder of folders) {
				const packed = await read("worlds/" + folder + "/level.dat") || await read("worlds/" + folder + "/level.dat_old");
				if(!packed) continue;
				const bytes = packed[0] === 0x1F && packed[1] === 0x8B
					? new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()) : packed;
				const d = readTags(bytes).Data;
				const hard = d.hardcore || d.difficulty_settings && d.difficulty_settings.hardcore;
				worlds.push({ folder: folder, name: d.LevelName || folder, played: d.LastPlayed || 0, cheats: !!d.allowCommands,
					mode: hard ? "Hardcore" : ["Survival", "Creative", "Adventure", "Spectator"][d.GameType] || "Survival" });
			}
			return worlds.sort(function(a, b) { return b.played - a.played || (a.folder < b.folder ? -1 : 1); });
		}finally { db.close(); }
	}

	// ==== THE PICTURE ON THE PAGE ====
	let show = null; // the menu or flight that is on the screen now

	function pictureSize() { // never more than 720p
		const w = window.innerWidth, h = window.innerHeight, k = Math.min(1.5, Math.sqrt(1280 * 720 / (w * h)));
		return { width: Math.round(w * k), height: Math.round(h * k) };
	}
	function element(tag, id, text, click) {
		const e = document.createElement(tag);
		if(id) e.id = id;
		if(text) e.textContent = text;
		if(click) { e.type = "button"; e.addEventListener("click", click); }
		return e;
	}
	async function play(name, options) {
		const me = show = { ready: false, name: name, send: null, worker: null, waiting: [] };
		me.tell = function(m) { if(me.send) me.send(m); else me.waiting.push(m); };
		const box = me.box = element("div", "cutscene");
		me.skip = element("button", "cutsceneSkip", "Skip", function() { close(me); });
		box.append(me.skip);
		if(options) options.setUp(me);
		document.body.append(box);

		try {
			const skin = await getSkin();
			if(show !== me) return;
			const start = Object.assign({ name: me.name || "your new world", font: new Blob([fromBase64(window.ourCutsceneData.font)], { type: "image/png" }) }, skin, pictureSize());
			if(options) { start.menu = true; start.search = me.mode === "search"; start.spots = me.spots(); }
			const heard = function(what) {
				if(what === "done") close(me);
				else if(what !== "started") throw new Error(what);
			};
			const connect = function(send) {
				me.send = send;
				me.waiting.splice(0).forEach(send);
			};
			const newCanvas = function() {
				const old = box.querySelector("canvas");
				if(old) old.remove();
				const c = document.createElement("canvas");
				box.prepend(c);
				return c;
			};
			const here = function() { // older browsers: run it on the page instead
				if(show !== me || me.closing) return;
				try { connect(spaceScene(newCanvas(), start, heard)); }
				catch(e) { console.warn("Cutscene: this device can't show it", e); close(me); }
			};
			const canvas = newCanvas();
			if(!canvas.transferControlToOffscreen) here();
			else {
				const code = "const scene = " + spaceScene.toString() + ";\nlet send = null;\nconst waiting = [];\nonmessage = function(e) {\n" +
					"if(e.data.canvas) { try { send = scene(e.data.canvas, e.data.start, function(w) { postMessage(w); }); waiting.forEach(send); } catch(x) { postMessage('error ' + x); } }\n" +
					"else if(send) send(e.data); else waiting.push(e.data); };";
				const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
				const worker = me.worker = new Worker(url);
				URL.revokeObjectURL(url);
				const sent = []; // so nothing is lost if it has to move to the page
				const fail = function(why) {
					console.warn("Cutscene: running it on the page instead,", why);
					worker.terminate();
					me.worker = null;
					me.send = null;
					me.waiting = sent;
					here();
				};
				worker.onmessage = function(e) { if(String(e.data).startsWith("error")) fail(e.data); else heard(e.data); };
				worker.onerror = function(e) { fail(e.message); };
				const half = canvas.transferControlToOffscreen();
				worker.postMessage({ canvas: half, start: start }, [half]);
				connect(function(m) { sent.push(m); worker.postMessage(m); });
			}
		}catch(e) {
			console.warn("Cutscene: something went wrong, skipping it", e);
			close(me);
		}
	}
	function close(me, now) {
		if(me.closing) return;
		me.closing = true;
		if(show === me) show = null;
		if(me.mode === "search") {
			stopSearch(me);
			now = true;
		}
		me.box.classList.add("leaving"); // fades out
		if(me.box.contains(document.activeElement)) document.activeElement.blur();
		setTimeout(function() {
			if(me.worker) me.worker.terminate();
			else if(me.send) me.send({ type: "stop" });
			me.box.remove();
		}, now ? 0 : 900);
	}

	// ==== WORKING THE GAME'S OWN MENUS ====
	// The real world list is still there behind the planets. These press its buttons for you.
	let screenName = "", screenWidth = 1, screenHeight = 1, screenSince = 0;
	let passing = false; // true while one of our own presses goes through to the game
	const wait = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
	function pass(target, e) {
		passing = true;
		try { target.dispatchEvent(e); }finally { passing = false; }
	}
	async function pressKey(code, which) {
		for(const type of ["keydown", "keyup"]) {
			const e = new KeyboardEvent(type, { code: code, key: code, bubbles: true, cancelable: true });
			Object.defineProperty(e, "which", { value: which });
			Object.defineProperty(e, "keyCode", { value: which });
			pass(window, e);
			await wait(35);
		}
	}
	async function clickAt(x, y) { // in the game's menu pixels
		const canvas = document.querySelector("canvas._eaglercraftX_canvas_element");
		const r = canvas.getBoundingClientRect();
		const at = { bubbles: true, cancelable: true, view: window, button: 0,
			clientX: r.left + x * r.width / screenWidth, clientY: r.top + y * r.height / screenHeight };
		for(const type of ["mousemove", "mousedown", "mouseup"]) {
			pass(canvas, new MouseEvent(type, at));
			await wait(120);
		}
	}
	async function until(test, seconds, me) {
		for(let i = 0; i < seconds * 20; ++i) {
			if(show !== me) throw new Error("closed");
			if(test()) return;
			await wait(50);
		}
		throw new Error("timed out on " + screenName);
	}
	async function listOpen(me) { // the game's world list, and it has had time to fill in
		await until(function() { return screenName === "SelectWorldScreen" && performance.now() - screenSince > 700; }, 60, me);
	}
	async function selectWorld(me, number) {
		await listOpen(me);
		for(let i = 0; i <= number; ++i) await pressKey("ArrowDown", 40);
		await wait(120);
	}

	// ==== THE PLANET MENU ====
	// Places on the screen: -1 to 1 from left to right and from bottom to top. r is the size.
	const WIDE = {
		sun: { x: 0.02, y: 0.62 }, plus: { x: -0.74, y: 0.42, r: 0.10 }, player: { x: 0.76, y: -0.14, far: 6.4 },
		focus: { x: 0.36, y: 0.02 }, focusPlayer: { x: 0.80, y: -0.42, far: 6 },
		searcher: { x: -0.73, y: -0.18, far: 7.6 }, searchSun: { x: 0.80, y: 0.66 }, fresh: { x: 0.26, y: 0.08, r: 0.26 },
		rocks: [{ x: 0.76, y: -0.30, r: 0.15 }, { x: -0.84, y: 0.66, r: 0.08 }],
		places: [{ x: 0.12, y: -0.16, r: 0.25 }, { x: -0.36, y: 0.12, r: 0.17 }, { x: 0.44, y: 0.42, r: 0.14 }, { x: -0.72, y: -0.32, r: 0.15 }, { x: -0.28, y: -0.46, r: 0.13 }]
	};
	const TALL = {
		sun: { x: -0.1, y: 0.80 }, plus: { x: -0.56, y: 0.52, r: 0.055 }, player: { x: 0.5, y: -0.62, far: 10.5 },
		focus: { x: 0, y: 0.34 }, focusPlayer: { x: 0.62, y: 0.02, far: 9 },
		searcher: { x: 0.02, y: -0.44, far: 13 }, searchSun: { x: 0.6, y: 0.86 }, fresh: { x: 0.2, y: 0.22, r: 0.14 },
		rocks: [{ x: 0.7, y: -0.12, r: 0.055 }, { x: -0.72, y: -0.62, r: 0.06 }],
		places: [{ x: -0.02, y: 0.16, r: 0.12 }, { x: 0.55, y: 0.5, r: 0.075 }, { x: -0.52, y: -0.2, r: 0.085 }, { x: 0.5, y: -0.16, r: 0.075 }]
	};
	const SHORT = { // phones held sideways
		sun: { x: 0.04, y: 0.9 }, plus: { x: -0.84, y: 0.28, r: 0.13 }, player: { x: 0.83, y: -0.1, far: 6.6 },
		focus: { x: 0.36, y: 0.02 }, focusPlayer: { x: 0.80, y: -0.42, far: 6 },
		searcher: { x: -0.78, y: -0.14, far: 7.2 }, searchSun: { x: 0.86, y: 0.62 }, fresh: { x: 0.26, y: 0.04, r: 0.28 },
		rocks: [{ x: 0.80, y: -0.34, r: 0.17 }, { x: -0.88, y: 0.72, r: 0.08 }],
		places: [{ x: -0.52, y: 0.26, r: 0.25 }, { x: -0.17, y: 0.26, r: 0.22 }, { x: 0.18, y: 0.26, r: 0.22 }, { x: 0.52, y: 0.26, r: 0.2 }]
	};
	function layout() { return window.innerWidth < window.innerHeight ? TALL : window.innerHeight < 430 ? SHORT : WIDE; }
	function openMenu(worlds) {
		play("", { setUp: function(me) {
			const box = me.box;
			let page = 0, picked = -1; // picked counts from the first world on this page
			me.menu = true;
			me.mode = "menu";
			me.skip.hidden = true;
			box.classList.add("menu");
			const perPage = function() { return layout().places.length; };
			const here = function() { return worlds.slice(page * perPage(), (page + 1) * perPage()); };
			me.spots = function() {
				const l = layout();
				return Object.assign({}, l, { places: null, planets: me.mode === "search" ? [] : here().map(function(w, i) { return Object.assign({ name: w.folder }, l.places[i]); }) });
			};
			const title = element("h1", "spaceTitle", "Choose a world");
			const map = element("div", "spaceMap");
			const bar = element("div", "spaceBar");
			const panel = element("div", "spacePanel");
			panel.hidden = true;
			panel.setAttribute("role", "dialog");
			panel.setAttribute("aria-label", "World");

			function button(place, label, small, at, click) {
				const b = element("button", "", "", click);
				b.className = "planet" + (at < 0 ? " plus" : "");
				const size = Math.max(48, place.r * window.innerHeight * (at < 0 ? 1.8 : 1.5));
				b.style.width = b.style.height = size + "px";
				b.style.left = (place.x + 1) * 50 + "%";
				b.style.top = (1 - place.y) * 50 + "%";
				const text = element("span", "", label);
				if(small) text.append(element("small", "", small));
				b.append(text);
				const point = function(on) { return function() { me.tell({ type: "hover", at: on ? at : -2 }); }; };
				b.addEventListener("mouseenter", point(true));
				b.addEventListener("focus", point(true));
				b.addEventListener("mouseleave", point(false));
				b.addEventListener("blur", point(false));
				map.append(b);
			}
			function draw() {
				map.textContent = "";
				const l = layout();
				button(l.plus, "New world", "", -1, create);
				here().forEach(function(w, i) { button(l.places[i], w.name, w.mode, i, function() { pick(i); }); });
				const pages = Math.ceil(worlds.length / perPage());
				before.hidden = after.hidden = pages < 2;
				before.disabled = page === 0;
				after.disabled = page >= pages - 1;
			}
			function turn(by) {
				page += by;
				me.tell({ type: "spots", spots: me.spots() });
				draw();
			}
			const before = element("button", "", "< Newer", function() { turn(-1); });
			const after = element("button", "", "Older >", function() { turn(1); });
			bar.append(element("button", "", "Back", back), before, after, element("button", "", "Normal list", function() {
				plainList = true;
				close(me);
			}));
			const name = element("h2"), about = element("p"), when = element("p");
			const go = element("button", "spacePlay", "Play", fly);
			panel.append(name, about, when, go,
				element("button", "", "Edit or delete", edit),
				element("button", "", "Back", unpick));
			box.append(title, map, bar, panel);
			draw();

			function pick(i) {
				const w = here()[i];
				picked = i;
				name.textContent = w.name;
				about.textContent = w.mode + " Mode" + (w.cheats ? ", Commands" : "");
				when.textContent = w.played ? "Last played " + new Date(w.played).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Not played yet";
				panel.hidden = false;
				map.hidden = bar.hidden = title.hidden = true;
				me.tell({ type: "pick", at: i });
				me.tell({ type: "hover", at: -2 });
				go.focus({ preventScroll: true });
			}
			function unpick() {
				picked = -1;
				panel.hidden = true;
				map.hidden = bar.hidden = title.hidden = false;
				me.tell({ type: "pick", at: -1 });
			}
			me.escape = function() { if(picked >= 0) unpick(); else back(); };
			const trouble = function(e) { // show the game's own list, which always works
				if(e.message === "closed") return;
				console.warn("Planet menu:", e);
				plainList = true;
				close(me);
			};
			function busy() {
				panel.hidden = map.hidden = bar.hidden = title.hidden = true;
			}
			function fly() {
				const at = picked, w = here()[at], number = page * perPage() + at;
				busy();
				me.flying = true;
				me.name = w.name;
				me.skip.hidden = false;
				me.tell({ type: "fly", at: at, name: w.name });
				(async function() {
					await selectWorld(me, number);
					await pressKey("Enter", 13);
					await until(function() { return screenName !== "SelectWorldScreen"; }, 6, me);
				})().catch(trouble);
			}
			function edit() { // the game's own list, with this world already selected
				const number = page * perPage() + picked;
				busy();
				(async function() {
					await selectWorld(me, number);
					plainList = true;
					close(me);
				})().catch(trouble);
			}
			function create() {
				busy();
				(async function() {
					await listOpen(me);
					await clickAt(screenWidth / 2 + 79, screenHeight - 42); // Create New World
					await until(function() { return screenName === "EaglerCreateWorldSelectionScreen"; }, 6, me);
					await wait(500);
					await clickAt(screenWidth / 2, screenHeight / 4 + 33); // Create New World again
					await until(function() { return screenName === "CreateWorldScreen"; }, 20, me);
				})().catch(trouble);
			}
			function back() {
				busy();
				(async function() {
					await listOpen(me);
					await pressKey("Escape", 27);
					await until(function() { return screenName !== "SelectWorldScreen"; }, 4, me);
				})().catch(trouble);
			}
			me.resized = function() {
				if(me.flying) return;
				if(me.mode === "search") return me.tell({ type: "spots", spots: me.spots() });
				if(picked >= 0) unpick();
				page = Math.min(page, Math.ceil(worlds.length / perPage()) - 1);
				me.tell({ type: "spots", spots: me.spots() });
				draw();
			};
		} });
	}

	// ==== LOOKING FOR A NEW PLANET ====
	// On the game's Create New World screen, space goes behind its buttons (they all still work).
	function startSearch() {
		if(show && show.mode === "menu") { // carry on from the planets
			show.mode = "search";
			show.tell({ type: "search" });
		}else play("", { setUp: function(me) {
			me.menu = true;
			me.mode = "search";
			me.skip.hidden = true;
			me.spots = function() { return Object.assign({}, layout(), { places: null, planets: [] }); };
			me.resized = function() { if(!me.flying) me.tell({ type: "spots", spots: me.spots() }); };
		} });
		show.box.classList.add("search");
		document.documentElement.classList.add("spaceSearch");
	}
	function stopSearch(me) { // the picture covers the game again
		me.box.classList.remove("search", "aside");
		document.documentElement.classList.remove("spaceSearch");
	}
	function foundPlanet(name) {
		const me = show;
		stopSearch(me);
		me.mode = "flying";
		me.flying = me.left = true;
		me.name = name;
		me.skip.hidden = false;
		me.tell({ type: "found", name: name });
	}

	// ==== WHEN TO SHOW IT ====
	let making = false; // on the "Create New World" screens
	let newName = "";
	let plainList = false; // you asked for the game's normal list; planets come back after the main menu
	let joiningFriend = false; // the "Join a friend" box is using these menus
	let opening = false;
	const LOADING = /^(GenericMessageScreen|ProgressScreen|EaglerIntegratedServerBusyScreen|LevelLoadingScreen|ReceivingLevelScreen)$/;
	const MENUS = /^(GenericMessageScreen|EaglerIntegratedServerStartupScreen|SelectWorldScreen|EaglerCreateWorldSelectionScreen)$/;

	async function maybeOpenMenu() {
		if(opening || show || plainList || joiningFriend) return;
		opening = true;
		try {
			const worlds = await getWorlds();
			if(worlds.length && !show && MENUS.test(screenName)) openMenu(worlds);
		}catch(e) {
			console.warn("Planet menu: using the normal list,", e);
		}
		opening = false;
	}
	window.addEventListener("submit", function(e) {
		if(e.target.id === "joinFriend") joiningFriend = /^[\w-]+$/.test(e.target.querySelector("input").value.trim());
	}, true);

	window.ourScreenHooks.push(function(screen, menuWidth, menuHeight) {
		const before = screenName;
		const name = screenName = screen ? screen.split(".").pop() : "";
		screenWidth = menuWidth;
		screenHeight = menuHeight;
		if(name !== before) screenSince = performance.now();
		if(name === "TitleScreen") plainList = joiningFriend = false;

		if(show && show.mode === "search") {
			if(/^(TitleScreen|SelectWorldScreen|EaglerCreateWorldSelectionScreen)$/.test(name)) close(show); // cancelled
			else {
				const aside = !/^(CreateWorldScreen|GenericMessageScreen|ProgressScreen|)$/.test(name); // game rules and so on need the whole screen
				show.box.classList.toggle("aside", aside);
				document.documentElement.classList.toggle("spaceSearch", !aside);
			}
		}else if(show && show.menu && !show.flying) {
			if(name !== "CreateWorldScreen" && !MENUS.test(name)) close(show);
		}else if(show) {
			if(name === "") {
				show.ready = true;
				show.tell({ type: "ready" });
			}else if(show.menu && !show.left && name === "SelectWorldScreen") { /* about to press Play */ }
			else if(LOADING.test(name)) show.left = true;
			else if(!(show.ready && name === "PauseScreen") && !(show.menu && !show.left && MENUS.test(name))) close(show, true); // an error or another menu
			if(show) return;
		}

		if(name === "CreateWorldScreen") {
			making = true;
			newName = "";
			if(!show || show.mode === "menu") startSearch();
		}
		else if(name === "" || /^(TitleScreen|SelectWorldScreen|EaglerCreateWorldSelectionScreen)$/.test(name)) making = false;
		else if(making && /^(EaglerIntegratedServerBusyScreen|LevelLoadingScreen)$/.test(name)) {
			making = false;
			if(show && show.mode === "search") foundPlanet(newName);
			else play(newName);
		}
		if(name === "SelectWorldScreen" || name === "EaglerIntegratedServerStartupScreen" && before === "TitleScreen") maybeOpenMenu();
	});

	// The game tells its world maker the new world's name; listen in so the bar can show it
	const post = Worker.prototype.postMessage;
	Worker.prototype.postMessage = function(m) {
		if((making || (show && show.mode !== "menu" && !show.name)) && m && m.ch === "~!IPC" && m.dat) {
			try {
				const b = m.dat instanceof ArrayBuffer ? new Uint8Array(m.dat) : new Uint8Array(m.dat.buffer, m.dat.byteOffset, m.dat.byteLength);
				const length = b[1] << 8 | b[2];
				if(b[0] === 0 && length > 0 && 3 + length + 2 < b.length) {
					newName = new TextDecoder().decode(b.subarray(3, 3 + length));
					if(show && !show.name) {
						show.name = newName;
						show.tell({ type: "name", name: newName });
					}
				}
			}catch(e) { /* the bar just won't have a name */ }
		}
		return post.apply(this, arguments);
	};

	// Keys and clicks must not reach the game behind the picture
	for(const type of ["keydown", "keypress", "mousedown", "mousemove", "wheel", "pointerdown", "pointermove", "touchstart", "touchmove"]) {
		window.addEventListener(type, function(e) {
			if(!show || passing || show.mode === "search") return;
			if(type === "keydown" && (e.code === "F11" || e.code === "F12" || e.ctrlKey || e.metaKey)) return;
			e.stopImmediatePropagation();
			const menu = show.menu && !show.flying;
			if(type === "keydown" && !e.repeat && e.code === "Escape") {
				if(menu) show.escape();
				else close(show);
			}
			if(type === "wheel" || type === "keydown" && !menu) e.preventDefault(); // Tab and Enter still work on our buttons
		}, { capture: true, passive: false });
	}
	window.addEventListener("resize", function() {
		if(!show) return;
		show.tell(Object.assign({ type: "size" }, pictureSize()));
		if(show && show.resized) show.resized();
	});
	window.ourCutscene = { play: play, openMenu: openMenu, startSearch: startSearch, foundPlanet: foundPlanet, close: function() { if(show) close(show); }, send: function(m) { if(show) show.tell(m); } }; // for testing from the console
})();

// The skins you can pick in the game and its letters, packed. No need to edit this part.
window.ourCutsceneData = {
	font: "iVBORw0KGgoAAAANSUhEUgAAAIAAAACAAQMAAAD58POIAAAABlBMVEX///////9VfPVsAAAAAXRSTlMAQObYZgAAAtJJREFUeNrtk6GPG1cQxj90eqBSnoIWVPKoCgg02qtK7oECwyXlBgcMH+vCAQWjolWRoVUVWEUGBQUBgYaBkUL2L4gWXQZEt5l5jq3bVZILDMjn2efVb3+aefukxffMwruGhJh4B0sooO0aTikRgGgAypHAtLuAJtPGABQKKkZIBwduJFiaYdUhpTNg2JQNiP2WeboDWDLlXOlSc/YRnCFrkeecRAQgJMGWQlgNHESYk1LAnpZLCUPMLcCIEUdKQYOQBJ9JBCER80kiQJqArJpDtllr5gim2TY8eciDait9EBbJaMXCzJJCx6+Pgj90YOn7rabQ834v+E/MNKEYshX8cwGlh+CFWAqQE2DxKZylz6JlCmax562KR3vuCfAOZEvTBE7UmGE9HBBFAwKwSCgGERPhDJq9UOJYQCdi4LUQfwQbyeRdSPvQA/MoGIyAJZgDs6PkoKw4AeRD3thuDxw6fjVkIBxlK0mOHHa8FwFaYVF/9/DyBMTCyfGOpRhDbttyXJ15+XIKQMYlCSXEfDsBidMWOGwObS8eNQDguD1y8vOQyEzwqZwN7EnoZAwth2QH1LTpBDjwQC21EpSYC7js5NvNEogTsAKeT0ACCJ7Jwc6NLwMFdgDmUsl6jWlih5Jn3Xngx5vVCqfkdWmJ7hlwSXhoDIOD0uPx/PTbm6qqaqCurSpA/v19CoqhNfSuvr+r1Y23xaiu6qurs6F6d2/G3f296rlHbVUDqNyYAO8xBZUVnKD8PgsW9fXNu/F6fDdejOUSsAIW4+h1fWOPi4HiVKWBL4+DUpVdhkcMT8ZPAKvFwv4mRvXAGMfxZrG4GUe17QxPfEjtl7/EV4Jpfvl5Bn5NM/Anz8BfOgN/82M9/i9T5qEUf4jAGvjRF7wnoqeRbjsg9p0C0JieRmwddKQnI0bFujKQ9NQjRtyiQtcNbqC4WwAN4Iaqxg6eJc6JDz6OD74blGMNvZoZAAAAAElFTkSuQmCC",
	skins: [
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: true, png: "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" },
		{ slim: false, png: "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" },
		{ slim: false, png: "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAECklEQVR42u1bTUwTQRT+lmBbKDSwJMWEBCsmGMOhxkO9eismHDDx4h5UNNGoCXCw3LwYEw9cCCZcue3VC4lwkhsJB4WTkUTZCI2th03tj7ANoR5glpnpdvu3LdsyX9J0M2862/fmvW9m572VUAb6ynLBTv7+wwLm17YtZbFoGPNr2xJcjA5ccDhigJd3blbUJjxAGEAYwHXodGqgVon5hhjA7z1ZKXOGZF63CiRNXbT9x4FAr+0A6XQG9fxenpiSBAe43QDyxFRFbW1rAH1luaK2tiXBbDqDYWWaafulLqKnTHw7DJ6rpKZ4wP5eHMPKNAqFAvMZVqaxvxdvmvL8/S0M0thlUJLO96GuUfe/8KtAkVkVRWFcS1VVVBN7sWjY1jWH7tqvHrOzs7bjP7x9o/DvMA8A6PZ5sPBmDul0BoFAL9LpDELKtHQuW2EaOUOy3THWA6I8f30hQ6Db52FmP1DDqtQQD1ha3yp5ROaE0k7MvBnPJOZ1XYcsy4hEIkyHzc1NUwaAkWuahkvfPhe5vt9bKDonjEXD2E1kcfVyD9O+m8gi2N9bFB45Q0L2wMBgn6fq8KPHKncm2UGUrwWhUAgAkEzlkUzl4fcWkD0w8PN3BvfD18x+5JooT/onU3l0+zw13XtHP3R2J0hmuFokU6w7DvZ5gD4Pkqk8YtGwOZOl+vd0eZl2qxkns0p72JC/y9wL8fJqHs3rJkGiAM/+f4+PWaNY9O/p8pp/kjcEPebcsyfm97vXM8gZkvldTl4RB5SKccIBNEcEg0H2oWhjjVGq1CFJuaWRyPm4f/Xoqe35An8ewcvLnTdYeoCmadA07UxJG46gladdnZ9NIqP70NfndZLUaUdujCVPPYSXfdkwijyAduvsgQG/tziuifJWbJ9M5atm/5oNQG91FUWx7LS6ulpyaxyLhpFMGWas5wz7Gw72ecz+VuFgZaymeYCqqlZ7f9RyQGqlOG8cvm1HP8So7KuIvFz3NEhcljAz7do8s1sZLJnKY1T2MSHCc4orj8XjA2PQJR1Hsgxd1zE+Oc7Iv39chp/b7PzpvwIAOJJldP74SnFIoSTBuj4xUmozdf3elMkjI0ggPjAGUMvurQfPGa4ZOUxgdPIxBAQEBAQEBAQEBAQEBAQEBNCs+oB6UW99AZ//fzvzgsn+Ol1X6Lr0uNP5/5YzAJ8spWe/XFVq2xVI1Jo5bioHVFtfEAwGmexS/NNyXaU4S+tbUkt4AMkvWqXd0KDcv2sMYFd7QLJAdDboJPd/lmTh5U5mjs6dA+jcPlGYzvGXk7uCA+qpL5iNjDQ0/980D6BrCPj6ArT7KzPyaV4QNvUFlcha0gCV1BfQffit8aS62B5vjTlVXwDxzpAwgDBAM/EfKxoS1RSmpJUAAAAASUVORK5CYII=" },
		null,
		{ slim: false, png: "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" },
		null,
		null
	]
};
