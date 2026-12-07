//A formula written as a string in the markup, such as a FormulaGrid's Values, turned into C++ when Roux generates
//(.bechaml/Plan.md 2.13): numbers, + - * /, parentheses, a leading minus, RetroFuturaGUI's Math functions and constants
//(Math.Sine(…), Math.Pi) and the variables the formula's struct names. Worked out in f64, handed over as f32.

//How many values each Math function takes, as RetroFuturaGUI's Math declares it
const mathFunctions: Readonly<Record<string, readonly number[]>> =
{
    Sine: [1],
    Cosine: [1],
    Tangent: [1],
    Cotangent: [1],
    ArcSine: [1],
    ArcCosine: [1],
    ArcTangent: [1, 2],
    Absolute: [1],
    Minimum: [2],
    Maximum: [2],
    Clamp: [3],
    Interpolate: [3],
    Floor: [1],
    FractionalPart: [1],
    SquareRoot: [1],
    Power: [2],
    Exponential: [1],
    Logarithm: [1, 2],
    CurrentTime: [0]
};

const mathConstants: readonly string[] = ["Pi", "Tau", "Euler", "GoldenRatio"];

//A mistake at its place in the formula's text
export interface FormulaProblem
{
    readonly start: number;
    readonly end: number;
    readonly message: string;
}

export interface FormulaResult
{
    readonly cpp: string; //the expression, in f64
    readonly usesVariables: boolean;
}

interface FormulaToken
{
    readonly kind: "Number" | "Name" | "Symbol";
    readonly text: string;
    readonly start: number;
}

class FormulaFailure extends Error
{
    constructor(readonly problem: FormulaProblem)
    {
        super(problem.message);
    }
}

//The formula as a C++ expression, its variables read through variables (variables._Column), or the first mistake in it
export function translateFormula(text: string, variables: Readonly<Record<string, string>>): FormulaResult | FormulaProblem
{
    try
    {
        return new FormulaReader(text, variables).read();
    }
    catch (error)
    {
        if (error instanceof FormulaFailure)
            return error.problem;

        throw error;
    }
}

export function isFormulaProblem(result: FormulaResult | FormulaProblem): result is FormulaProblem
{
    return "message" in result;
}

class FormulaReader
{
    private readonly _tokens: FormulaToken[];
    private _index = 0;
    private _usesVariables = false;

    constructor(private readonly _text: string, private readonly _variables: Readonly<Record<string, string>>)
    {
        this._tokens = this.tokenize();
    }

    read(): FormulaResult
    {
        if (0 === this._tokens.length)
            this.fail(0, this._text.length, "The formula is empty.");

        const cpp = this.readSum();
        const rest = this._tokens[this._index];

        if (rest)
            this.fail(rest.start, rest.start + rest.text.length, rest.text + " doesn't belong here: an operator (+ - * /) or the formula's end was expected.");

        return { cpp: cpp, usesVariables: this._usesVariables };
    }

