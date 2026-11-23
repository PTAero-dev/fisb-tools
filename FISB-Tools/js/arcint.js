// =========================================================
// VOR TOOLS — DME ARC INTERCEPT (lead distance to join a DME arc)
//
// Geometry (station at origin, aircraft tracking along a radial,
// turn of radius R ending exactly tangent to the arc of radius r):
//   Inbound  — the turn curves opposite to the arc, so the turn circle is
//              EXTERNALLY tangent to the arc:  |C| = r + R
//              start D = sqrt(r² + 2rR),  turn = 90° − α
//   Outbound — the turn curves the same way as the arc, so the turn circle
//              is INTERNALLY tangent:          |C| = r − R
//              start D = sqrt(r² − 2rR),  turn = 90° + α   (needs r > 2R)
//   where α = atan(R / D) is how far the roll-out point sits from the radial
//   (toward the direction of flight on the arc).
// =========================================================
const AI_KT_TO_FPS = 1.6878099;
const AI_G_FPS2 = 32.174049;
const AI_FT_PER_NM = 6076.11549;
const AI_RATE1 = 3; // deg/s

let aiMode = 'in';     // 'in' | 'out'
let aiDir = 'cw';      // direction flown on the arc
let aiTurn = 'std';    // 'std' (rate 1, max 25°) | 'rate1' | 'bank'
let _aiLast = null;

function setArcIntMode(m) {
    aiMode = m;
    const bi = document.getElementById('ai-in'), bo = document.getElementById('ai-out');
    bi.classList.toggle('active', m === 'in');
    bo.classList.toggle('active', m === 'out');
    calcArcIntercept();
}

function setArcIntDir(d) {
    aiDir = d;
    const cw = document.getElementById('ai-dir-cw'), ccw = document.getElementById('ai-dir-ccw');
    cw.classList.toggle('active', d === 'cw'); cw.classList.toggle('cw', d === 'cw');
    ccw.classList.toggle('active', d === 'ccw'); ccw.classList.toggle('ccw', d === 'ccw');
    calcArcIntercept();
}

function setArcIntTurn(t) {
    aiTurn = t;
    ['std', 'rate1', 'bank'].forEach(k => {
        const b = document.getElementById('ai-tm-' + k);
        b.classList.toggle('active', k === t);
        b.classList.toggle('c-green', k === t);
    });
    document.getElementById('ai-bank').disabled = t !== 'bank';
    calcArcIntercept();
}

// Turn radius (NM), bank (deg) and rate (deg/s) for a ground speed (kt)
function arcIntTurnPerf(gs, mode, bankDeg) {
    const v = gs * AI_KT_TO_FPS;
    const w1 = AI_RATE1 * Math.PI / 180;
    let bank;
    if (mode === 'bank') bank = bankDeg;
    else {
        bank = Math.atan(v * w1 / AI_G_FPS2) * 180 / Math.PI;   // bank needed for rate 1
        if (mode === 'std') bank = Math.min(bank, 25);
    }
    const tanB = Math.tan(bank * Math.PI / 180);
    const rFt = v * v / (AI_G_FPS2 * tanB);
    const rate = (v / rFt) * 180 / Math.PI;
    return { R: rFt / AI_FT_PER_NM, bank, rate };
}

