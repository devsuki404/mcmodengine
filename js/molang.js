/**
 * Molang for the browser: parses an expression once and returns a function that evaluates it.
 *
 *   const f = Molang.compile('math.sin(query.life_time * 90) * 5');
 *   f({ query: { life_time: 1 }, variable: {} })   // 5
 *
 * context: { query, variable, temp, context: plain objects (a query may be a function that takes arguments),
 *            this: number, name(kind, name) and array(name, index) for Texture.x / Geometry.x / Array.x }
 *
 * Used by the 3D preview, by the animation presets, and to check what the converter writes. No eval().
 */

const Molang = (() => {
    const DEG = Math.PI / 180;
    const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
    const wrap180 = a => { a %= 360; return a >= 180 ? a - 360 : a < -180 ? a + 360 : a; };

    const MATH = {
        abs: Math.abs, acos: x => Math.acos(clamp(x, -1, 1)) / DEG, asin: x => Math.asin(clamp(x, -1, 1)) / DEG, atan: x => Math.atan(x) / DEG, atan2: (y, x) => Math.atan2(y, x) / DEG,
        ceil: Math.ceil, clamp, cos: x => Math.cos(x * DEG), sin: x => Math.sin(x * DEG), exp: Math.exp, floor: Math.floor, round: Math.round, trunc: Math.trunc,
        lerp: (a, b, t) => a + (b - a) * t, lerprotate: (a, b, t) => a + wrap180(b - a) * t, inverse_lerp: (a, b, x) => (b === a ? 0 : (x - a) / (b - a)), hermite_blend: t => 3 * t * t - 2 * t * t * t,
        ln: x => (x > 0 ? Math.log(x) : 0), max: Math.max, min: Math.min, min_angle: wrap180, mod: (a, b) => (b ? a % b : 0), pow: (a, b) => { const r = Math.pow(a, b); return Number.isFinite(r) ? r : 0; }, sqrt: x => Math.sqrt(Math.max(x, 0)), sign: Math.sign, copy_sign: (a, b) => Math.abs(a) * (b < 0 ? -1 : 1),
        random: (a = 0, b = 1) => a + Math.random() * (b - a), random_integer: (a, b) => Math.floor(a + Math.random() * (b - a + 1)), die_roll: (n, a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a + Math.random() * (b - a); return s; }, die_roll_integer: (n, a, b) => { let s = 0; for (let i = 0; i < n; i++) s += Math.floor(a + Math.random() * (b - a + 1)); return s; }
    };
    const FAMILY = { q: 'query', query: 'query', v: 'variable', variable: 'variable', t: 'temp', temp: 'temp', c: 'context', context: 'context', math: 'math', array: 'array', texture: 'texture', geometry: 'geometry', material: 'material' };

    const TOKEN = /\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?f?|\.\d+f?)|('[^']*')|([A-Za-z_][\w]*(?:\.[A-Za-z_]\w*)*)|(\?\?|&&|\|\||==|!=|<=|>=|->|[-+*/%<>!?:;=(){}\[\],]))/y;

    function tokenize(source) {
        const out = [];
        TOKEN.lastIndex = 0;
        const text = String(source);
        while (TOKEN.lastIndex < text.length) {
            const at = TOKEN.lastIndex, m = TOKEN.exec(text);
            if (!m) { if (!text.slice(at).trim()) break; throw new SyntaxError('Unexpected "' + text.slice(at).trim()[0] + '" in Molang: ' + text.slice(0, 80)); }
            if (m[1] !== undefined) out.push({ t: 'num', v: parseFloat(m[1]) });
            else if (m[2] !== undefined) out.push({ t: 'str', v: m[2].slice(1, -1) });
            else if (m[3] !== undefined) out.push({ t: 'id', v: m[3] });
            else out.push({ t: 'op', v: m[4] });
        }
        return out;
    }

    const num = v => (typeof v === 'number' ? v : v === true ? 1 : typeof v === 'string' ? 1 : 0);
    const truthy = v => (typeof v === 'string' ? true : !!v);
    const LEVELS = [['??'], ['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
    const BINARY = {
        '+': (a, b) => num(a) + num(b), '-': (a, b) => num(a) - num(b), '*': (a, b) => num(a) * num(b), '/': (a, b) => (num(b) === 0 ? 0 : num(a) / num(b)), '%': (a, b) => (num(b) === 0 ? 0 : num(a) % num(b)),
        '<': (a, b) => (num(a) < num(b) ? 1 : 0), '>': (a, b) => (num(a) > num(b) ? 1 : 0), '<=': (a, b) => (num(a) <= num(b) ? 1 : 0), '>=': (a, b) => (num(a) >= num(b) ? 1 : 0), '==': (a, b) => (a === b || (typeof a !== 'string' && typeof b !== 'string' && num(a) === num(b)) ? 1 : 0), '!=': (a, b) => (BINARY['=='](a, b) ? 0 : 1)
    };
    const RETURN = { value: 0 };

    function parse(source) {
        const tokens = tokenize(source);
        let i = 0;
        const names = [];
        const peek = v => tokens[i] && tokens[i].t === 'op' && tokens[i].v === v;
        const take = v => { if (!peek(v)) throw new SyntaxError('Expected "' + v + '" in Molang: ' + String(source).slice(0, 80)); i++; };
        const args = () => { const l = []; take('('); if (!peek(')')) { l.push(expression()); while (peek(',')) { i++; l.push(expression()); } } take(')'); return l; };

        const block = () => { take('{'); const body = statements('}'); take('}'); return body; };
        const primary = () => {
            const t = tokens[i];
            if (!t) throw new SyntaxError('Molang ends too early: ' + String(source).slice(0, 80));
            i++;
            if (t.t === 'num' || t.t === 'str') return () => t.v;
            if (t.t === 'op') {
                if (t.v === '(') { const e = expression(); take(')'); return e; }
                if (t.v === '-') { const e = unary(); return c => -num(e(c)); }
                if (t.v === '+') return unary();
                if (t.v === '!') { const e = unary(); return c => (truthy(e(c)) ? 0 : 1); }
                if (t.v === '{') { i--; return block(); }
                throw new SyntaxError('Unexpected "' + t.v + '" in Molang: ' + String(source).slice(0, 80));
            }
            const lower = t.v.toLowerCase();
            if (lower === 'this') return c => c.this || 0;
            if (lower === 'true') return () => 1;
            if (lower === 'false') return () => 0;
            if (lower === 'return') { const e = tokens[i] && !peek(';') ? expression() : () => 0; return c => { RETURN.value = e(c); throw RETURN; }; }
            if (lower === 'loop') { const l = args(); const [n, body] = l; return c => { const k = Math.min(num(n(c)), 1024); for (let j = 0; j < k; j++) { const r = body(c); if (r === 'break') break; } return 0; }; }
            if (lower === 'break') return () => 'break';
            if (lower === 'continue') return () => 0;
            const dot = lower.indexOf('.');
            const family = FAMILY[dot < 0 ? lower : lower.slice(0, dot)];
            const name = dot < 0 ? '' : lower.slice(dot + 1);
            if (!family) throw new SyntaxError('Unknown name "' + t.v + '" in Molang: ' + String(source).slice(0, 80));
            names.push(family + '.' + name);
            if (family === 'math') {
                if (name === 'pi') { if (peek('(')) args(); return () => Math.PI; }
                const f = MATH[name];
                if (!f) throw new SyntaxError('Unknown function math.' + name);
                const l = args();
                if (l.length === 1) { const [a] = l; return c => f(num(a(c))); }
                if (l.length === 2) { const [a, b] = l; return c => f(num(a(c)), num(b(c))); }
                return c => f(...l.map(a => num(a(c))));
            }
            if (family === 'query') {
                const l = peek('(') ? args() : [];
                return c => { const v = c.query && c.query[name]; if (typeof v === 'function') return v(...l.map(a => a(c))); return v === undefined ? 0 : v === true ? 1 : v === false ? 0 : v; };
            }
            if (family === 'array') { take('['); const at = expression(); take(']'); return c => (c.array ? c.array(name, Math.max(0, Math.floor(num(at(c)))), c) : 0); }
            if (family === 'texture' || family === 'geometry' || family === 'material') return c => (c.name ? c.name(family, name) : family + '.' + name);
            const read = c => { const o = c[family]; const v = o && o[name]; return v === undefined ? 0 : v; };
            read.slot = [family, name];
            return read;
        };
        const unary = () => primary();
        const binary = level => {
            if (level === LEVELS.length) return unary();
            let left = binary(level + 1);
            while (tokens[i] && tokens[i].t === 'op' && LEVELS[level].includes(tokens[i].v)) {
                const op = tokens[i++].v, a = left, b = binary(level + 1);
                if (op === '&&') left = c => (truthy(a(c)) && truthy(b(c)) ? 1 : 0);
                else if (op === '||') left = c => (truthy(a(c)) || truthy(b(c)) ? 1 : 0);
                else if (op === '??') { const slot = a.slot; left = c => (slot ? (c[slot[0]] && c[slot[0]][slot[1]] !== undefined ? c[slot[0]][slot[1]] : b(c)) : a(c)); }
                else { const f = BINARY[op]; left = c => f(a(c), b(c)); }
            }
            return left;
        };
        const expression = () => {
            const left = binary(0);
            if (peek('?')) {
                i++;
                const yes = expression();
                if (peek(':')) { i++; const no = expression(); return c => (truthy(left(c)) ? yes(c) : no(c)); }
                return c => (truthy(left(c)) ? yes(c) : 0);
            }
            if (peek('=') && left.slot) {
                i++;
                const [family, name] = left.slot, value = expression();
                return c => { (c[family] = c[family] || {})[name] = value(c); return 0; };
            }
            return left;
        };
        const statements = end => {
            const list = [];
            let complex = false;
            while (i < tokens.length && !(end && peek(end))) {
                list.push(expression());
                if (peek(';')) { i++; complex = true; } else break;
            }
            if (list.length === 1 && !complex) return list[0];
            return c => { for (const f of list) if (f(c) === 'break') return 'break'; return 0; };
        };
        const body = statements(null);
        if (i < tokens.length) throw new SyntaxError('Unexpected "' + tokens[i].v + '" in Molang: ' + String(source).slice(0, 80));
        const run = /\breturn\b/i.test(source) ? c => { try { return body(c); } catch (e) { if (e === RETURN) return RETURN.value; throw e; } } : body;
        run.names = names;
        return run;
    }

    const cache = new Map();
    const ZERO = Object.assign(() => 0, { names: [] });

    return {
        MATH,
        /** Parses Molang (or passes a number through). Throws SyntaxError. Results are cached. */
        compile(source) {
            if (typeof source === 'number') return Object.assign(() => source, { names: [] });
            if (typeof source === 'boolean') return Object.assign(() => (source ? 1 : 0), { names: [] });
            const key = String(source);
            let f = cache.get(key);
            if (!f) { f = key.trim() ? parse(key) : ZERO; if (cache.size > 20000) cache.clear(); cache.set(key, f); }
            return f;
        },
        /** Value of an expression; 0 when it can't be read. */
        evaluate(source, context) {
            if (typeof source === 'number') return source;
            try { const v = this.compile(source)(context); return typeof v === 'number' ? (Number.isFinite(v) ? v : 0) : v; } catch (e) { return 0; }
        },
        /** Error text, or null when the expression is fine. */
        check(source) { try { this.compile(source); return null; } catch (e) { return e.message; } }
    };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Molang };
} else if (typeof self !== 'undefined') {
    self.Molang = Molang;
}
