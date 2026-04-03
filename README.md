<p align="center">
  <img src="assets/icons/icon128.png" alt="Unicorn" width="128">
</p>

<h1 align="center">Unicorn</h1>

<p align="center">
  Pixel-art girls that walk, run, and fight across your browser pages. Grab them, throw them, or take control with your keyboard.
</p>

<p align="center">
  <a href="#install">Install</a> &bull;
  <a href="#features">Features</a> &bull;
  <a href="#character-editor">Editor</a> &bull;
  <a href="#keyboard-controls">Controls</a> &bull;
  <a href="#contributing">Contributing</a>
</p>

![Unicorn in action](assets/preview.png)

<video src="assets/demo.mp4" autoplay loop muted playsinline width="100%"></video>

---

## Features

- **5 built-in characters** with 7 animation states each (idle, walk, run, jump, crouch, attack, death)
- **Character Editor** — create custom characters from 199 modular sprite layers (skins, hair, clothing, hats, weapons, effects)
- **Grab & throw** — pick up characters with your mouse and toss them around the page with physics
- **Platform walking** — drop characters onto page elements (navbars, headers, images) and they walk across them
- **Zoom camera** — hover over a character for 5 seconds to get a cinematic close-up
- **Keyboard control** — take direct control of any character with WASD/arrow keys
- **Per-character settings** — toggle characters on/off, adjust speed
- **Site blocklist** — disable on specific domains
- **Fully offline** — no servers, no accounts, no tracking

## Install

### From source

1. Clone this repo
   ```bash
   git clone https://github.com/iivko/unicorn.git
   ```
2. Open `chrome://extensions` in Chrome
3. Enable **Developer mode**
4. Click **Load unpacked** and select the cloned folder
5. Click the Unicorn icon in the toolbar to manage characters

### From the Chrome Web Store

Coming soon.

## Character Editor

Click **"Open Character Editor"** in the popup to build your own characters from 199 modular layers:

- 10 skin tones (including demon, ghost, orc, zombie)
- 35 hairstyles
- 69 clothing items (corsets, bodices, dresses, bikinis, boots, skirts)
- 19 hats, 7 arm overlays, 5 elven ears, 3 masks
- 9 back items (capes, shields, backpacks)
- 19 hand items (swords, axes, pickaxes, flowers)
- 24 visual effects (hearts, stars, buffs)

Custom characters save locally in your browser and spawn alongside the built-in cast.

## Keyboard Controls

| Key | Action |
|-----|--------|
| `Ctrl+Q` | Toggle control mode |
| `Tab` / `Shift+Tab` | Cycle between characters |
| `A`/`D` or `←`/`→` | Walk left / right |
| `Shift` + move | Run |
| `W` / `↑` / `Space` | Jump |
| `S` / `↓` | Crouch |

The controlled character gets a red glow and name tag.

## Project Structure

```
manifest.json            Chrome extension manifest (MV3)
content.js / .min.js     Animation engine (injected into pages)
content.css              Overlay styles
background.js            Service worker (default settings)
popup.html/js/css        Extension popup UI
editor.html/js/css       Character editor UI
assets/
  characters/            Built-in characters (atlas.png + character.json)
  raw/                   Modular sprite layers for the editor
  icons/                 Extension icons
scripts/
  build-atlases.py       Packs individual frames into sprite atlases
  builds.json            Character build definitions
  package.sh             Build extension zip for release
```

## Building

### Sprite atlases

Characters use a single sprite atlas per character instead of individual frame PNGs. After modifying character frames, rebuild the atlases:

Requires **Python 3.10+** and **Pillow**:

```bash
pip install Pillow
python3 scripts/build-atlases.py
```

### Minified content script

The extension loads `content.min.js`. After editing `content.js`, regenerate it:

```bash
npx terser content.js -o content.min.js -c -m
```

### Release zip

```bash
bash scripts/package.sh
```

## Contributing

Contributions are welcome! Some ideas:

- New built-in characters
- New sprite layers for the editor
- Fight mode / character interactions
- Sound effects
- Firefox / Edge support

## Credits

Sprite assets by [GandalfHardcore](https://gandalfhardcore.itch.io/).

## License

MIT