// Pure solver. arc, cur: DME readings (NM); hgtFt: height above DME (ft, 0 = ignore slant)
function arcIntSolve({ arc, gs, mode, turn, bank, dir, radial, cur, hgtFt }) {
    if (!(arc > 0) || !(gs > 0)) return null;
    const perf = arcIntTurnPerf(gs, turn, bank);
    if (!isFinite(perf.R) || perf.R <= 0) return null;
    const R = perf.R;
    const h = (hgtFt > 0 ? hgtFt : 0) / AI_FT_PER_NM;
    const toGround = (s) => Math.sqrt(Math.max(s * s - h * h, 0));
    const toSlant = (g) => Math.sqrt(g * g + h * h);
    if (h >= arc) return { error: 'Height above the DME is more than the arc DME (slant range).' };

    const r = toGround(arc);
    let D, turnDeg;
    if (mode === 'in') {
        D = Math.sqrt(r * r + 2 * r * R);
    } else {
        if (r <= 2 * R) return { error: `Arc too small: an outbound turn needs an arc radius over 2 × turn radius (${(2 * R).toFixed(2)} NM). Reduce speed or increase bank.`, perf };
        D = Math.sqrt(r * r - 2 * r * R);
    }
    const alpha = Math.atan(R / D) * 180 / Math.PI;
    turnDeg = mode === 'in' ? 90 - alpha : 90 + alpha;
    const s = dir === 'cw' ? 1 : -1;
    // turn direction: inbound CW → L, CCW → R; outbound CW → R, CCW → L
    const turnRight = (mode === 'in') ? (dir === 'ccw') : (dir === 'cw');
    const startDme = toSlant(D);
    const lead = Math.abs(D - r);
    const turnSec = turnDeg / perf.rate;
    const arcLen = R * turnDeg * Math.PI / 180;

    const out = {
        perf, R, r, D, alpha, turnDeg, turnRight, startDme, startGround: D,
        lead, leadDme: Math.abs(startDme - arc), turnSec, arcLen, h, s, mode, dir
    };

    if (radial !== null && !isNaN(radial)) {
        const n = (x) => ((x % 360) + 360) % 360;
        out.trackIn = mode === 'in' ? n(radial + 180) : n(radial);
        out.rollRadial = n(radial + s * alpha);
        out.rollTrack = n(out.rollRadial + s * 90);
    }
    if (cur > 0) {
        const cg = toGround(cur);
        const togo = mode === 'in' ? cg - D : D - cg;
        out.togo = togo;
        out.togoSec = togo / gs * 3600;
    }
    return out;
}

