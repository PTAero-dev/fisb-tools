// =========================================================
// VOR TOOLS — DME ARC INTERCEPT
//   Radial → Arc : lead DME to turn from a radial onto a DME arc
//   Arc → Radial : lead radial to turn from a DME arc onto a radial
//
// Geometry (station at origin, arc radius r, turn radius R, the turn
// tangent to both the radial and the arc):
//   EXTERNAL tangency (turn curves opposite to the arc)  |C| = r + R
//       D = sqrt(r² + 2rR),  turn = 90° − α
//       used by: radial INBOUND → arc,  arc → radial OUTBOUND
//   INTERNAL tangency (turn curves the same way as arc)  |C| = r − R
//       D = sqrt(r² − 2rR),  turn = 90° + α   (needs r > 2R)
//       used by: radial OUTBOUND → arc, arc → radial INBOUND
//   D = distance from the station where the turn meets the radial,
//   α = atan(R / D) = angle between that radial and the point where the
//   turn meets the arc. Leaving the arc is the joining turn flown in reverse.
// =========================================================
const AI_KT_TO_FPS = 1.6878099;
const AI_G_FPS2 = 32.174049;
const AI_FT_PER_NM = 6076.11549;
const AI_RATE1 = 3; // deg/s

let aiOp = 'join';     // 'join' (radial → arc) | 'leave' (arc → radial)
let aiMode = 'in';     // 'in' | 'out' — on the radial: toward / away from the VOR
let aiDir = 'cw';      // direction flown on the arc
let aiTurn = 'std';    // 'std' (rate 1, max 25°) | 'rate1' | 'bank'
let _aiLast = null;

const AI_NOTE = {
    join: 'Track along the radial, then turn onto the arc at constant ground speed with no wind; the roll-out is tangent to the arc. Turn radius uses ground speed. DME is slant range: enter your height above the DME to correct for it (the arc DME is treated as a DME reading).',
    leave: 'Fly the arc, then turn at the lead radial to roll out on the final radial at constant ground speed with no wind. Turn radius uses ground speed. “Inbound” = final track toward the VOR (course = radial + 180°). Enter your height above the DME to correct for slant range.'
};

function setArcIntOp(op) {
    aiOp = op;
    const join = op === 'join';
    document.getElementById('ai-op-join').classList.toggle('active', join);
    document.getElementById('ai-op-leave').classList.toggle('active', !join);
    document.getElementById('ai-mode-lbl').innerText = join ? 'Joining the arc from' : 'Intercepting the radial';
    document.getElementById('ai-radial-lbl').innerText = join ? 'Radial (optional)' : 'Final Radial';
    document.getElementById('ai-cur-f').style.display = join ? '' : 'none';
    document.getElementById('ai-currad-f').style.display = join ? 'none' : '';
    document.getElementById('ai-start-k').innerText = join ? 'Start Turn At' : 'Lead Radial';
    document.getElementById('ai-lead-k').innerText = join ? 'Lead Distance' : 'Lead Angle';
    document.getElementById('ai-rollout-k').innerText = join ? 'Roll Out On' : 'Established On';
    document.getElementById('ai-note').innerText = AI_NOTE[op];
    calcArcIntercept();
}

