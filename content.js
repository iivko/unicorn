// content.js — Unicorn Walk: Animated Desktop Pet Characters
// Generic engine — all personality lives in character.json definitions
(async function unicornMain() {
  'use strict';

  const BLOCKED = ['chrome://', 'chrome-extension://', 'devtools://', 'about:', 'edge://', 'chrome-search://'];
  if (BLOCKED.some(p => location.href.startsWith(p))) return;

  // Wait for body if not ready yet
  if (!document.body) {
    await new Promise(resolve => {
      if (document.body) return resolve();
      const obs = new MutationObserver(() => {
        if (document.body) { obs.disconnect(); resolve(); }
      });
      obs.observe(document.documentElement, { childList: true });
    });
  }

  // Check user blocklist
  try {
    const { blocklist } = await chrome.storage.sync.get('blocklist');
    if (blocklist && Array.isArray(blocklist)) {
      const host = location.hostname;
      if (blocklist.some(d => host.includes(d))) return;
    }
  } catch (e) { /* proceed */ }

  // ═══════════════════════════════════════════════════════════════════
  // IMAGE CACHE
  // ═══════════════════════════════════════════════════════════════════
  class ImageCache {
    constructor() {
      this.cache = new Map();     // charId/state_frame -> canvas
      this.atlases = new Map();   // charId -> Image
      this.charIds = new Set();   // quick lookup for has()
    }

    async preloadCharacter(charId, animations, priorityStates, atlas) {
      // Atlas path: load one image, extract all frames via canvas
      if (atlas) {
        if (this.atlases.has(charId)) return;
        const img = new Image();
        img.src = chrome.runtime.getURL(`assets/characters/${charId}/${atlas.file}`);
        await new Promise(r => { img.onload = r; img.onerror = r; });
        if (!img.complete || img.naturalWidth === 0) return;
        this.atlases.set(charId, img);
        this.charIds.add(charId);

        const fw = atlas.frameWidth, fh = atlas.frameHeight;
        const states = priorityStates
          ? Object.entries(animations).filter(([s]) => priorityStates.includes(s))
          : Object.entries(animations);
        for (const [state, def] of states) {
          const row = atlas.rows[state];
          if (row === undefined) continue;
          for (let i = 0; i < def.frames; i++) {
            const key = `${charId}/${state}_${i}`;
            if (this.cache.has(key)) continue;
            const frame = document.createElement('canvas');
            frame.width = fw; frame.height = fh;
            const fctx = frame.getContext('2d');
            fctx.drawImage(img, i * fw, row * fh, fw, fh, 0, 0, fw, fh);
            this.cache.set(key, frame);
          }
        }
        return;
      }

      // Fallback: individual PNGs (custom characters)
      const states = priorityStates
        ? Object.entries(animations).filter(([s]) => priorityStates.includes(s))
        : Object.entries(animations);
      const promises = [];
      for (const [state, def] of states) {
        for (let i = 0; i < def.frames; i++) {
          const key = `${charId}/${state}_${i}`;
          if (this.cache.has(key)) continue;
          const img = new Image();
          img.src = chrome.runtime.getURL(`assets/characters/${charId}/${state}_${i}.png`);
          promises.push(new Promise(r => { img.onload = r; img.onerror = r; }));
          this.cache.set(key, img);
        }
      }
      this.charIds.add(charId);
      await Promise.all(promises);
    }

    async ensureState(charId, animations, state, atlas) {
      const key = `${charId}/${state}_0`;
      if (this.cache.has(key)) return;

      // Extract from already-loaded atlas
      if (atlas && this.atlases.has(charId)) {
        const img = this.atlases.get(charId);
        const row = atlas.rows[state];
        if (row === undefined) return;
        const fw = atlas.frameWidth, fh = atlas.frameHeight;
        const def = animations[state];
        if (!def) return;
        for (let i = 0; i < def.frames; i++) {
          const k = `${charId}/${state}_${i}`;
          if (this.cache.has(k)) continue;
          const frame = document.createElement('canvas');
          frame.width = fw; frame.height = fh;
          const fctx = frame.getContext('2d');
          fctx.drawImage(img, i * fw, row * fh, fw, fh, 0, 0, fw, fh);
          this.cache.set(k, frame);
        }
        return;
      }

      // Fallback: individual PNGs
      const def = animations[state];
      if (!def) return;
      const promises = [];
      for (let i = 0; i < def.frames; i++) {
        const k = `${charId}/${state}_${i}`;
        if (this.cache.has(k)) continue;
        const img = new Image();
        img.src = chrome.runtime.getURL(`assets/characters/${charId}/${state}_${i}.png`);
        promises.push(new Promise(r => { img.onload = r; img.onerror = r; }));
        this.cache.set(k, img);
      }
      await Promise.all(promises);
    }

    get(charId, state, frame) {
      return this.cache.get(`${charId}/${state}_${frame}`);
    }

    has(charId) {
      return this.charIds.has(charId);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // ANIMATION STATE MACHINE
  // ═══════════════════════════════════════════════════════════════════
  class AnimationStateMachine {
    constructor(definition) {
      this.def = definition;
      this.currentState = definition.behaviors.primary;
      this.currentFrame = 0;
      this.lastFrameTime = 0;
      this.phase = 'primary';
      this.sequenceQueue = [];
      this.edgeTimeout = null;
      this._needsTurn = false;
    }

    tick(timestamp, context) {
      const animDef = this.def.animations[this.currentState];
      if (!animDef) return { state: this.currentState, frame: 0, phase: this.phase, done: true };

      if (timestamp - this.lastFrameTime >= animDef.frameDuration) {
        this.lastFrameTime = timestamp;
        this.currentFrame++;
        if (this.currentFrame >= animDef.frames) {
          if (animDef.loop) {
            this.currentFrame = 0;
          } else {
            this.currentFrame = animDef.frames - 1;
            this.onAnimationComplete();
          }
        }
      }

      if (context.atEdge && this.phase === 'primary') {
        this.enterEdge();
      }

      return { state: this.currentState, frame: this.currentFrame, phase: this.phase, done: this.phase === 'done' };
    }

    transition(newState, phase) {
      if (!this.def.animations[newState]) return false;
      this.currentState = newState;
      this.currentFrame = 0;
      this.lastFrameTime = 0;
      this.phase = phase;
      return true;
    }

    forceState(state) {
      if (state && this.def.animations[state]) this.transition(state, 'despawn');
      else this.phase = 'done';
    }

    onAnimationComplete() {
      if (this.phase === 'sequence' && this.sequenceQueue.length > 0) {
        this.transition(this.sequenceQueue.shift(), 'sequence');
        return;
      }
      if (this.phase === 'despawn') { this.phase = 'done'; return; }
      this.transition(this.def.behaviors.primary, 'primary');
    }

    enterEdge() {
      const beh = this.def.behaviors;
      if (!beh.onEdge || !this.def.animations[beh.onEdge]) {
        this.resolveAfterEdge();
        return;
      }
      this.transition(beh.onEdge, 'edge');
      const range = beh.onEdgeDuration;
      const dur = Array.isArray(range) ? range[0] + Math.random() * (range[1] - range[0]) : (range || 2000);
      this.edgeTimeout = setTimeout(() => this.resolveAfterEdge(), dur);
    }

    resolveAfterEdge() {
      const beh = this.def.behaviors;
      let action = beh.afterEdge || 'despawn';
      if (beh.afterEdgeChain) {
        const roll = Math.random();
        let cum = 0;
        for (const [act, w] of Object.entries(beh.afterEdgeChain)) {
          cum += w;
          if (roll <= cum) { action = act; break; }
        }
      }
      if (action === 'despawn') {
        if (beh.onDespawn && this.def.animations[beh.onDespawn]) this.transition(beh.onDespawn, 'despawn');
        else this.phase = 'done';
      } else if (action === 'turn') {
        this.transition(beh.primary, 'primary');
        this._needsTurn = true;
      } else {
        this.transition(beh.primary, 'primary');
        this._needsTurn = true;
      }
    }

    destroy() { if (this.edgeTimeout) clearTimeout(this.edgeTimeout); }
  }

  // ═══════════════════════════════════════════════════════════════════
  // KEYBOARD CONTROLLER
  // ═══════════════════════════════════════════════════════════════════
  class KeyboardController {
    constructor(character) {
      this.char = character;
      this.keys = {};
      this.active = false;
      this._kd = (e) => this.onKeyDown(e);
      this._ku = (e) => this.onKeyUp(e);
    }

    activate() {
      this.active = true;
      document.addEventListener('keydown', this._kd, true);
      document.addEventListener('keyup', this._ku, true);
    }

    deactivate() {
      this.active = false;
      this.keys = {};
      document.removeEventListener('keydown', this._kd, true);
      document.removeEventListener('keyup', this._ku, true);
    }

    onKeyDown(e) {
      const gameKeys = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','w','a','s','d',' '];
      if (gameKeys.includes(e.key)) { e.preventDefault(); e.stopPropagation(); }
      this.keys[e.key] = true;
    }

    onKeyUp(e) { this.keys[e.key] = false; }

    tick() {
      if (!this.active) return;
      const c = this.char;
      const phys = c.def.physics;
      const speed = phys.baseSpeed * c.settings.speed;
      const runSpeed = (phys.runSpeed || speed * 2) * c.settings.speed;
      const isRun = this.keys['Shift'];
      const sm = c.stateMachine;

      if (sm.phase === 'action') return;

      // Jump
      if ((this.keys['ArrowUp'] || this.keys['w'] || this.keys[' ']) && c.grounded) {
        c.velocityY = phys.jumpVelocity || -8;
        c.grounded = false;
        if (c.def.animations.jump) sm.transition('jump', 'action');
      }

      // Crouch
      if ((this.keys['ArrowDown'] || this.keys['s']) && c.grounded) {
        if (c.def.animations.crouch) { sm.transition('crouch', 'action'); c.velocityX = 0; return; }
      }

      // Movement
      let moving = false;
      if (this.keys['ArrowLeft'] || this.keys['a']) {
        c.velocityX = -(isRun ? runSpeed : speed);
        c.direction = -1;
        moving = true;
      } else if (this.keys['ArrowRight'] || this.keys['d']) {
        c.velocityX = (isRun ? runSpeed : speed);
        c.direction = 1;
        moving = true;
      } else {
        c.velocityX = 0;
      }

      // Animation state
      if (moving && c.grounded) {
        const moveAnim = isRun && c.def.animations.run ? 'run' : (c.def.animations.walk ? 'walk' : c.def.behaviors.primary);
        if (sm.currentState !== moveAnim || sm.phase !== 'primary') sm.transition(moveAnim, 'primary');
      } else if (!moving && c.grounded && sm.phase === 'primary') {
        const idleAnim = c.def.animations.idle ? 'idle' : (c.def.animations.idle_side || c.def.behaviors.primary);
        const idleKey = typeof idleAnim === 'string' ? idleAnim : c.def.behaviors.primary;
        if (sm.currentState !== idleKey) sm.transition(idleKey, 'primary');
      }
    }
  }


  // ═══════════════════════════════════════════════════════════════════
  // CHARACTER OBJECT
  // ═══════════════════════════════════════════════════════════════════
  class CharacterObject {
    constructor(definition, userSettings) {
      this.id = definition.id;
      this.def = definition;
      this.settings = { ...definition.defaults, ...userSettings };
      this.x = 0; this.y = 0;
      this.direction = 1;
      this.grounded = true;
      this.velocityX = 0; this.velocityY = 0;
      this.stateMachine = new AnimationStateMachine(definition);
      this.el = null;
      this.alive = true;
      this.spawnTime = 0;
      this.leader = null;
      this.keyboardController = null;
      this.dragging = false;
      this.thrown = false;
      this.meetCooldown = 0;

      // Platform state (only active after drag-place)
      this.platform = null;        // { el, rect } or null = viewport floor
      this.platformCheck = 0;      // counter for periodic rect refresh
      this.wasPlaced = false;      // true if character was drag-released (not spawned)

      // AI wandering state
      this.aiAction = 'walk';   // start walking in from the edge
      this.aiStepsLeft = 300;   // walk in for ~5 seconds
      this.aiCooldown = 0;
      this.enteredViewport = false;
    }

    tick(timestamp, world) {
      if (!this.alive) return;
      if (!this.spawnTime) this.spawnTime = timestamp;

      if (this.dragging) {
        // Hold grab animation — don't tick state machine (prevents it from completing)
        const grabAnim = this.def.animations.jump ? 'jump' : (this.def.animations.crouch ? 'crouch' : 'idle');
        const frame = Math.floor((timestamp / 150) % (this.def.animations[grabAnim]?.frames || 1));
        this.render({ state: grabAnim, frame, phase: 'action', done: false });
        return;
      }

      if (this.thrown) {
        this.applyPhysics();
        // Hold air animation — loop it manually
        const airAnim = this.def.animations.crouch ? 'crouch' : (this.def.animations.jump ? 'jump' : 'idle');
        const frame = Math.floor((timestamp / 120) % (this.def.animations[airAnim]?.frames || 1));
        this.render({ state: airAnim, frame, phase: 'action', done: false });
        return;
      }

      // Keyboard overrides AI
      if (this.keyboardController?.active) {
        this.keyboardController.tick();
      } else {
        this.runBehavior(timestamp, world);
      }

      this.applyPhysics();

      // Keyboard-controlled characters stay on screen
      if (this.keyboardController?.active) {
        this.x = Math.max(0, Math.min(window.innerWidth - this.def.display.frameWidth, this.x));
      }

      const animResult = this.stateMachine.tick(timestamp, {
        atEdge: this.isAtEdge(),
        grounded: this.grounded,
        direction: this.direction,
      });

      if (this.stateMachine._needsTurn) {
        this.direction *= -1;
        this.stateMachine._needsTurn = false;
      }

      if (animResult.done) { this.alive = false; return; }
      this.render(animResult);

      if (this.meetCooldown > 0) this.meetCooldown--;

      const lifetime = this.def.behaviors.lifetime;
      if (lifetime && (timestamp - this.spawnTime) > lifetime) {
        this.stateMachine.forceState(this.def.behaviors.onDespawn || null);
      }
    }

    runBehavior(timestamp, world) {
      const anims = this.def.animations;
      const phys = this.def.physics;
      const speed = phys.baseSpeed * this.settings.speed;
      const sm = this.stateMachine;

      if (this.leader) {
        if (!this.leader.alive) this.leader = null;
        else this.direction = this.leader.direction;
      }

      // If in a non-looping action (jump, attack, etc), wait for it to finish
      if (sm.phase === 'action' || sm.phase === 'despawn') {
        this.velocityX = 0;
        return;
      }

      // Countdown current action
      if (this.aiStepsLeft > 0) {
        this.aiStepsLeft--;
        // Keep moving during walk/run
        if (this.aiAction === 'walk') {
          this.velocityX = speed * this.direction;
        } else if (this.aiAction === 'run') {
          const rs = (phys.runSpeed || speed * 2) * this.settings.speed;
          this.velocityX = rs * this.direction;
        } else {
          this.velocityX = 0;
        }
        return;
      }

      // Cooldown between actions
      if (this.aiCooldown > 0) {
        this.aiCooldown--;
        this.velocityX = 0;
        return;
      }

      // Pick a new random action
      this.pickRandomAction();
    }

    pickRandomAction() {
      const anims = this.def.animations;
      const sm = this.stateMachine;
      const roll = Math.random();

      if (roll < 0.40) {
        // Idle — pause for 2-5 seconds (~120-300 frames at 60fps)
        this.aiAction = 'idle';
        this.aiStepsLeft = 120 + Math.floor(Math.random() * 180);
        // Maybe flip direction while idling
        if (Math.random() < 0.5) this.direction *= -1;
        const idleAnim = anims.idle ? 'idle' : (anims.idle_side ? 'idle_side' : null);
        if (idleAnim) sm.transition(idleAnim, 'primary');

      } else if (roll < 0.80 && anims.walk) {
        // Walk for 3-8 seconds (~180-480 frames)
        this.aiAction = 'walk';
        this.aiStepsLeft = 180 + Math.floor(Math.random() * 300);
        if (Math.random() < 0.3) this.direction *= -1;
        sm.transition('walk', 'primary');

      } else if (anims.run) {
        // Run for 2-5 seconds (~120-300 frames)
        this.aiAction = 'run';
        this.aiStepsLeft = 120 + Math.floor(Math.random() * 180);
        if (Math.random() < 0.3) this.direction *= -1;
        sm.transition('run', 'primary');

      } else {
        // Fallback: walk
        this.aiAction = 'walk';
        this.aiStepsLeft = 180 + Math.floor(Math.random() * 300);
        if (Math.random() < 0.3) this.direction *= -1;
        if (anims.walk) sm.transition('walk', 'primary');
      }

      this.velocityX = 0;
    }

    findPlatformBelow() {
      // Scan for a solid page element below the character's feet
      const feetX = this.x + this.def.display.frameWidth / 2;
      const feetY = this.y + this.def.display.frameHeight;
      const overlay = this.el?.parentElement;

      // Hide overlay temporarily so elementsFromPoint sees page elements
      if (overlay) overlay.style.display = 'none';
      const elements = document.elementsFromPoint(feetX, feetY);
      if (overlay) overlay.style.display = '';

      for (const el of elements) {
        if (el === document.body || el === document.documentElement) continue;
        const rect = el.getBoundingClientRect();
        // Must be wide enough to stand on
        if (rect.width < 50) continue;
        if (rect.height < 10) continue;
        // Must be visible
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (parseFloat(style.opacity) < 0.1) continue;
        // Must be a solid-looking element
        const tag = el.tagName.toLowerCase();
        const isSolid = ['img', 'button', 'input', 'textarea', 'select', 'video', 'iframe',
                         'nav', 'header', 'footer', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
                         'table', 'th', 'td', 'li', 'p', 'div', 'section', 'article', 'aside'].includes(tag);
        if (!isSolid) continue;
        // Check it has some visual presence (background, border, or is media)
        const hasBg = style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent';
        const hasBorder = parseFloat(style.borderTopWidth) > 0 || parseFloat(style.borderBottomWidth) > 0;
        const isMedia = ['img', 'video', 'iframe', 'canvas', 'svg'].includes(tag);
        const isInteractive = ['button', 'input', 'textarea', 'select', 'a', 'nav', 'header', 'footer'].includes(tag);
        if (!hasBg && !hasBorder && !isMedia && !isInteractive) continue;
        // Character feet must be near the top of the element (within 30px)
        if (Math.abs(feetY - rect.top) > 30) continue;

        return { el, rect: { left: rect.left, right: rect.right, top: rect.top, width: rect.width } };
      }
      return null;
    }

    refreshPlatform() {
      if (!this.platform) return;
      const rect = this.platform.el.getBoundingClientRect();
      this.platform.rect = { left: rect.left, right: rect.right, top: rect.top, width: rect.width };
    }

    landOnSurface(surfaceY) {
      this.y = surfaceY - this.def.display.frameHeight;
      this.velocityX = 0;
      this.velocityY = 0;
      this.grounded = true;
      this.thrown = false;
      this.wasPlaced = true;
      this.aiStepsLeft = 0;
      this.aiCooldown = 60;
      const idleAnim = this.def.animations.idle ? 'idle' : 'idle_side';
      if (this.def.animations[idleAnim]) this.stateMachine.transition(idleAnim, 'primary');
    }

    applyPhysics() {
      this.x += this.velocityX;
      this.y += this.velocityY;

      const h = this.def.display.frameHeight;
      const w = this.def.display.frameWidth;
      const viewportGround = window.innerHeight - h - (this.def.display.groundOffset || 0);

      // Gravity when not grounded
      if (this.thrown || !this.grounded) {
        this.velocityY += 0.6;
      }

      // Platform walking — check if character walked off the platform edge
      if (this.platform && this.grounded && !this.thrown) {
        // Refresh platform rect periodically
        this.platformCheck++;
        if (this.platformCheck % 30 === 0) this.refreshPlatform();

        const pr = this.platform.rect;
        const charLeft = this.x;
        const charRight = this.x + w;

        // Walked off left or right edge of platform
        if (charRight < pr.left || charLeft > pr.right) {
          this.platform = null;
          this.grounded = false;
          this.wasPlaced = false; // falling off = back to normal floor behavior
        }
      }

      // Falling — check for platform landing (only if was drag-placed)
      if ((this.thrown || !this.grounded) && this.velocityY > 0) {
        // Check for platform below
        const plat = this.findPlatformBelow();
        if (plat) {
          const surfaceY = plat.rect.top;
          const feetY = this.y + h;
          if (feetY >= surfaceY && feetY <= surfaceY + 20) {
            this.platform = plat;
            this.platformCheck = 0;
            this.landOnSurface(surfaceY);
            return;
          }
        }
      }

      // Viewport ground collision
      if (this.y >= viewportGround) {
        this.y = viewportGround;
        this.grounded = true;
        this.platform = null;

        if (this.thrown) {
          if (Math.abs(this.velocityY) > 3) {
            this.velocityY *= -0.3;
            this.velocityX *= 0.7;
            this.grounded = false;
          } else {
            this.landOnSurface(window.innerHeight);
          }
        } else {
          this.velocityY = 0;
        }
      }

      // Wall bounce (when thrown)
      if (this.thrown || !this.grounded) {
        if (this.x < 0) {
          this.x = 0;
          this.velocityX = Math.abs(this.velocityX) * 0.6;
          this.direction = 1;
        }
        if (this.x > window.innerWidth - w) {
          this.x = window.innerWidth - w;
          this.velocityX = -Math.abs(this.velocityX) * 0.6;
          this.direction = -1;
        }
      }

      // Ceiling bounce
      if (this.y < 0) {
        this.y = 0;
        this.velocityY = Math.abs(this.velocityY) * 0.4;
      }
    }

    isAtEdge() {
      if (this.keyboardController?.active) return false;
      // Don't clamp until character has entered the viewport at least once
      if (!this.enteredViewport) {
        const w = this.def.display.frameWidth;
        if (this.x >= 0 && this.x <= window.innerWidth - w) {
          this.enteredViewport = true;
        }
        return false;
      }

      // If on a platform, clamp to platform edges — walk right to the edge
      if (this.platform && this.grounded) {
        const pr = this.platform.rect;
        const w = this.def.display.frameWidth;
        const margin = w * 0.3; // allow feet to hang over a bit
        if (this.x + margin < pr.left) { this.x = pr.left - margin; this.direction = 1; }
        if (this.x + w - margin > pr.right) { this.x = pr.right - w + margin; this.direction = -1; }
        return false;
      }

      // Viewport walls
      const w = this.def.display.frameWidth;
      if (this.x < 0) { this.x = 0; this.direction = 1; }
      if (this.x > window.innerWidth - w) { this.x = window.innerWidth - w; this.direction = -1; }
      return false;
    }

    render(animResult) {
      if (!this.el) return;
      const img = imageCache.get(this.id, animResult.state, animResult.frame);
      if (!img) {
        imageCache.ensureState(this.id, this.def.animations, animResult.state, this.def.atlas);
        return;
      }
      const canvas = this.el;
      const ctx = canvas._ctx;
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const sx = this.direction === 1 ? -1 : 1;
      canvas.style.transform = `translate(${this.x}px, ${this.y}px) scaleX(${sx})`;
    }

    onClick() {
      const r = this.def.interactions?.onClick;
      if (r && this.def.animations[r]) { this.stateMachine.transition(r, 'action'); this.velocityX = 0; }
    }

    onDoubleClick() {
      const r = this.def.interactions?.onDoubleClick;
      if (r && this.def.animations[r]) { this.stateMachine.transition(r, 'action'); this.velocityX = 0; }
    }

    onMeet(other) {
      if (this.meetCooldown > 0) return;
      const rule = this.def.interactions?.onMeet?.[other.def.category];
      if (!rule) return;
      if (this.def.animations[rule.playAnim]) {
        this.stateMachine.transition(rule.playAnim, 'action');
        if (rule.stop) this.velocityX = 0;
        this.meetCooldown = (rule.duration || 3000) / 16;
      }
    }

    destroy() {
      this.alive = false;
      this.stateMachine.destroy();
      this.keyboardController?.deactivate();
      this._nameTag?.remove();
      this.el?.remove();
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // WORLD MANAGER
  // ═══════════════════════════════════════════════════════════════════
  class WorldManager {
    constructor(imageCache, overlay) {
      this.characters = [];
      this.definitions = new Map();
      this.imageCache = imageCache;
      this.overlay = overlay;
      this.settings = { enabled: true };
      this.charSettings = {};
      this.categoryToggles = {};
      this.paused = false;
      this.controlledChar = null;
      this._pendingSpawns = [];
    }

    async loadDefinitions() {
      try {
        const manifest = await fetch(chrome.runtime.getURL('assets/characters/manifest.json')).then(r => r.json());
        this._manifestIds = manifest.characters;
        const results = await Promise.all(
          manifest.characters.map(id =>
            fetch(chrome.runtime.getURL(`assets/characters/${id}/character.json`)).then(r => r.json()).catch(() => null)
          )
        );
        for (let i = 0; i < manifest.characters.length; i++) {
          if (results[i]) this.definitions.set(manifest.characters[i], results[i]);
        }
      } catch (e) {
        console.warn('[Unicorn] Failed to load definitions:', e);
      }

      // Load custom characters from storage
      try {
        const { custom_chars } = await chrome.storage.local.get('custom_chars');
        if (custom_chars) {
          const loadPromises = [];
          for (const [id, data] of Object.entries(custom_chars)) {
            this.definitions.set(id, data.definition);
            for (const [key, dataUrl] of Object.entries(data.frames)) {
              const img = new Image();
              loadPromises.push(new Promise(r => { img.onload = r; img.onerror = r; }));
              img.src = dataUrl;
              this.imageCache.cache.set(`${id}/${key}`, img);
            }
          }
          await Promise.all(loadPromises);
        }
      } catch (e) { /* no custom chars */ }
    }

    async ensureDefinition(charId) {
      if (this.definitions.has(charId)) return this.definitions.get(charId);
      try {
        const def = await fetch(chrome.runtime.getURL(`assets/characters/${charId}/character.json`)).then(r => r.json());
        this.definitions.set(charId, def);
        return def;
      } catch (e) { return null; }
    }

    getSpawnPool() {
      return [...this.definitions.values()].filter(def => {
        // Check category toggle — only free_girls on by default, everything else off
        const catOn = (def.category in this.categoryToggles)
          ? this.categoryToggles[def.category]
          : (def.category === 'free_girls');
        if (!catOn) return false;
        const pref = this.charSettings[def.id];
        return pref?.enabled ?? def.defaults.enabled;
      });
    }

    async syncCharacters() {
      // Cancel any pending spawns from a previous sync
      for (const t of this._pendingSpawns) clearTimeout(t);
      this._pendingSpawns = [];

      const pool = this.getSpawnPool();
      const poolIds = new Set(pool.map(d => d.id));

      // Remove characters whose category/char was toggled off
      for (let i = this.characters.length - 1; i >= 0; i--) {
        const c = this.characters[i];
        if (c.keyboardController?.active) continue;
        if (!poolIds.has(c.id)) {
          c.destroy();
          this.characters.splice(i, 1);
        }
      }

      // Spawn missing characters with random staggered delays
      const activeIds = new Set(this.characters.map(c => c.id));
      const toSpawn = pool.filter(def => !activeIds.has(def.id));

      for (const def of toSpawn) {
        const delay = 1000 + Math.floor(Math.random() * 3000); // 1-4 seconds apart
        const t = setTimeout(() => {
          // Guard against duplicates: re-check before spawning
          if (!this.characters.some(c => c.id === def.id)) {
            this.spawnCharacter(def);
          }
        }, delay);
        this._pendingSpawns.push(t);
      }
    }

    async spawnCharacter(def, options = {}) {
      if (!this.imageCache.has(def.id)) {
        // Preload only core AI states; action states load on-demand
        const primary = def.behaviors?.primary || 'walk';
        const coreStates = [...new Set([primary, 'idle', 'walk', 'run'])].filter(s => def.animations[s]);
        await this.imageCache.preloadCharacter(def.id, def.animations, coreStates, def.atlas);
      }

      const userSettings = this.charSettings[def.id] || {};
      const char = new CharacterObject(def, userSettings);

      if (options.x !== undefined) {
        char.x = options.x;
      } else {
        // Spawn from left or right edge
        const dir = Math.random() < 0.5 ? 1 : -1;
        char.direction = dir;
        char.x = dir === 1 ? -def.display.frameWidth : window.innerWidth;
      }
      if (options.direction) char.direction = options.direction;
      char.y = options.y ?? (window.innerHeight - def.display.frameHeight - (def.display.groundOffset || 0));

      char.el = this.createCharacterElement(def);
      this.overlay.appendChild(char.el);
      this.characters.push(char);
      this.setupInteractions(char);

      return char;
    }


    createCharacterElement(def) {
      const el = document.createElement('canvas');
      el.width = def.display.frameWidth;
      el.height = def.display.frameHeight;
      const ctx = el.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      el._ctx = ctx;
      el.style.cssText = `
        position: absolute; left: 0; top: 0;
        image-rendering: pixelated; image-rendering: crisp-edges;
        pointer-events: auto;
        opacity: ${def.display.opacity ?? 1};
        cursor: grab;
        will-change: transform;
      `;
      if (def.display.shadow) el.style.filter = 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))';
      return el;
    }

    setupInteractions(char) {
      const def = char.def;

      // All characters are grabbable
      char.el.addEventListener('mousedown', (e) => {
        e.preventDefault(); e.stopPropagation();
        char.dragging = true;
        char.thrown = false;
        char.velocityX = 0; char.velocityY = 0;
        char.aiStepsLeft = 0; char.aiCooldown = 0;
        char.platform = null;
        char._dragOffX = e.clientX - char.x;
        char._dragOffY = e.clientY - char.y;
        char._dragHistory = [];
        char.el.style.cursor = 'grabbing';
        zoomCamera.stop();
        // Picked up — use jump animation
        const grabAnim = def.animations.jump ? 'jump' : (def.animations.crouch ? 'crouch' : 'idle');
        char.stateMachine.transition(grabAnim, 'action');
      });

      // Click/double-click still work
      if (def.interactions?.clickable) {
        char.el.addEventListener('click', (e) => { e.stopPropagation(); char.onClick(); });
        char.el.addEventListener('dblclick', (e) => { e.stopPropagation(); char.onDoubleClick(); });
      }

      // Hover-to-zoom: 5 seconds of hovering without interaction triggers camera follow
      let hoverTimer = null;
      char.el.addEventListener('mouseenter', () => {
        hoverTimer = setTimeout(() => {
          if (!char.dragging && !char.thrown) {
            zoomCamera.follow(char);
          }
        }, 5000);
      });
      char.el.addEventListener('mouseleave', () => {
        if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
      });
      char.el.addEventListener('mousedown', () => {
        if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
        zoomCamera.stop();
      });
    }

    checkMeetings() {
      for (let i = 0; i < this.characters.length; i++) {
        for (let j = i + 1; j < this.characters.length; j++) {
          const a = this.characters[i], b = this.characters[j];
          if (a.meetCooldown > 0 || b.meetCooldown > 0) continue;
          const dist = Math.abs(a.x - b.x);
          if (dist < 80) {
            a.onMeet(b);
            b.onMeet(a);
          }
        }
      }
    }


    tick(timestamp) {
      if (this.paused) return;
      for (let i = this.characters.length - 1; i >= 0; i--) {
        const char = this.characters[i];
        char.tick(timestamp, this);
        if (!char.alive) {
          if (this.controlledChar === char) this.releaseControl();
          char.destroy();
          this.characters.splice(i, 1);
        }
      }
      this.checkMeetings();
      // Update name tag position
      if (this.controlledChar?._nameTag) {
        const c = this.controlledChar;
        c._nameTag.style.transform = `translate(${c.x + c.def.display.frameWidth / 2}px, ${c.y - 18}px) translateX(-50%)`;
      }
    }

    attachControl(char) {
      this.releaseControl();
      char.keyboardController = new KeyboardController(char);
      char.keyboardController.activate();
      this.controlledChar = char;

      // Visual indicator: glow + name tag
      char.el.style.filter = 'drop-shadow(0 0 6px #e94560) drop-shadow(0 0 12px rgba(233,69,96,0.4))';
      const tag = document.createElement('div');
      tag.className = 'unicorn-nametag';
      tag.textContent = char.def.name;
      tag.style.cssText = `
        position: absolute; left: 0; top: 0;
        pointer-events: none; white-space: nowrap;
        font-family: sans-serif; font-size: 11px; font-weight: 700;
        color: #fff; background: rgba(233,69,96,0.85);
        padding: 2px 8px; border-radius: 4px;
        transform: translate(${char.x + char.def.display.frameWidth / 2}px, ${char.y - 18}px) translateX(-50%);
        z-index: 1;
      `;
      this.overlay.appendChild(tag);
      char._nameTag = tag;
    }

    releaseControl() {
      if (!this.controlledChar) return;
      const c = this.controlledChar;
      c.keyboardController?.deactivate();
      c.keyboardController = null;
      c.el.style.filter = c.def.display.shadow ? 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))' : '';
      if (c._nameTag) { c._nameTag.remove(); c._nameTag = null; }
      this.controlledChar = null;
    }

    cycleControl(direction = 1) {
      if (this.characters.length === 0) return;
      const currentIdx = this.controlledChar
        ? this.characters.indexOf(this.controlledChar)
        : -1;
      const nextIdx = (currentIdx + direction + this.characters.length) % this.characters.length;
      this.attachControl(this.characters[nextIdx]);
    }

    async spawnControlled(charId) {
      this.releaseControl();
      const def = await this.ensureDefinition(charId);
      if (!def) return;
      await this.imageCache.preloadCharacter(def.id, def.animations, null, def.atlas);
      const char = await this.spawnCharacter(def, {
        x: window.innerWidth / 2 - def.display.frameWidth / 2,
        direction: 1
      });
      this.attachControl(char);
    }

    pause() { this.paused = true; }
    resume() { this.paused = false; }
    destroy() {
      this.pause();
      for (const t of this._pendingSpawns) clearTimeout(t);
      this._pendingSpawns = [];
      for (const c of this.characters) c.destroy();
      this.characters = [];
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // ZOOM CAMERA — hover 5s to follow a character
  // ═══════════════════════════════════════════════════════════════════
  const zoomCamera = {
    active: false,
    target: null,
    zoomLevel: 2.5,
    animFrame: null,

    follow(char) {
      this.active = true;
      this.target = char;
      overlay.style.transition = 'transform 0.6s ease';
      this.update();

      // Exit on meaningful mouse movement, click, or scroll
      let startX = null, startY = null;
      const moveHandler = (e) => {
        if (startX === null) { startX = e.clientX; startY = e.clientY; return; }
        const dist = Math.abs(e.clientX - startX) + Math.abs(e.clientY - startY);
        if (dist > 30) { cleanup(); }
      };
      const clickHandler = () => { cleanup(); };
      const cleanup = () => {
        this.stop();
        document.removeEventListener('mousemove', moveHandler);
        document.removeEventListener('mousedown', clickHandler);
        document.removeEventListener('wheel', clickHandler);
      };
      setTimeout(() => {
        document.addEventListener('mousemove', moveHandler);
        document.addEventListener('mousedown', clickHandler, { once: true });
        document.addEventListener('wheel', clickHandler, { once: true });
      }, 300);
    },

    update() {
      if (!this.active || !this.target?.alive) { this.stop(); return; }

      const c = this.target;
      const cx = c.x + c.def.display.frameWidth / 2;
      const cy = c.y + c.def.display.frameHeight / 2;
      const vw = window.innerWidth / 2;
      const vh = window.innerHeight / 2;
      const z = this.zoomLevel;

      const tx = vw - cx * z;
      const ty = vh - cy * z;

      overlay.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
      overlay.style.transformOrigin = '0 0';

      this.animFrame = requestAnimationFrame(() => this.update());
    },

    stop() {
      this.active = false;
      this.target = null;
      if (this.animFrame) cancelAnimationFrame(this.animFrame);
      overlay.style.transition = 'transform 0.4s ease';
      overlay.style.transform = '';
      setTimeout(() => { overlay.style.transition = ''; }, 400);
    }
  };

  // ═══════════════════════════════════════════════════════════════════
  // GRAB & THROW SYSTEM
  // ═══════════════════════════════════════════════════════════════════
  let dragTarget = null;

  document.addEventListener('mousemove', (e) => {
    if (!dragTarget) {
      for (const c of world.characters) {
        if (c.dragging) { dragTarget = c; break; }
      }
    }
    if (dragTarget?.dragging) {
      const newX = e.clientX - (dragTarget._dragOffX || 0);
      const newY = e.clientY - (dragTarget._dragOffY || 0);

      // Track direction for sprite facing
      const dx = newX - dragTarget.x;
      if (Math.abs(dx) > 2) {
        dragTarget.direction = dx > 0 ? 1 : -1;
      }

      dragTarget.x = newX;
      dragTarget.y = newY;

      // Store position history for throw velocity (last 5 positions)
      const now = performance.now();
      dragTarget._dragHistory.push({ x: e.clientX, y: e.clientY, t: now });
      if (dragTarget._dragHistory.length > 5) dragTarget._dragHistory.shift();
    }
  });

  document.addEventListener('mouseup', () => {
    if (dragTarget?.dragging) {
      const c = dragTarget;
      c.dragging = false;
      c.el.style.cursor = 'grab';

      // Calculate throw velocity from drag history
      const hist = c._dragHistory;
      if (hist && hist.length >= 2) {
        const first = hist[0];
        const last = hist[hist.length - 1];
        const dt = (last.t - first.t) / 1000; // seconds
        if (dt > 0.01) {
          const throwPower = 0.4;
          c.velocityX = ((last.x - first.x) / dt) * throwPower / 60; // per-frame velocity
          c.velocityY = ((last.y - first.y) / dt) * throwPower / 60;
          // Cap velocity
          c.velocityX = Math.max(-25, Math.min(25, c.velocityX));
          c.velocityY = Math.max(-25, Math.min(25, c.velocityY));
        }
      }

      c.thrown = true;
      c.grounded = false;
      c._dragHistory = [];
      // In-air animation — crouch/fall
      const airAnim = c.def.animations.crouch ? 'crouch' :
                       c.def.animations.jump ? 'jump' : null;
      if (airAnim) c.stateMachine.transition(airAnim, 'action');
      dragTarget = null;
    }
  });

  // ═══════════════════════════════════════════════════════════════════
  // INITIALIZE
  // ═══════════════════════════════════════════════════════════════════
  const overlay = document.createElement('div');
  overlay.id = 'unicorn-overlay';
  document.body.appendChild(overlay);

  const imageCache = new ImageCache();
  const world = new WorldManager(imageCache, overlay);

  // Load settings
  try {
    const stored = await chrome.storage.sync.get(null);
    if (stored.global) world.settings = { ...world.settings, ...stored.global };
    if (stored.characters) world.charSettings = stored.characters;
    // Category toggles — only free_girls on by default
    const DEFAULT_CAT = { free_girls: true };
    const savedCat = stored.categoryToggles || {};
    // For any category NOT in savedCat, default is false (except free_girls)
    world.categoryToggles = savedCat;
    world.categoryDefaults = DEFAULT_CAT;
  } catch (e) { /* defaults */ }

  // Settings changes
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    if (changes.global) {
      world.settings = { ...world.settings, ...changes.global.newValue };
      if (!world.settings.enabled) world.destroy();
      else if (world.paused) world.resume();
    }
    if (changes.characters) {
      world.charSettings = changes.characters.newValue || {};
      world.syncCharacters();
    }
    if (changes.categoryToggles) {
      world.categoryToggles = changes.categoryToggles.newValue || {};
      world.syncCharacters();
    }
  });

  // Messages from popup
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'spawnControlled') world.spawnControlled(msg.charId);
    if (msg.type === 'releaseControlled') {
      world.releaseControl();
    }
  });

  // Keyboard shortcuts: Ctrl+Q toggle control, Tab cycle characters
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 'q') {
      e.preventDefault();
      if (world.controlledChar) {
        world.releaseControl();
      } else if (world.characters.length > 0) {
        world.attachControl(world.characters[0]);
      }
    }
    if (e.key === 'Tab' && world.controlledChar) {
      e.preventDefault();
      world.cycleControl(e.shiftKey ? -1 : 1);
    }
  }, true);

  // Load and start
  await world.loadDefinitions();
  if (!world.settings.enabled) return;

  await world.syncCharacters();

  let rafId = null;
  function tick(timestamp) {
    world.tick(timestamp);
    rafId = requestAnimationFrame(tick);
  }
  function startLoop() { if (!rafId) rafId = requestAnimationFrame(tick); }
  function stopLoop() { if (rafId) { cancelAnimationFrame(rafId); rafId = null; } }

  startLoop();

  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) {
      stopLoop();
      world.pause();
    } else {
      try {
        const stored = await chrome.storage.sync.get(null);
        if (stored.global) world.settings = { ...world.settings, ...stored.global };
        if (stored.characters) world.charSettings = stored.characters;
        const DEFAULT_CAT = { free_girls: true };
        world.categoryToggles = { ...DEFAULT_CAT, ...(stored.categoryToggles || {}) };
      } catch (e) { /* use existing */ }
      world.resume();
      startLoop();
      await world.syncCharacters();
    }
  });

  window.addEventListener('resize', () => {
    for (const c of world.characters) {
      const gy = window.innerHeight - c.def.display.frameHeight - (c.def.display.groundOffset || 0);
      if (c.y > gy) c.y = gy;
    }
  });

})();