function _aiNum(id) {
    const v = document.getElementById(id).value;
    return v === '' ? NaN : parseFloat(v);
}
const _ai3 = (x) => String(Math.round(x) % 360 === 0 && Math.round(x) !== 0 ? 360 : Math.round(x) % 360).padStart(3, '0');
function _aiMMSS(sec) {
    const neg = sec < 0; sec = Math.abs(Math.round(sec));
    return `${neg ? '−' : ''}${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function calcArcIntercept() {
    const set = (id, t) => { const e = document.getElementById(id); if (e) e.innerText = t; };
    const radialRaw = document.getElementById('ai-radial').value;
    const inp = {
        arc: _aiNum('ai-arc'), gs: _aiNum('ai-gs'), mode: aiMode, turn: aiTurn,
        bank: _aiNum('ai-bank'), dir: aiDir,
        radial: radialRaw === '' ? null : parseFloat(radialRaw),
        cur: _aiNum('ai-cur'), hgtFt: _aiNum('ai-hgt')
    };
    if (aiTurn === 'bank' && !(inp.bank > 0 && inp.bank < 90)) inp.gs = NaN;
    const res = arcIntSolve(inp);
    _aiLast = { inp, res };
    const ident = document.getElementById('ai-id').value || 'VOR';
    const info = document.getElementById('ai-header-info');
    const togoEl = document.getElementById('ai-togo');

    const blank = () => {
        set('ai-start', '-- DME'); set('ai-start-s', ''); set('ai-lead', '-- NM'); set('ai-lead-s', '');
        set('ai-turn', '--'); set('ai-turn-s', ''); set('ai-radius', '-- NM'); set('ai-radius-s', '');
        set('ai-bankrate', '--'); set('ai-bankrate-s', ''); set('ai-rollout', '--'); set('ai-rollout-s', '');
        set('ai-ttg', '--:--'); set('ai-ttg-s', 'from current DME');
        togoEl.value = '--';
    };

    if (!res || res.error) {
        blank();
        if (res && res.perf) {
            set('ai-radius', `${res.perf.R.toFixed(2)} NM`);
            set('ai-bankrate', `${res.perf.bank.toFixed(1)}°`);
            set('ai-bankrate-s', `${res.perf.rate.toFixed(2)}°/s`);
        }
        info.innerHTML = res && res.error
            ? `<span class="c-red" style="font-weight:700;">${res.error}</span>`
            : 'Enter the arc DME and ground speed.';
        drawArcIntercept();
        return;
    }

    const inbound = aiMode === 'in';
    const dirTxt = aiDir === 'cw' ? '↻ CW' : '↺ CCW';
    const turnTxt = res.turnRight ? 'RIGHT' : 'LEFT';
    set('ai-start', `${res.startDme.toFixed(1)} DME`);
    set('ai-start-s', res.h > 0 ? `${res.startDme.toFixed(2)} slant · ${res.startGround.toFixed(2)} gnd` : `${res.startDme.toFixed(2)} NM`);
    set('ai-lead', `${res.leadDme.toFixed(2)} NM`);
    set('ai-lead-s', inbound ? `before ${inp.arc} DME (outside the arc)` : `before ${inp.arc} DME (inside the arc)`);
    set('ai-turn', `${turnTxt} ${res.turnDeg.toFixed(0)}°`);
    set('ai-turn-s', `${_aiMMSS(res.turnSec)} · ${res.arcLen.toFixed(2)} NM flown`);
    set('ai-radius', `${res.R.toFixed(2)} NM`);
    set('ai-radius-s', `${Math.round(res.R * AI_FT_PER_NM).toLocaleString()} ft`);
    set('ai-bankrate', `${res.perf.bank.toFixed(1)}°`);
    set('ai-bankrate-s', `${res.perf.rate.toFixed(2)}°/s${res.perf.rate < AI_RATE1 - 0.005 ? ' (< rate 1)' : ''}`);

    if (res.rollRadial !== undefined) {
        set('ai-rollout', `R${_ai3(res.rollRadial)} · TRK ${_ai3(res.rollTrack)}`);
        set('ai-rollout-s', `${res.alpha.toFixed(1)}° past R${_ai3(inp.radial)}`);
    } else {
        set('ai-rollout', `+${res.alpha.toFixed(1)}° radial`);
        set('ai-rollout-s', 'past entry radial — enter radial for headings');
    }

    if (res.togo !== undefined) {
        if (res.togo <= 0) {
            set('ai-ttg', 'TURN NOW');
            set('ai-ttg-s', `passed by ${Math.abs(res.togo).toFixed(2)} NM`);
            togoEl.value = 'Passed — turn now';
        } else {
            set('ai-ttg', _aiMMSS(res.togoSec));
            set('ai-ttg-s', `${res.togo.toFixed(2)} NM from ${inp.cur} DME`);
            togoEl.value = `${res.togo.toFixed(2)} NM · ${_aiMMSS(res.togoSec)}`;
        }
    } else {
        set('ai-ttg', '--:--'); set('ai-ttg-s', 'enter current DME');
        togoEl.value = '--';
    }

    const radTxt = res.trackIn !== undefined ? ` R${_ai3(inp.radial)} (TRK ${_ai3(res.trackIn)})` : '';
    const rot = (inp.gs / 200).toFixed(2);
    info.innerHTML = `<span style="color:var(--text); font-weight:700;">${ident}</span> &bull; ${inbound ? 'Inbound' : 'Outbound'}${radTxt} &rarr; <span class="c-primary" style="font-weight:700;">${inp.arc} DME arc ${dirTxt}</span> &bull; Turn <span class="c-amber" style="font-weight:700;">${turnTxt}</span> at <span class="c-amber" style="font-weight:700;">${res.startDme.toFixed(1)} DME</span> &bull; <span title="Rule of thumb: lead ≈ 0.5 % of ground speed">ROT ≈ ${rot} NM</span>`;
    drawArcIntercept();
}

// Zoomed plan view: radial drawn straight up the screen, station below.
// Local frame (NM): y = along radial (distance from station), x = toward
// the direction flown on the arc (CW side for CW arcs).
function drawArcIntercept() {
    const s = V.svg(document.getElementById('ai-svg'));
    if (!s) return;
    const st = _aiLast;
    const res = st && st.res;
    if (!res || res.error) {
        V.el(s.el, 'text', { x: s.w / 2, y: s.h / 2, 'text-anchor': 'middle', fill: V.c('--muted'), 'font-size': 12 }, 'Enter arc DME and ground speed to plot');
        return;
    }
    const { R, r, D, mode } = res;
    const inbound = mode === 'in';
    const sx = res.s;                 // +1 CW (arc goes right), −1 CCW (arc goes left)
    const C = [sx * R, D];            // turn centre
    const k0 = inbound ? r / (r + R) : r / (r - R);
    const P = [C[0] * k0, C[1] * k0]; // roll-out point (tangent)
    const beta = Math.atan2(P[0], P[1]); // angle of P from radial (+ toward x)

    // view bounds
    const pts = [[0, D], P, [0, r]];
    pts.push(inbound ? [0, D + 2.2 * R] : [0, D - 2.2 * R]);
    const bEnd = beta + sx * (2.4 * R / r);
    pts.push([r * Math.sin(bEnd), r * Math.cos(bEnd)]);
    pts.push([-sx * 0.9 * R, D]);
    let minX = Math.min(...pts.map(p => p[0])), maxX = Math.max(...pts.map(p => p[0]));
    let minY = Math.min(...pts.map(p => p[1])), maxY = Math.max(...pts.map(p => p[1]));
    const pad = 0.55 * R;
    minX -= pad; maxX += pad; minY -= pad; maxY += pad;
    const k = Math.min(s.w / (maxX - minX), (s.h - 26) / (maxY - minY));
    const ox = s.w / 2 - k * (minX + maxX) / 2;
    const oy = (s.h - 26) / 2 + k * (minY + maxY) / 2;
    const X = (p) => ox + p[0] * k, Y = (p) => oy - p[1] * k;
    const xy = (p) => `${X(p).toFixed(1)} ${Y(p).toFixed(1)}`;

    // DME range rings every nice step (faint)
    const step = V.niceStep(maxY - minY, 4);
    const rMin = Math.max(step, Math.floor(Math.max(minY, 0.0001) / step) * step);
    const sweep = Math.min(Math.PI / 2, (maxX - minX) / Math.max(r * 0.5, 0.1));
    for (let rr = rMin; rr <= maxY + (maxX - minX); rr += step) {
        if (Math.abs(rr - r) < step * 0.05) continue;
        let d = '';
        for (let i = 0; i <= 80; i++) {
            const a = -sweep + 2 * sweep * i / 80;
            d += (i ? 'L' : 'M') + xy([rr * Math.sin(a), rr * Math.cos(a)]);
        }
        V.el(s.el, 'path', { d, fill: 'none', stroke: V.c('--viz-grid'), 'stroke-width': 1 });
        const lp = [0, rr];
        if (Y(lp) > 12 && Y(lp) < s.h - 30) V.el(s.el, 'text', { x: X(lp) - sx * 6, y: Y(lp) - 4, 'text-anchor': sx > 0 ? 'end' : 'start', fill: V.c('--muted'), 'font-size': 9.5, 'font-family': "'JetBrains Mono', monospace" }, `${+rr.toFixed(2)}`);
    }

    // the arc
    {
        const span = Math.min(Math.PI * 0.9, (maxX - minX + maxY - minY) / r + 0.2);
        let d = '';
        for (let i = 0; i <= 160; i++) {
            const a = -span + 2 * span * i / 160;
            d += (i ? 'L' : 'M') + xy([r * Math.sin(a), r * Math.cos(a)]);
        }
        V.el(s.el, 'path', { d, fill: 'none', stroke: V.c('--primary'), 'stroke-width': 2, 'stroke-dasharray': '7 6', 'stroke-opacity': 0.7 });
        // flown part of the arc after roll-out, with an arrow
        let d2 = '';
        for (let i = 0; i <= 40; i++) {
            const a = beta + (bEnd - beta) * i / 40;
            d2 += (i ? 'L' : 'M') + xy([r * Math.sin(a), r * Math.cos(a)]);
        }
        V.el(s.el, 'path', { d: d2, fill: 'none', stroke: V.c('--primary'), 'stroke-width': 4, 'stroke-linecap': 'round' });
        const pe = [r * Math.sin(bEnd), r * Math.cos(bEnd)];
        // direction of travel along the arc, as a screen bearing (0 = up, clockwise)
        const hdgScr = Math.atan2(sx * Math.cos(bEnd), -sx * Math.sin(bEnd)) * 180 / Math.PI;
        V.el(s.el, 'path', { d: 'M0 -8 L6 6 L-6 6 Z', fill: V.c('--primary'), transform: `translate(${X(pe)} ${Y(pe)}) rotate(${hdgScr})` });
    }

    // radial line
    const yTop = maxY + 1, yBot = minY - 1;
    V.el(s.el, 'path', { d: `M${xy([0, yBot])} L${xy([0, yTop])}`, stroke: V.c('--cyan'), 'stroke-width': 1.5, 'stroke-dasharray': '4 4', 'stroke-opacity': 0.8 });

    // straight track flown before the turn
    const a0 = inbound ? [0, D + 2.2 * R] : [0, D - 2.2 * R];
    V.el(s.el, 'path', { d: `M${xy(a0)} L${xy([0, D])}`, stroke: V.c('--cyan'), 'stroke-width': 3.5, 'stroke-linecap': 'round' });

    // turn arc (radius R) from start to roll-out
    {
        let d = '';
        const startAng = Math.atan2(D - C[1], 0 - C[0]);
        const endAng = Math.atan2(P[1] - C[1], P[0] - C[0]);
        let dA = endAng - startAng;
        // go round the centre the way whose sweep equals the turn angle
        const turnRad = res.turnDeg * Math.PI / 180;
        if (Math.abs(Math.abs(dA) - turnRad) > 1e-6) dA = dA > 0 ? dA - 2 * Math.PI : dA + 2 * Math.PI;
        for (let i = 0; i <= 50; i++) {
            const a = startAng + dA * i / 50;
            d += (i ? 'L' : 'M') + xy([C[0] + R * Math.cos(a), C[1] + R * Math.sin(a)]);
        }
        V.el(s.el, 'path', { d, fill: 'none', stroke: V.c('--amber'), 'stroke-width': 4, 'stroke-linecap': 'round' });
        // turn centre + radius line (faint)
        V.el(s.el, 'circle', { cx: X(C), cy: Y(C), r: 2.5, fill: V.c('--muted') });
        V.el(s.el, 'path', { d: `M${xy(C)} L${xy([0, D])}`, stroke: V.c('--muted'), 'stroke-width': 1, 'stroke-dasharray': '2 3' });
        V.label(s, X(C) + sx * 6, Y(C), `r ${R.toFixed(2)}`, V.c('--muted'), { size: 9.5, bg: false, anchor: sx > 0 ? 'start' : 'end' });
    }

    // lead dimension on the radial (start → arc crossing)
    {
        const xo = -sx * 0.45 * R;
        const p1 = [xo, D], p2 = [xo, r];
        V.el(s.el, 'path', { d: `M${xy(p1)} L${xy(p2)}`, stroke: V.c('--text'), 'stroke-width': 1 });
        [p1, p2].forEach(p => V.el(s.el, 'path', { d: `M${X(p) - 5} ${Y(p)} L${X(p) + 5} ${Y(p)}`, stroke: V.c('--text'), 'stroke-width': 1 }));
        V.label(s, X([xo, (D + r) / 2]) - sx * 4, Y([xo, (D + r) / 2]), `${res.lead.toFixed(2)} NM`, V.c('--text'), { size: 10, anchor: sx > 0 ? 'end' : 'start' });
    }

    // aircraft, start + roll-out markers
    const planeAt = inbound ? [0, D + 1.5 * R] : [0, D - 1.5 * R];
    V.plane(s, X(planeAt), Y(planeAt), inbound ? 180 : 0, V.c('--cyan'), 26);
    V.el(s.el, 'circle', { cx: X([0, D]), cy: Y([0, D]), r: 6, fill: V.c('--amber'), stroke: V.c('--surface'), 'stroke-width': 2 });
    V.label(s, X([0, D]) + sx * 12, Y([0, D]), `TURN ${res.turnRight ? 'R' : 'L'} @ ${res.startDme.toFixed(1)} DME`, V.c('--amber'), { size: 11, anchor: sx > 0 ? 'start' : 'end', stroke: V.c('--amber') });
    V.el(s.el, 'circle', { cx: X(P), cy: Y(P), r: 5, fill: V.c('--green'), stroke: V.c('--surface'), 'stroke-width': 2 });
    const rollTxt = res.rollRadial !== undefined ? `ROLL OUT R${_ai3(res.rollRadial)}` : 'ROLL OUT';
    V.label(s, X(P) + sx * 10, Y(P) + (inbound ? 16 : -16), rollTxt, V.c('--green'), { size: 10, anchor: sx > 0 ? 'start' : 'end' });

    // arc label
    {
        const a = beta + sx * (1.4 * R / r);
        const p = [(r) * Math.sin(a), r * Math.cos(a)];
        V.label(s, X(p), Y(p) + (inbound ? -14 : 14), `${st.inp.arc} DME`, V.c('--primary'), { size: 10.5 });
    }

    // footer
    const ident = document.getElementById('ai-id').value || 'VOR';
    const radTxt = res.trackIn !== undefined ? `R${_ai3(st.inp.radial)} ` : 'radial ';
    V.el(s.el, 'text', { x: 10, y: s.h - 10, fill: V.c('--muted'), 'font-size': 11 }, `${radTxt}shown upward · ${ident} is ${D.toFixed(1)} NM below ↓`);
    V.el(s.el, 'text', { x: s.w - 10, y: s.h - 10, 'text-anchor': 'end', fill: V.c('--muted'), 'font-size': 11 }, res.dir === 'cw' ? '↻ CW' : '↺ CCW');
}
