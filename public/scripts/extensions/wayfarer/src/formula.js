// A deliberately small arithmetic language for tracker limits. It has no
// property access, no assignment, and no host objects: only numbers, the
// variables passed in, and a short list of maths helpers.

const FUNCTIONS = {
    min: (...args) => Math.min(...args),
    max: (...args) => Math.max(...args),
    floor: value => Math.floor(value),
    ceil: value => Math.ceil(value),
    round: value => Math.round(value),
    abs: value => Math.abs(value),
    clamp: (value, low, high) => Math.min(Math.max(value, low), high),
};

const MAX_FORMULA_LENGTH = 160;
const MAX_TOKENS = 240;

function tokenize(source) {
    const text = String(source ?? '').trim();
    if (!text) throw new Error('Formula is empty');
    if (text.length > MAX_FORMULA_LENGTH) throw new Error('Formula is too long');
    const tokens = [];
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (/\s/.test(ch)) { i++; continue; }
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1]))) {
            const start = i;
            while (i < text.length && /[0-9]/.test(text[i])) i++;
            if (text[i] === '.') {
                i++;
                while (i < text.length && /[0-9]/.test(text[i])) i++;
            }
            const raw = text.slice(start, i);
            const value = Number(raw);
            if (!Number.isFinite(value)) throw new Error(`Bad number: ${raw}`);
            tokens.push({ type: 'number', value });
            continue;
        }
        if (/[a-zA-Z_]/.test(ch)) {
            const start = i;
            while (i < text.length && /[a-zA-Z0-9_]/.test(text[i])) i++;
            tokens.push({ type: 'name', value: text.slice(start, i).toLowerCase() });
            continue;
        }
        if ('+-*/%(),'.includes(ch)) {
            tokens.push({ type: 'op', value: ch });
            i++;
            continue;
        }
        throw new Error(`Unexpected character: ${ch}`);
    }
    if (tokens.length > MAX_TOKENS) throw new Error('Formula is too complex');
    return tokens;
}

function parse(source, context = {}) {
    const tokens = tokenize(source);
    let at = 0;
    const peek = () => tokens[at];
    const eat = (value) => {
        const token = peek();
        if (!token || token.value !== value) throw new Error(`Expected ${value}`);
        at++;
        return token;
    };
    const number = (value) => {
        if (!Number.isFinite(value)) throw new Error('Formula produced a non-finite value');
        return value;
    };
    const resolve = (name) => {
        if (Object.prototype.hasOwnProperty.call(context, name)) {
            const value = Number(context[name]);
            if (!Number.isFinite(value)) throw new Error(`Variable is not numeric: ${name}`);
            return value;
        }
        throw new Error(`Unknown variable: ${name}`);
    };
    const parseExpression = () => {
        let value = parseTerm();
        while (peek() && (peek().value === '+' || peek().value === '-')) {
            const op = tokens[at++].value;
            const right = parseTerm();
            value = op === '+' ? value + right : value - right;
        }
        return number(value);
    };
    const parseTerm = () => {
        let value = parseUnary();
        while (peek() && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
            const op = tokens[at++].value;
            const right = parseUnary();
            if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero');
            if (op === '*') value *= right;
            else if (op === '/') value /= right;
            else value %= right;
        }
        return number(value);
    };
    const parseUnary = () => {
        const token = peek();
        if (token && (token.value === '+' || token.value === '-')) {
            at++;
            const value = parseUnary();
            return token.value === '-' ? -value : value;
        }
        return parsePrimary();
    };
    const parsePrimary = () => {
        const token = peek();
        if (!token) throw new Error('Formula ends unexpectedly');
        if (token.type === 'number') { at++; return token.value; }
        if (token.type === 'name') {
            at++;
            if (peek()?.value === '(') {
                const fn = FUNCTIONS[token.value];
                if (!fn) throw new Error(`Unknown function: ${token.value}`);
                eat('(');
                const args = [];
                if (peek()?.value !== ')') {
                    args.push(parseExpression());
                    while (peek()?.value === ',') { eat(','); args.push(parseExpression()); }
                }
                eat(')');
                if (!args.length) throw new Error(`Function needs an argument: ${token.value}`);
                return number(fn(...args));
            }
            return resolve(token.value);
        }
        if (token.value === '(') {
            eat('(');
            const value = parseExpression();
            eat(')');
            return value;
        }
        throw new Error(`Unexpected token: ${token.value}`);
    };
    const value = parseExpression();
    if (at !== tokens.length) throw new Error(`Unexpected token: ${tokens[at].value}`);
    return number(value);
}

export function evaluateFormula(source, context = {}) {
    return parse(source, context);
}

export function validateFormula(source) {
    try {
        if (String(source ?? '').trim()) {
            // Validation is about grammar, not this sheet's current variables.
            // A probe object makes every identifier look defined while the real
            // evaluation still refuses anything the context does not provide.
            const probe = new Proxy({}, {
                getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true, value: 1 }),
                get: () => 1,
            });
            parse(source, probe);
        }
        return { ok: true, error: '' };
    } catch (error) {
        return { ok: false, error: String(error?.message || error) };
    }
}

export const FORMULA_EXAMPLES = [
    { label: 'Level-scaled life', formula: '80 + level * 20' },
    { label: 'Tiered reserve', formula: 'min(200, 40 + xp * 0.5)' },
    { label: 'Half of another bar', formula: 'floor(hp_max / 2)' },
];