function setArcIntMode(m) {
    aiMode = m;
    document.getElementById('ai-in').classList.toggle('active', m === 'in');
    document.getElementById('ai-out').classList.toggle('active', m === 'out');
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

const _aiN360 = (x) => ((x % 360) + 360) % 360;

// Shared geometry. external: turn circle externally tangent to the arc.
function _aiGeom(arc, gs, turn, bank, hgtFt, external) {
    if (!(arc > 0) || !(gs > 0)) return null;
    const perf = arcIntTurnPerf(gs, turn, bank);
    if (!isFinite(perf.R) || perf.R <= 0) return null;
    const R = perf.R;
    const h = (hgtFt > 0 ? hgtFt : 0) / AI_FT_PER_NM;
    if (h >= arc) return { error: 'Height above the DME is more than the arc DME (slant range).' };
    const toGround = (s) => Math.sqrt(Math.max(s * s - h * h, 0));
    const toSlant = (g) => Math.sqrt(g * g + h * h);
    const r = toGround(arc);
    if (!external && r <= 2 * R)
        return { error: `Arc too small: this turn needs an arc radius over 2 × turn radius (${(2 * R).toFixed(2)} NM). Reduce speed or increase bank.`, perf };
    const D = external ? Math.sqrt(r * r + 2 * r * R) : Math.sqrt(r * r - 2 * r * R);
    const alpha = Math.atan(R / D) * 180 / Math.PI;
    const turnDeg = external ? 90 - alpha : 90 + alpha;
    return {
        perf, R, r, D, h, alpha, turnDeg, external, toGround, toSlant,
        radialDme: toSlant(D), lead: Math.abs(D - r),
        turnSec: turnDeg / perf.rate, arcLen: R * turnDeg * Math.PI / 180
    };
}

// Radial → Arc. arc, cur: DME readings (NM); hgtFt: height above DME (ft, 0 = ignore slant)
function arcIntSolve({ arc, gs, mode, turn, bank, dir, radial, cur, hgtFt }) {
    const g = _aiGeom(arc, gs, turn, bank, hgtFt, mode === 'in');
    if (!g || g.error) return g;
    const s = dir === 'cw' ? 1 : -1;
    // turn direction: inbound CW → L, CCW → R; outbound CW → R, CCW → L
    const turnRight = (mode === 'in') ? (dir === 'ccw') : (dir === 'cw');
    const out = Object.assign(g, {
        op: 'join', mode, dir, s, turnRight,
        startDme: g.radialDme, startGround: g.D, leadDme: Math.abs(g.radialDme - arc)
    });
    if (radial !== null && radial !== undefined && !isNaN(radial)) {
        out.trackIn = mode === 'in' ? _aiN360(radial + 180) : _aiN360(radial);
        out.rollRadial = _aiN360(radial + s * g.alpha);
        out.rollTrack = _aiN360(out.rollRadial + s * 90);
    }
    if (cur > 0) {
        const cg = g.toGround(cur);
        out.togo = mode === 'in' ? cg - g.D : g.D - cg;
        out.togoSec = out.togo / gs * 3600;
    }
    return out;
}

// Arc → Radial. mode: 'in' = final track toward the VOR, 'out' = away from it.
function arcLeaveSolve({ arc, gs, mode, turn, bank, dir, radial, curRad, hgtFt }) {
    const g = _aiGeom(arc, gs, turn, bank, hgtFt, mode === 'out');
    if (!g || g.error) return g;
    const s = dir === 'cw' ? 1 : -1;
    // turn direction: CW → inbound R / outbound L; CCW → inbound L / outbound R
    const turnRight = (mode === 'in') === (dir === 'cw');
    const out = Object.assign(g, {
        op: 'leave', mode, dir, s, turnRight,
        leadArc: g.r * g.alpha * Math.PI / 180,    // NM flown along the arc inside the lead
        rollDme: g.radialDme, rollGround: g.D
    });
    if (radial !== null && radial !== undefined && !isNaN(radial)) {
        out.finalRadial = _aiN360(radial);
        out.finalTrack = mode === 'in' ? _aiN360(radial + 180) : _aiN360(radial);
        out.leadRadial = _aiN360(radial - s * g.alpha);
        out.arcTrack = _aiN360(out.leadRadial + s * 90);
        if (curRad !== null && curRad !== undefined && !isNaN(curRad)) {
            let deg = s > 0 ? _aiN360(out.leadRadial - curRad) : _aiN360(curRad - out.leadRadial);
            if (deg > 180) deg -= 360;           // behind us → passed
            out.togoDeg = deg;
            out.togo = g.r * deg * Math.PI / 180;
            out.togoSec = out.togo / gs * 3600;
        }
    }
    return out;
}

function _aiNum(id) {
    const v = document.getElementById(id).value;
    return v === '' ? NaN : parseFloat(v);
}
function _ai3(x) {
    let n = Math.round(_aiN360(x)) % 360;
    if (n === 0) n = 360;
    return String(n).padStart(3, '0');
}
function _ai3t(x) { // one-decimal radial e.g. 086.4
    const v = _aiN360(x);
    const t = v.toFixed(1);
    return (t === '360.0' || t === '0.0') ? '360.0' : t.padStart(5, '0');
}
function _aiMMSS(sec) {
    const neg = sec < 0; sec = Math.abs(Math.round(sec));
    return `${neg ? '−' : ''}${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function calcArcIntercept() {
    const set = (id, t) => { const e = document.getElementById(id); if (e) e.innerText = t; };
    const radialRaw = document.getElementById('ai-radial').value;
    const curRadRaw = document.getElementById('ai-currad').value;
    const inp = {
        arc: _aiNum('ai-arc'), gs: _aiNum('ai-gs'), mode: aiMode, turn: aiTurn,
        bank: _aiNum('ai-bank'), dir: aiDir,
        radial: radialRaw === '' ? null : parseFloat(radialRaw),
        cur: _aiNum('ai-cur'), curRad: curRadRaw === '' ? null : parseFloat(curRadRaw),
        hgtFt: _aiNum('ai-hgt')
    };
    if (aiTurn === 'bank' && !(inp.bank > 0 && inp.bank < 90)) inp.gs = NaN;
    const join = aiOp === 'join';
    const res = join ? arcIntSolve(inp) : arcLeaveSolve(inp);
    _aiLast = { inp, res, op: aiOp };
    const ident = document.getElementById('ai-id').value || 'VOR';
    const info = document.getElementById('ai-header-info');
    const togoEl = document.getElementById('ai-togo');

    const blank = () => {
        set('ai-start', join ? '-- DME' : 'R---'); set('ai-start-s', ''); set('ai-lead', join ? '-- NM' : '--°'); set('ai-lead-s', '');
        set('ai-turn', '--'); set('ai-turn-s', ''); set('ai-radius', '-- NM'); set('ai-radius-s', '');
        set('ai-bankrate', '--'); set('ai-bankrate-s', ''); set('ai-rollout', '--'); set('ai-rollout-s', '');
        set('ai-ttg', '--:--'); set('ai-ttg-s', join ? 'from current DME' : 'from current radial');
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

    // common cards
    const dirTxt = aiDir === 'cw' ? '↻ CW' : '↺ CCW';
    const turnTxt = res.turnRight ? 'RIGHT' : 'LEFT';
    set('ai-turn', `${turnTxt} ${res.turnDeg.toFixed(0)}°`);
    set('ai-turn-s', `${_aiMMSS(res.turnSec)} · ${res.arcLen.toFixed(2)} NM flown`);
    set('ai-radius', `${res.R.toFixed(2)} NM`);
    set('ai-radius-s', `${Math.round(res.R * AI_FT_PER_NM).toLocaleString()} ft`);
    set('ai-bankrate', `${res.perf.bank.toFixed(1)}°`);
    set('ai-bankrate-s', `${res.perf.rate.toFixed(2)}°/s${res.perf.rate < AI_RATE1 - 0.005 ? ' (< rate 1)' : ''}`);
    const setTogo = (unitTxt) => {
        if (res.togo === undefined) {
            set('ai-ttg', '--:--'); set('ai-ttg-s', join ? 'enter current DME' : (res.leadRadial === undefined ? 'enter final radial' : 'enter current radial'));
            togoEl.value = '--';
        } else if (res.togo <= 0) {
            set('ai-ttg', 'TURN NOW');
            set('ai-ttg-s', `passed by ${Math.abs(res.togo).toFixed(2)} NM`);
            togoEl.value = 'Passed — turn now';
        } else {
            set('ai-ttg', _aiMMSS(res.togoSec));
            set('ai-ttg-s', `${unitTxt}${res.togo.toFixed(2)} NM`);
            togoEl.value = `${res.togo.toFixed(2)} NM · ${_aiMMSS(res.togoSec)}`;
        }
    };

    if (join) {
        const inbound = aiMode === 'in';
        set('ai-start', `${res.startDme.toFixed(1)} DME`);
        set('ai-start-s', res.h > 0 ? `${res.startDme.toFixed(2)} slant · ${res.startGround.toFixed(2)} gnd` : `${res.startDme.toFixed(2)} NM`);
        set('ai-lead', `${res.leadDme.toFixed(2)} NM`);
        set('ai-lead-s', inbound ? `before ${inp.arc} DME (outside the arc)` : `before ${inp.arc} DME (inside the arc)`);
        if (res.rollRadial !== undefined) {
            set('ai-rollout', `R${_ai3(res.rollRadial)} · TRK ${_ai3(res.rollTrack)}`);
            set('ai-rollout-s', `${res.alpha.toFixed(1)}° past R${_ai3(inp.radial)}`);
        } else {
            set('ai-rollout', `+${res.alpha.toFixed(1)}° radial`);
            set('ai-rollout-s', 'past entry radial — enter radial for headings');
        }
        setTogo(`from ${inp.cur} DME · `);
        const radTxt = res.trackIn !== undefined ? ` R${_ai3(inp.radial)} (TRK ${_ai3(res.trackIn)})` : '';
        const rot = (inp.gs / 200).toFixed(2);
        info.innerHTML = `<span style="color:var(--text); font-weight:700;">${ident}</span> &bull; ${inbound ? 'Inbound' : 'Outbound'}${radTxt} &rarr; <span class="c-primary" style="font-weight:700;">${inp.arc} DME arc ${dirTxt}</span> &bull; Turn <span class="c-amber" style="font-weight:700;">${turnTxt}</span> at <span class="c-amber" style="font-weight:700;">${res.startDme.toFixed(1)} DME</span> &bull; <span title="Rule of thumb: lead ≈ 0.5 % of ground speed">ROT ≈ ${rot} NM</span>`;
    } else {
        const inbound = aiMode === 'in';
        const hasRad = res.leadRadial !== undefined;
        const beforeTxt = `${res.alpha.toFixed(1)}° before ${hasRad ? 'R' + _ai3(res.finalRadial) : 'final radial'}`;
        set('ai-start', hasRad ? `R${_ai3(res.leadRadial)}` : `${res.alpha.toFixed(1)}°`);
        set('ai-start-s', hasRad ? `R${_ai3t(res.leadRadial)} · ${beforeTxt}` : 'before the final radial — enter it');
        set('ai-lead', `${res.alpha.toFixed(1)}°`);
        set('ai-lead-s', `${res.leadArc.toFixed(2)} NM along the arc`);
        if (hasRad) {
            set('ai-rollout', `R${_ai3(res.finalRadial)} · TRK ${_ai3(res.finalTrack)}`);
            set('ai-rollout-s', `${inbound ? 'inbound' : 'outbound'} at ${res.rollDme.toFixed(1)} DME`);
        } else {
            set('ai-rollout', `${res.rollDme.toFixed(1)} DME`);
            set('ai-rollout-s', `${inbound ? 'inbound' : 'outbound'} on the final radial`);
        }
        setTogo(res.togoDeg !== undefined ? `${res.togoDeg.toFixed(1)}° from R${_ai3(inp.curRad)} · ` : '');
        const rotDeg = 60 * (inp.gs / 200) / inp.arc;
        const finTxt = hasRad ? ` R${_ai3(res.finalRadial)} (CRS ${_ai3(res.finalTrack)})` : ' final radial';
        const atTxt = hasRad ? `R${_ai3(res.leadRadial)}` : beforeTxt;
        info.innerHTML = `<span style="color:var(--text); font-weight:700;">${ident}</span> &bull; <span class="c-primary" style="font-weight:700;">${inp.arc} DME arc ${dirTxt}</span> &rarr; ${inbound ? 'Inbound' : 'Outbound'}${finTxt} &bull; Turn <span class="c-amber" style="font-weight:700;">${turnTxt}</span> at <span class="c-amber" style="font-weight:700;">${atTxt}</span> &bull; <span title="Rule of thumb: lead radials ≈ 60 × (0.5 % GS) ÷ DME">ROT ≈ ${rotDeg.toFixed(1)}°</span>`;
    }
    drawArcIntercept();
}

// Zoomed plan view: the radial drawn straight up the screen, station below.
// Local frame (NM): y = along radial (distance from station), x = toward the
// CW side for CW arcs (mirrored for CCW), so travel on the arc is toward +x·s.
function drawArcIntercept() {
    const s = V.svg(document.getElementById('ai-svg'));
    if (!s) return;
    const st = _aiLast;
    const res = st && st.res;
    if (!res || res.error) {
        V.el(s.el, 'text', { x: s.w / 2, y: s.h / 2, 'text-anchor': 'middle', fill: V.c('--muted'), 'font-size': 12 }, 'Enter arc DME and ground speed to plot');
        return;
    }
    const join = res.op === 'join';
    const { R, r, D, external } = res;
    const sx = res.s;                        // travel direction along the arc (+x for CW)
    const gx = join ? sx : -sx;              // side of the radial where the turn lies
    const C = [gx * R, D];                   // turn centre
    const k0 = external ? r / (r + R) : r / (r - R);
    const P = [C[0] * k0, C[1] * k0];        // where the turn meets the arc
    const beta = Math.atan2(P[0], P[1]);     // angle of P from the radial
    const bO = beta + gx * (2.4 * R / r);    // far end of the arc segment drawn solid
    // straight radial segment: join → flown before the turn; leave → after it
    const q = join ? (res.mode === 'in' ? 1 : -1) : (res.mode === 'in' ? -1 : 1);
    const Q = [0, D + q * 2.2 * R];
    const radPt = [0, D];

    // view bounds
    const pts = [radPt, P, [0, r], Q, [r * Math.sin(bO), r * Math.cos(bO)], [-gx * 0.9 * R, D]];
    if (!join) {   // keep the lead-angle dimension (drawn beside the arc) in view
        const rd = r + (external ? -1 : 1) * 0.9 * R;
        pts.push([0, rd], [rd * Math.sin(beta), rd * Math.cos(beta)]);
    }
    let minX = Math.min(...pts.map(p => p[0])), maxX = Math.max(...pts.map(p => p[0]));
    let minY = Math.min(...pts.map(p => p[1])), maxY = Math.max(...pts.map(p => p[1]));
    const pad = 0.55 * R;
    minX -= pad; maxX += pad; minY -= pad; maxY += pad;
    const k = Math.min(s.w / (maxX - minX), (s.h - 26) / (maxY - minY));
    const ox = s.w / 2 - k * (minX + maxX) / 2;
    const oy = (s.h - 26) / 2 + k * (minY + maxY) / 2;
    const X = (p) => ox + p[0] * k, Y = (p) => oy - p[1] * k;
    const xy = (p) => `${X(p).toFixed(1)} ${Y(p).toFixed(1)}`;
    const onArc = (a, rad = r) => [rad * Math.sin(a), rad * Math.cos(a)];
    const arcHdg = (a) => Math.atan2(sx * Math.cos(a), -sx * Math.sin(a)) * 180 / Math.PI; // screen bearing of travel

    // DME range rings (faint)
    const step = V.niceStep(maxY - minY, 4);
    const rMin = Math.max(step, Math.floor(Math.max(minY, 0.0001) / step) * step);
    const sweep = Math.min(Math.PI / 2, (maxX - minX) / Math.max(r * 0.5, 0.1));
    for (let rr = rMin; rr <= maxY + (maxX - minX); rr += step) {
        if (Math.abs(rr - r) < step * 0.05) continue;
        let d = '';
        for (let i = 0; i <= 80; i++) d += (i ? 'L' : 'M') + xy(onArc(-sweep + 2 * sweep * i / 80, rr));
        V.el(s.el, 'path', { d, fill: 'none', stroke: V.c('--viz-grid'), 'stroke-width': 1 });
        const lp = [0, rr];
        if (Y(lp) > 12 && Y(lp) < s.h - 30) V.el(s.el, 'text', { x: X(lp) - gx * 6, y: Y(lp) - 4, 'text-anchor': gx > 0 ? 'end' : 'start', fill: V.c('--muted'), 'font-size': 9.5, 'font-family': "'JetBrains Mono', monospace" }, `${+rr.toFixed(2)}`);
    }

    // the arc (dashed) + the part flown (solid, arrowed)
    {
        const span = Math.min(Math.PI * 0.9, (maxX - minX + maxY - minY) / r + 0.2);
        let d = '';
        for (let i = 0; i <= 160; i++) d += (i ? 'L' : 'M') + xy(onArc(-span + 2 * span * i / 160));
        V.el(s.el, 'path', { d, fill: 'none', stroke: V.c('--primary'), 'stroke-width': 2, 'stroke-dasharray': '7 6', 'stroke-opacity': 0.7 });
        let d2 = '';
        for (let i = 0; i <= 40; i++) d2 += (i ? 'L' : 'M') + xy(onArc(beta + (bO - beta) * i / 40));
        V.el(s.el, 'path', { d: d2, fill: 'none', stroke: V.c('--primary'), 'stroke-width': 4, 'stroke-linecap': 'round' });
        const bArrow = join ? bO : beta + (bO - beta) * 0.45;
        const pe = onArc(bArrow);
        V.el(s.el, 'path', { d: 'M0 -8 L6 6 L-6 6 Z', fill: V.c('--primary'), transform: `translate(${X(pe)} ${Y(pe)}) rotate(${arcHdg(bArrow)})` });
    }

    // radial line + straight segment flown on it
    V.el(s.el, 'path', { d: `M${xy([0, minY - 1])} L${xy([0, maxY + 1])}`, stroke: V.c('--cyan'), 'stroke-width': 1.5, 'stroke-dasharray': '4 4', 'stroke-opacity': 0.8 });
    V.el(s.el, 'path', { d: `M${xy(Q)} L${xy(radPt)}`, stroke: V.c('--cyan'), 'stroke-width': 3.5, 'stroke-linecap': 'round' });
    if (!join) {   // arrow showing the final track direction
        const qa = [0, D + q * 1.6 * R];
        V.el(s.el, 'path', { d: 'M0 -8 L6 6 L-6 6 Z', fill: V.c('--cyan'), transform: `translate(${X(qa)} ${Y(qa)}) rotate(${q > 0 ? 0 : 180})` });
    }

    // turn (radius R) between the radial point and the arc point
    {
        const startAng = Math.atan2(D - C[1], 0 - C[0]);
        const endAng = Math.atan2(P[1] - C[1], P[0] - C[0]);
        let dA = endAng - startAng;
        const turnRad = res.turnDeg * Math.PI / 180;
        if (Math.abs(Math.abs(dA) - turnRad) > 1e-6) dA = dA > 0 ? dA - 2 * Math.PI : dA + 2 * Math.PI;
        let d = '';
        for (let i = 0; i <= 50; i++) {
            const a = startAng + dA * i / 50;
            d += (i ? 'L' : 'M') + xy([C[0] + R * Math.cos(a), C[1] + R * Math.sin(a)]);
        }
        V.el(s.el, 'path', { d, fill: 'none', stroke: V.c('--amber'), 'stroke-width': 4, 'stroke-linecap': 'round' });
        V.el(s.el, 'circle', { cx: X(C), cy: Y(C), r: 2.5, fill: V.c('--muted') });
        V.el(s.el, 'path', { d: `M${xy(C)} L${xy(radPt)}`, stroke: V.c('--muted'), 'stroke-width': 1, 'stroke-dasharray': '2 3' });
        V.label(s, X(C) + gx * 6, Y(C), `r ${R.toFixed(2)}`, V.c('--muted'), { size: 9.5, bg: false, anchor: gx > 0 ? 'start' : 'end' });
    }

    const lblSide = (side) => (side > 0 ? 'start' : 'end');
    if (join) {
        // lead distance on the radial (start → arc crossing)
        const xo = -gx * 0.45 * R;
        const p1 = [xo, D], p2 = [xo, r];
        V.el(s.el, 'path', { d: `M${xy(p1)} L${xy(p2)}`, stroke: V.c('--text'), 'stroke-width': 1 });
        [p1, p2].forEach(p => V.el(s.el, 'path', { d: `M${X(p) - 5} ${Y(p)} L${X(p) + 5} ${Y(p)}`, stroke: V.c('--text'), 'stroke-width': 1 }));
        V.label(s, X([xo, (D + r) / 2]) - gx * 4, Y([xo, (D + r) / 2]), `${res.lead.toFixed(2)} NM`, V.c('--text'), { size: 10, anchor: lblSide(-gx) });

        const planeAt = [0, D + q * 1.5 * R];
        V.plane(s, X(planeAt), Y(planeAt), q > 0 ? 180 : 0, V.c('--cyan'), 26);
        V.el(s.el, 'circle', { cx: X(radPt), cy: Y(radPt), r: 6, fill: V.c('--amber'), stroke: V.c('--surface'), 'stroke-width': 2 });
        V.label(s, X(radPt) + gx * 12, Y(radPt), `TURN ${res.turnRight ? 'R' : 'L'} @ ${res.startDme.toFixed(1)} DME`, V.c('--amber'), { size: 11, anchor: lblSide(gx), stroke: V.c('--amber') });
        V.el(s.el, 'circle', { cx: X(P), cy: Y(P), r: 5, fill: V.c('--green'), stroke: V.c('--surface'), 'stroke-width': 2 });
        const rollTxt = res.rollRadial !== undefined ? `ROLL OUT R${_ai3(res.rollRadial)}` : 'ROLL OUT';
        V.label(s, X(P) + gx * 10, Y(P) + (external ? 16 : -16), rollTxt, V.c('--green'), { size: 10, anchor: lblSide(gx) });
    } else {
        // lead angle along the arc (lead radial → final radial), drawn just outside the arc
        const ro = r + (external ? -0.5 : 0.5) * R;
        let d = '';
        for (let i = 0; i <= 30; i++) d += (i ? 'L' : 'M') + xy(onArc(beta * (1 - i / 30), ro));
        V.el(s.el, 'path', { d, fill: 'none', stroke: V.c('--text'), 'stroke-width': 1 });
        [beta, 0].forEach(a => V.el(s.el, 'path', { d: `M${xy(onArc(a, ro - 0.12 * R))} L${xy(onArc(a, ro + 0.12 * R))}`, stroke: V.c('--text'), 'stroke-width': 1 }));
        const lm = onArc(beta / 2, ro + (external ? -0.35 : 0.35) * R);
        V.label(s, X(lm), Y(lm), `${res.alpha.toFixed(1)}°`, V.c('--text'), { size: 10 });

        const planeA = beta + gx * (1.7 * R / r);
        const pp = onArc(planeA);
        V.plane(s, X(pp), Y(pp), arcHdg(planeA), V.c('--primary'), 26);
        V.el(s.el, 'circle', { cx: X(P), cy: Y(P), r: 6, fill: V.c('--amber'), stroke: V.c('--surface'), 'stroke-width': 2 });
        const leadTxt = res.leadRadial !== undefined ? `TURN ${res.turnRight ? 'R' : 'L'} @ R${_ai3(res.leadRadial)}` : `TURN ${res.turnRight ? 'R' : 'L'}`;
        V.label(s, X(P) + gx * 10, Y(P) + (external ? 18 : -18), leadTxt, V.c('--amber'), { size: 11, anchor: lblSide(gx), stroke: V.c('--amber') });
        V.el(s.el, 'circle', { cx: X(radPt), cy: Y(radPt), r: 5, fill: V.c('--green'), stroke: V.c('--surface'), 'stroke-width': 2 });
        V.label(s, X(radPt) - gx * 10, Y(radPt), `ON ${res.finalRadial !== undefined ? 'R' + _ai3(res.finalRadial) : 'RADIAL'} @ ${res.rollDme.toFixed(1)} DME`, V.c('--green'), { size: 10, anchor: lblSide(-gx) });
    }

    // arc label
    {
        const p = onArc(beta + gx * (1.4 * R / r) * (join ? 1 : 0.6));
        V.label(s, X(p), Y(p) + (external ? -14 : 14), `${st.inp.arc} DME`, V.c('--primary'), { size: 10.5 });
    }

    // footer
    const ident = document.getElementById('ai-id').value || 'VOR';
    const radVal = join ? st.inp.radial : res.finalRadial;
    const radTxt = radVal !== null && radVal !== undefined && !isNaN(radVal) ? `R${_ai3(radVal)} ` : 'radial ';
    V.el(s.el, 'text', { x: 10, y: s.h - 10, fill: V.c('--muted'), 'font-size': 11 }, `${radTxt}shown upward · ${ident} is ${D.toFixed(1)} NM below ↓`);
    V.el(s.el, 'text', { x: s.w - 10, y: s.h - 10, 'text-anchor': 'end', fill: V.c('--muted'), 'font-size': 11 }, res.dir === 'cw' ? '↻ CW' : '↺ CCW');
}