    private tokenize(): FormulaToken[]
    {
        const tokens: FormulaToken[] = [];
        const pattern = /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/(),.]))/y;
        let position = 0;

        while (position < this._text.length)
        {
            if (/^\s*$/.test(this._text.slice(position)))
                break;

            pattern.lastIndex = position;
            const match = pattern.exec(this._text);

            if (!match)
            {
                const start = position + (/^\s*/.exec(this._text.slice(position))?.[0].length ?? 0);
                this.fail(start, start + 1, this._text[start] + " isn't part of a formula: numbers, + - * /, parentheses, Math.<Function>(…) and the variables go in one.");
            }

            const text = (match[1] ?? match[2] ?? match[3]) as string;
            const start = pattern.lastIndex - text.length;
            tokens.push({ kind: match[1] ? "Number" : match[2] ? "Name" : "Symbol", text: text, start: start });
            position = pattern.lastIndex;
        }

        return tokens;
    }

    //term (+ or - term)*
    private readSum(): string
    {
        let cpp = this.readProduct();

        for (let token = this.peek(); token && ("+" === token.text || "-" === token.text); token = this.peek())
        {
            this._index++;
            cpp += " " + token.text + " " + this.readProduct();
        }

        return cpp;
    }

    //factor (* or / factor)*
    private readProduct(): string
    {
        let cpp = this.readFactor();

        for (let token = this.peek(); token && ("*" === token.text || "/" === token.text); token = this.peek())
        {
            this._index++;
            cpp += " " + token.text + " " + this.readFactor();
        }

        return cpp;
    }

    //A number, a variable, Math.<Name>, a parenthesized formula, or any of these after a minus
    private readFactor(): string
    {
        const token = this.next("A value is missing at the formula's end.");

        if ("-" === token.text)
            return "-" + this.readFactor();

        if ("(" === token.text)
        {
            const inner = this.readSum();
            this.expect(")", token, "( isn't closed: ) is missing.");
            return "(" + inner + ")";
        }

        if ("Number" === token.kind)
            return /[.eE]/.test(token.text) ? token.text : token.text + ".0";

        if ("Name" !== token.kind)
            this.fail(token.start, token.start + token.text.length, "A value is missing before " + token.text + ".");

        if ("Math" === token.text)
            return this.readMath(token);

        const member = this._variables[token.text];

        if (!member)
        {
            const names = Object.keys(this._variables);
            this.fail(token.start, token.start + token.text.length, token.text + " isn't a variable of this formula" + (names.length ? " (" + names.join(", ") + ")" : "") + " or Math.<Function>.");
        }

        this._usesVariables = true;
        return "variables." + member;
    }

    //Math.Pi, or Math.Sine(…) with as many values as the function takes
    private readMath(math: FormulaToken): string
    {
        this.expect(".", math, "Math names a function or a constant after a dot: Math.Sine(30), Math.Pi.");
        const name = this.next("Math. needs a function or a constant's name: Math.Sine(30), Math.Pi.");

        if (mathConstants.includes(name.text))
            return "RetroFuturaGUI::Math::" + name.text;

        const counts = mathFunctions[name.text];

        if (!counts)
            this.fail(name.start, name.start + name.text.length, "Math has no " + name.text + ": " + [...Object.keys(mathFunctions), ...mathConstants].join(", ") + ".");

        const open = this.expect("(", name, name.text + " takes its values in parentheses: Math." + name.text + "(…).");
        const values: string[] = [];

        if (")" !== this.peek()?.text)
        {
            values.push(this.readSum());

            while ("," === this.peek()?.text)
            {
                this._index++;
                values.push(this.readSum());
            }
        }

        this.expect(")", open, "Math." + name.text + "( isn't closed: ) is missing.");

        if (!(counts as readonly number[]).includes(values.length))
            this.fail(name.start, name.start + name.text.length, "Math." + name.text + " takes " + (counts as readonly number[]).join(" or ") + " value" + (1 === (counts as readonly number[])[0] && 1 === (counts as readonly number[]).length ? "" : "s") + ", not " + values.length + ".");

        return "RetroFuturaGUI::Math::" + name.text + "(" + values.join(", ") + ")";
    }

    private peek(): FormulaToken | undefined
    {
        return this._tokens[this._index];
    }

    private next(missing: string): FormulaToken
    {
        const token = this._tokens[this._index++];

        if (!token)
            this.fail(this._text.length, this._text.length, missing);

        return token as FormulaToken;
    }

    private expect(text: string, after: FormulaToken, message: string): FormulaToken
    {
        const token = this._tokens[this._index];

        if (!token || text !== token.text)
            this.fail(token ? token.start : after.start, token ? token.start + token.text.length : after.start + after.text.length, message);

        this._index++;
        return token as FormulaToken;
    }

    private fail(start: number, end: number, message: string): never
    {
        throw new FormulaFailure({ start: start, end: end, message: message });
    }
}