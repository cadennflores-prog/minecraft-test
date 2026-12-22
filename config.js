"use strict";

// ==== OUR SETTINGS (change these) ====
window.ourMods = {
	fpsBoost: true, // set to false to go back to how the game was before
	resolutionScale: 0.75, // computers only: 1 = sharpest, 0.75 = faster, 0.5 = fastest but blocky
	maxPixels: 1280 * 720, // computers only: the picture never gets bigger than this, even in fullscreen
	autoResolution: true, // computers only: lowers the picture a bit more by itself when the FPS is low
	accounts: true, // log in and create account screen; false skips it
	menuKey: "H", // this key opens and closes the game menu; "" turns it off
	fullscreenButton: true, // computers only: fullscreen button, and Esc opens the menu instead of leaving fullscreen
	joystick: true, // phones and tablets: false brings back the W A S D buttons
	joinFriend: true, // the "Join a friend" box on the main menu
	worldCutscene: true, // your worlds as planets in space, and flying to them; false brings back the normal list
	wispServer: "wss://anura.pro/", // for the "Wisp" button in Add Server; "" turns it off
	separateWorlds: true, // keeps this game's worlds apart from the 1.8 game's, so it can't change them
	settings: { // video settings, applied once; you can still change them in the game
		graphicsPreset: '"custom"', // so the game keeps the choices below
		renderClouds: '"false"',
		particles: 2, // 0 = all, 1 = decreased, 2 = minimal
		entityShadows: false,
		biomeBlendRadius: 0,
		vignette: false,
		weatherRadius: 3,
		chunkSectionFadeInTime: 0.0,
		menuBackgroundBlurriness: 0
	}
};
// ==== END OF SETTINGS ====
