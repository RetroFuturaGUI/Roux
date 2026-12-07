import assert from "node:assert/strict";
import { test } from "node:test";
import { isFormulaProblem, translateFormula, type FormulaProblem, type FormulaResult } from "../generate/Formula.js";

const variables = { Column: "_Column", Row: "_Row" };

function translated(text: string): FormulaResult
{
    const result = translateFormula(text, variables);
    assert.ok(!isFormulaProblem(result), isFormulaProblem(result) ? result.message : "");
    return result as FormulaResult;
}

function problem(text: string): FormulaProblem
{
    const result = translateFormula(text, variables);
    assert.ok(isFormulaProblem(result), text + " should be a mistake");
    return result as FormulaProblem;
}

test("turns a formula into C++ in f64: numbers as doubles, Math's functions and constants, the variables through their struct", () =>
{
    assert.deepEqual(translated("0.5 + 0.35 * Math.Sine(720 * Column - 17 * Row + Math.CurrentTime() * 0.1)"),
    {
        cpp: "0.5 + 0.35 * RetroFuturaGUI::Math::Sine(720.0 * variables._Column - 17.0 * variables._Row + RetroFuturaGUI::Math::CurrentTime() * 0.1)",
        usesVariables: true
    });
    assert.deepEqual(translated("-(Math.Pi / 2) * Math.ArcTangent(1, 2)"), { cpp: "-(RetroFuturaGUI::Math::Pi / 2.0) * RetroFuturaGUI::Math::ArcTangent(1.0, 2.0)", usesVariables: false });
    assert.deepEqual(translated("Math.GoldenRatio * 2"), { cpp: "RetroFuturaGUI::Math::GoldenRatio * 2.0", usesVariables: false });
    assert.equal(translated("1e-3").cpp, "1e-3", "an exponent already makes a double");
});

test("reports a formula's mistakes at their place: unknown names, the wrong number of values, what's missing", () =>
{
    assert.deepEqual(problem("Math.Sin(30)"), { start: 5, end: 8, message: "Math has no Sin: Sine, Cosine, Tangent, Cotangent, ArcSine, ArcCosine, ArcTangent, Absolute, Minimum, Maximum, Clamp, Interpolate, Floor, FractionalPart, SquareRoot, Power, Exponential, Logarithm, CurrentTime, Pi, Tau, Euler, GoldenRatio." });
    assert.equal(problem("Math.Clamp(1, 2)").message, "Math.Clamp takes 3 values, not 2.");
    assert.equal(problem("Math.Logarithm()").message, "Math.Logarithm takes 1 or 2 values, not 0.");
    assert.deepEqual(problem("2 * Time"), { start: 4, end: 8, message: "Time isn't a variable of this formula (Column, Row) or Math.<Function>." });
    assert.equal(problem("(1 + 2").message, "( isn't closed: ) is missing.");
    assert.equal(problem("1 +").message, "A value is missing at the formula's end.");
    assert.equal(problem("1 2").message, "2 doesn't belong here: an operator (+ - * /) or the formula's end was expected.");
    assert.equal(problem("1 % 2").message, "% isn't part of a formula: numbers, + - * /, parentheses, Math.<Function>(…) and the variables go in one.");
    assert.equal(problem("").message, "The formula is empty.");
});