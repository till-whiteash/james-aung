(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- Reveals, once, as each part enters ----------------------------
  const targets = document.querySelectorAll('[data-reveal], [data-shutter]');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.05 });
    targets.forEach((el) => io.observe(el));
  } else {
    targets.forEach((el) => el.classList.add('is-in'));
  }

  // ---- Hero strip: the frame nearest the centre is lit ----------------
  const strip = document.querySelector('.strip');
  if (strip) {
    const frames = [...strip.querySelectorAll('.frame')];
    let queued = false;
    const light = () => {
      queued = false;
      const mid = strip.getBoundingClientRect().left + strip.clientWidth / 2;
      let best = null, bestD = Infinity;
      for (const f of frames) {
        const r = f.getBoundingClientRect();
        const d = Math.abs(r.left + r.width / 2 - mid);
        if (d < bestD) { bestD = d; best = f; }
      }
      frames.forEach((f) => f.classList.toggle('is-lit', f === best));
      const cap = document.getElementById('strip-caption');
      if (cap && best) cap.textContent = best.dataset.caption;
    };
    const start = () => {
      const f = frames[2];
      if (f) strip.scrollLeft = f.offsetLeft + f.offsetWidth / 2 - strip.clientWidth / 2;
      light();
    };
    strip.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(light); } }, { passive: true });
    addEventListener('resize', light);
    frames.forEach((f) => f.addEventListener('click', () => {
      strip.scrollTo({ left: f.offsetLeft + f.offsetWidth / 2 - strip.clientWidth / 2, behavior: reduce ? 'auto' : 'smooth' });
    }));
    // Drag with the mouse; touch and trackpads already scroll natively.
    let drag = null;
    strip.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      drag = { x: e.clientX, left: strip.scrollLeft, moved: false };
      strip.style.scrollSnapType = 'none';
    });
    addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 4) drag.moved = true;
      strip.scrollLeft = drag.left - dx;
    });
    addEventListener('pointerup', () => {
      if (!drag) return;
      strip.style.scrollSnapType = '';
      if (drag.moved) strip.addEventListener('click', (e) => e.stopPropagation(), { capture: true, once: true });
      drag = null;
    });
    strip.addEventListener('dragstart', (e) => e.preventDefault());
    if (document.readyState === 'complete') start(); else addEventListener('load', start);
    start();
  }

  // ---- Experience: the row in the middle of the screen opens ---------
  const rows = [...document.querySelectorAll('.exp__row')];
  if (rows.length) {
    const show = (row) => rows.forEach((r) => r.classList.toggle('is-active', r === row));
    show(rows[0]);
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) show(e.target);
      }, { rootMargin: '-40% 0px -50% 0px' });
      rows.forEach((r) => io.observe(r));
    }
    rows.forEach((r) => {
      r.addEventListener('pointerenter', () => show(r));
      r.addEventListener('focusin', () => show(r));
      r.addEventListener('click', () => show(r));
    });
  }

  // ---- Certificates: one name lit at a time --------------------------
  const names = [...document.querySelectorAll('.names span')];
  if (names.length) {
    let i = 0;
    names[0].classList.add('is-lit');
    if (!reduce) setInterval(() => {
      if (document.hidden) return;
      names[i].classList.remove('is-lit');
      i = (i + 1) % names.length;
      names[i].classList.add('is-lit');
    }, 2000);
  }

  // ---- The live pitch: the striker's plan, in miniature --------------
  const canvas = document.getElementById('pitch');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const stateEl = document.getElementById('pitch-state');
  const goalsEl = document.getElementById('pitch-goals');
  const L = 9, W = 6, GOAL_W = 2.6, R = 0.11, ROBOT_R = 0.2, PAD = 0.6;
  const FOV = (70 * Math.PI) / 180, SEE = 5.5;
  const P = { standoff: 0.55, finalStandoff: 0.3, lateralTol: 0.12, kickDist: 0.45, kickLat: 0.1,
    alignTol: 0.12, maxSpeed: 1.1, gain: 1.6, turnGain: 3, maxTurn: 2.6, search: 1.6 };

  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const robot = { x: -3, y: 0, th: 0 };
  const ball = { x: 1.5, y: 1, vx: 0, vy: 0 };
  let goals = 0, lastSeen = -1, known = { x: 0, y: 0 }, lastKick = -9, state = 'Search', resetAt = 0, t = 0;

  const toRobot = (px, py) => {
    const dx = px - robot.x, dy = py - robot.y, c = Math.cos(robot.th), s = Math.sin(robot.th);
    return { x: c * dx + s * dy, y: -s * dx + c * dy };
  };
  const dropBall = (x, y) => {
    ball.x = clamp(x ?? (Math.random() * 6 - 3), -L / 2 + 0.3, L / 2 - 0.3);
    ball.y = clamp(y ?? (Math.random() * 4 - 2), -W / 2 + 0.3, W / 2 - 0.3);
    ball.vx = ball.vy = 0; resetAt = 0;
  };

  const LABELS = { Search: 'Searching for the ball', Approach: 'Walking behind the ball', Circle: 'Circling round the ball',
    LineUp: 'Lining up with the goal', Kick: 'Kick!', Celebrate: 'Goal!' };

  const brain = () => {
    const b = toRobot(ball.x, ball.y);
    const dist = Math.hypot(b.x, b.y);
    const seen = b.x > 0 && Math.abs(Math.atan2(b.y, b.x)) < FOV / 2 && dist < SEE;
    if (seen) { lastSeen = t; known = b; }
    if (t - lastSeen > 0.4) return { s: 'Search', v: [0, 0, P.search] };
    const g = toRobot(L / 2, 0);
    const inRange = b.x > 0 && b.x < P.kickDist && Math.abs(b.y) < P.kickLat;
    const gb = Math.atan2(g.y, g.x);
    const aligned = Math.abs(gb) < P.alignTol && Math.abs(wrap(gb - Math.atan2(b.y, b.x))) < P.alignTol;
    if (inRange && aligned) {
      if (t - lastKick > 1) { lastKick = t; kick(); }
      return { s: 'Kick', v: [0, 0, 0] };
    }
    // Plan: a point behind the ball on the ball-goal line (same as geometry.hpp).
    let dx = g.x - b.x, dy = g.y - b.y; const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
    const px = -dy, py = dx;
    const along = -b.x * dx - b.y * dy, side = -b.x * px - b.y * py;
    let target, s, look = b;
    if (along < -0.15 && Math.abs(side) < P.lateralTol) { s = 'LineUp'; target = { x: b.x - dx * P.finalStandoff, y: b.y - dy * P.finalStandoff }; look = g; }
    else if (along > -0.15) { s = 'Circle'; const sg = side >= 0 ? 1 : -1; target = { x: b.x - dx * P.standoff + px * sg * P.standoff, y: b.y - dy * P.standoff + py * sg * P.standoff }; }
    else { s = 'Approach'; target = { x: b.x - dx * P.standoff, y: b.y - dy * P.standoff }; }
    let vx = target.x * P.gain, vy = target.y * P.gain; const sp = Math.hypot(vx, vy);
    if (sp > P.maxSpeed) { vx *= P.maxSpeed / sp; vy *= P.maxSpeed / sp; }
    return { s, v: [vx, vy, clamp(P.turnGain * Math.atan2(look.y, look.x), -P.maxTurn, P.maxTurn)] };
  };

  const kick = () => {
    const b = toRobot(ball.x, ball.y);
    if (b.x > 0 && b.x < ROBOT_R + R + 0.2 && Math.abs(b.y) < 0.18) {
      ball.vx = 4.2 * Math.cos(robot.th); ball.vy = 4.2 * Math.sin(robot.th);
    }
  };

  const step = (dt) => {
    t += dt;
    let cmd = { s: 'Celebrate', v: [0, 0, 0] };
    if (!resetAt) cmd = brain();
    else if (t > resetAt) dropBall();
    state = cmd.s;
    const [vx, vy, w] = cmd.v, c = Math.cos(robot.th), s = Math.sin(robot.th);
    robot.x = clamp(robot.x + (c * vx - s * vy) * dt, -L / 2 - 0.4, L / 2 + 0.4);
    robot.y = clamp(robot.y + (s * vx + c * vy) * dt, -W / 2 - 0.4, W / 2 + 0.4);
    robot.th = wrap(robot.th + w * dt);
    const sp = Math.hypot(ball.vx, ball.vy);
    if (sp > 0) { const k = Math.max(0, sp - 0.9 * dt) / sp; ball.vx *= k; ball.vy *= k; }
    ball.x += ball.vx * dt; ball.y += ball.vy * dt;
    const dx = ball.x - robot.x, dy = ball.y - robot.y, d = Math.hypot(dx, dy), touch = ROBOT_R + R;
    if (d > 1e-6 && d < touch) { ball.x = robot.x + (dx / d) * touch; ball.y = robot.y + (dy / d) * touch; }
    if (!resetAt && ball.x > L / 2 && Math.abs(ball.y) < GOAL_W / 2) {
      goals += 1; resetAt = t + 1.2; ball.vx = ball.vy = 0;
      goalsEl.textContent = goals === 1 ? '1 goal' : `${goals} goals`;
    } else if (!resetAt && (Math.abs(ball.x) > L / 2 || Math.abs(ball.y) > W / 2)) {
      resetAt = t + 0.6; ball.vx = ball.vy = 0;
    }
  };

  // ---- Drawing --------------------------------------------------------
  let scale = 1, dpr = 1;
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    scale = canvas.width / (L + 2 * PAD);
  };
  const X = (x) => (x + L / 2 + PAD) * scale;
  const Y = (y) => (W / 2 + PAD - y) * scale;
  const css = getComputedStyle(document.documentElement);
  const C = { ground: css.getPropertyValue('--surface').trim() || '#262626', ink: css.getPropertyValue('--ink').trim() || '#f1f1ef',
    lit: 'rgba(143,166,142,0.20)', line: 'rgba(241,241,239,0.22)', ball: '#ff8a1f' };

  const draw = () => {
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = C.ground; ctx.fillRect(0, 0, w, h);
    // The camera cone is the light in the room.
    ctx.save();
    ctx.beginPath(); ctx.moveTo(X(robot.x), Y(robot.y));
    ctx.arc(X(robot.x), Y(robot.y), SEE * scale, -(robot.th + FOV / 2), -(robot.th - FOV / 2));
    ctx.closePath(); ctx.fillStyle = C.lit; ctx.fill(); ctx.restore();
    // Field lines.
    ctx.strokeStyle = C.line; ctx.lineWidth = Math.max(1, 0.03 * scale);
    ctx.strokeRect(X(-L / 2), Y(W / 2), L * scale, W * scale);
    ctx.beginPath(); ctx.moveTo(X(0), Y(W / 2)); ctx.lineTo(X(0), Y(-W / 2)); ctx.stroke();
    ctx.beginPath(); ctx.arc(X(0), Y(0), 0.75 * scale, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeRect(X(L / 2), Y(GOAL_W / 2), 0.4 * scale, GOAL_W * scale);
    ctx.strokeRect(X(-L / 2 - 0.4), Y(GOAL_W / 2), 0.4 * scale, GOAL_W * scale);
    // Ball and robot.
    ctx.fillStyle = C.ball; ctx.beginPath(); ctx.arc(X(ball.x), Y(ball.y), Math.max(4 * dpr, R * scale * 1.3), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(X(robot.x), Y(robot.y), ROBOT_R * scale, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = C.ground; ctx.lineWidth = 0.06 * scale; ctx.beginPath();
    ctx.moveTo(X(robot.x), Y(robot.y));
    ctx.lineTo(X(robot.x + 0.2 * Math.cos(robot.th)), Y(robot.y + 0.2 * Math.sin(robot.th))); ctx.stroke();
    if (resetAt && state === 'Celebrate' && goals) {
      ctx.fillStyle = C.ink; ctx.font = `${Math.round(0.6 * scale)}px Archivo, sans-serif`; ctx.textAlign = 'center';
      ctx.fillText('Goal', X(0), Y(-W / 2 + 0.9));
    }
  };

  let shown = '';
  const label = () => {
    const text = LABELS[state] || state;
    if (text !== shown) { stateEl.textContent = text; shown = text; }
  };

  let visible = false, last = 0, raf = 0;
  const loop = (now) => {
    raf = 0;
    const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    step(dt / 2); step(dt / 2);   // two half-size steps keep contact stable
    draw(); label();
    if (visible && !document.hidden) raf = requestAnimationFrame(loop);
  };
  const run = () => { if (!raf && visible) { last = 0; raf = requestAnimationFrame(loop); } };

  size(); draw();
  addEventListener('resize', () => { size(); draw(); });
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; run(); }).observe(canvas);
  document.addEventListener('visibilitychange', run);

  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect();
    const fx = ((e.clientX - r.left) * dpr) / scale - L / 2 - PAD;
    const fy = W / 2 + PAD - ((e.clientY - r.top) * dpr) / scale;
    dropBall(fx, fy); draw();
  });
  document.getElementById('pitch-drop').addEventListener('click', () => { dropBall(); draw(); });
})();
