// A tiny arithmetic evaluator for the `calculate` tool, so the model never does math in its head.
// Supports + - * / parentheses, unary minus, decimals, and money-style input ("$1,234.56", "15%").
// No eval, no variables, no functions.

export class CalcError extends Error {}

const MAX_LEN = 200;

type Tok = { t: "num"; v: number } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  if (src.length > MAX_LEN) throw new CalcError("Expression is too long.");
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "$" || c === "\t") {
      i++;
      continue;
    }
    if ("+-*/()".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    if (c === "×" || c === "x") {
      out.push({ t: "op", v: "*" });
      i++;
      continue;
    }
    if (c === "÷") {
      out.push({ t: "op", v: "/" });
      i++;
      continue;
    }
    const m = /^(\d[\d,]*(?:\.\d+)?|\.\d+)(%?)/.exec(src.slice(i));
    if (!m) throw new CalcError(`Unexpected "${c}".`);
    const digits = m[1].replace(/,/g, "");
    let v = Number(digits);
    if (!Number.isFinite(v)) throw new CalcError("Number is out of range.");
    if (m[2] === "%") v = v / 100;
    out.push({ t: "num", v });
    i += m[0].length;
  }
  return out;
}

/** Evaluate an arithmetic expression. Throws CalcError on bad input or division by zero. */
export function evaluate(expr: string): number {
  const toks = tokenize(expr);
  let pos = 0;
  const peek = () => toks[pos];
  const take = () => toks[pos++];

  function primary(): number {
    const tok = take();
    if (!tok) throw new CalcError("Expression ended early.");
    if (tok.t === "num") return tok.v;
    if (tok.v === "(") {
      const v = sum();
      const close = take();
      if (!close || close.v !== ")") throw new CalcError("Missing closing parenthesis.");
      return v;
    }
    if (tok.v === "-") return -primary();
    if (tok.v === "+") return primary();
    throw new CalcError(`Unexpected "${tok.v}".`);
  }

  function product(): number {
    let v = primary();
    for (let tok = peek(); tok && tok.t === "op" && (tok.v === "*" || tok.v === "/"); tok = peek()) {
      take();
      const rhs = primary();
      if (tok.v === "/" && rhs === 0) throw new CalcError("Can't divide by zero.");
      v = tok.v === "*" ? v * rhs : v / rhs;
    }
    return v;
  }

  function sum(): number {
    let v = product();
    for (let tok = peek(); tok && tok.t === "op" && (tok.v === "+" || tok.v === "-"); tok = peek()) {
      take();
      const rhs = product();
      v = tok.v === "+" ? v + rhs : v - rhs;
    }
    return v;
  }

  if (toks.length === 0) throw new CalcError("Expression is empty.");
  const result = sum();
  if (pos !== toks.length) throw new CalcError("Couldn't read the whole expression.");
  if (!Number.isFinite(result)) throw new CalcError("Result is out of range.");
  return result;
}
