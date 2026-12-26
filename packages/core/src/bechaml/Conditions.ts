//Conditions (.bechaml/Plan.md 2.10): what a condition's names may hold, the checks every file gets, and working a
//condition out for one platform. The parser reads them (Parser.ts); the generators turn the outcome into code
import { languageStandards, platformGroups, platformNames } from "../project/Catalog.js";
import type { CaseFunction, ComparisonOperator, Condition, ConditionName, Diagnostic, Guard, LogicOperator, Operand, Span, TelevisionName } from "./Syntax.js";

export const conditionNames: readonly ConditionName[] = ["TargetPlatform", "HostPlatform", "ProgrammingLanguage", "ProgrammingLanguageStandard", "Orientation"];
export const televisionNames: readonly TelevisionName[] = ["ProgressiveScan", "Widescreen", "RefreshRate"];
//0 where the app shows on no television, as on a PC
const refreshRates: readonly number[] = [0, 50, 60];
export const comparisonOperators: readonly ComparisonOperator[] = ["is", "not", "greater", "smaller", "atleast", "atmost", "between", "outside"];
export const logicOperators: readonly LogicOperator[] = ["and", "or", "xor", "nor", "nand"];
export const caseFunctions: readonly CaseFunction[] = ["ToLower", "ToUpper"];
export const orientations = ["Landscape", "Portrait"] as const;
export type Orientation = typeof orientations[number];

//The files about the build, which may read HostPlatform but not what they set themselves
const buildRoots = new Set(["Project", "ProjectUser", "Machine"]);

//What a condition is worked out against. One platform of the project, the computer Roux runs on, one orientation
export interface ConditionContext
{
    readonly targetPlatform: string;
    readonly hostPlatform: string;
    readonly language: string;
    readonly standard: string;
    readonly orientation: Orientation;
}

//The values a name may hold, as written: every platform and group, every language, every standard of any language
function namedValues(name: ConditionName): readonly string[]
{
    switch (name)
    {
        case "TargetPlatform":
        case "HostPlatform":
            return [...platformNames, ...Object.keys(platformGroups)];
        case "ProgrammingLanguage":
            return Object.keys(languageStandards);
        case "ProgrammingLanguageStandard":
            return [...new Set(Object.values(languageStandards).flat())];
        case "Orientation":
            return orientations;
    }
}

function describeValues(name: ConditionName): string
{
    switch (name)
    {
        case "TargetPlatform":
        case "HostPlatform":
            return "the platforms are " + platformNames.join(", ") + "; the groups " + Object.keys(platformGroups).join(", ");
        case "ProgrammingLanguage":
            return "the languages are " + Object.keys(languageStandards).join(", ");
        case "ProgrammingLanguageStandard":
            return "the standards are " + Object.entries(languageStandards).map(([language, standards]) => language + " " + standards.join(", ")).join("; ");
        case "Orientation":
            return "the orientations are " + orientations.join(" and ");
    }
}

type ValueType = "string" | "number" | "bool" | "list";

const ordering = new Set<ComparisonOperator>(["greater", "smaller", "atleast", "atmost"]);
const ranges = new Set<ComparisonOperator>(["between", "outside"]);

//Every mistake in the condition: Types that don't fit their operator, written values a name never holds, names the file's
//kind can't read (rootName: its root element)
export function checkCondition(condition: Condition, rootName: string): Diagnostic[]
{
    const diagnostics: Diagnostic[] = [];
    const report = (span: Span, message: string) => diagnostics.push({ start: span.start, end: span.end, message: message });

    const typeOf = (operand: Operand): ValueType | undefined =>
    {
        switch (operand.kind)
        {
            case "ConditionName":
            {
                if (buildRoots.has(rootName) && ("Orientation" === operand.name || "ProgrammingLanguage" === operand.name || "ProgrammingLanguageStandard" === operand.name))
                    report(operand, "Orientation" === operand.name ? "A " + rootName + " file is about the build, which has no orientation." : "A " + rootName + " file sets the language and its standard, so its conditions can't read " + operand.name + ".");
                else if (!buildRoots.has(rootName) && "HostPlatform" === operand.name)
                    report(operand, "HostPlatform only goes in the files about the build, such as Project.bechaml: an app built on Linux for Windows is the app built on Windows.");

                return "string";
            }
            case "Literal":
                return Array.isArray(operand.value) ? "list" : "boolean" === typeof operand.value ? "bool" : typeof operand.value as ValueType;
            case "Call":
            {
                const argument = typeOf(operand.argument);

                if (argument && "string" !== argument)
                    report(operand.argument, operand.function + " takes a string.");

                return "string";
            }
            case "Group":
                return check(operand.inner) ? "bool" : undefined;
            case "State":
                return "bool";
            case "Television":
                return "RefreshRate" === operand.name ? "number" : "bool";
        }
    };

    //Whether the condition gives a bool; reports why not
    const check = (node: Condition): boolean =>
    {
        if ("Logic" === node.kind)
        {
            const left = check(node.left);
            const right = check(node.right);
            return left && right;
        }

        if ("Comparison" !== node.kind)
        {
            const type = typeOf(node);

            if (type && "bool" !== type)
                report(node, "ConditionName" === node.kind ? node.name + " needs a comparison: " + node.name + " is \"…\"." : "A condition needs a comparison here, such as TargetPlatform is \"Windows\".");

            return "bool" === type;
        }

        const left = typeOf(node.left);
        const right = typeOf(node.right);

        if (!left || !right)
            return true;

        if (ranges.has(node.operator))
        {
            const range = node.right;
            const isRange = "Literal" === range.kind && Array.isArray(range.value) && 2 === range.value.length;

            if ("number" !== left)
                report(node.left, node.operator + " compares numbers; strings and bools only take is and not.");
            else if (!isRange)
                report(node.right, node.operator + " takes a list of two numbers, the range's ends: " + node.operator + " { 1.3, 1.8 }.");
            else
                checkRefreshRate(node.left, node.right, node.operator, report);

            return true;
        }

        if ("list" === left || "list" === right)
        {
            report("list" === left ? node.left : node.right, "A list only goes after between or outside.");
            return true;
        }

        if (ordering.has(node.operator) && ("number" !== left || "number" !== right))
        {
            report("number" !== left ? node.left : node.right, node.operator + " compares numbers; strings and bools only take is and not.");
            return true;
        }

        if (left !== right)
        {
            report(node, "is" === node.operator || "not" === node.operator ? "A " + left + " is compared with a " + right + " here; both sides need the same type." : node.operator + " compares two numbers.");
            return true;
        }

        checkWrittenValue(node.left, node.right, report);
        checkWrittenValue(node.right, node.left, report);
        checkRefreshRate(node.left, node.right, node.operator, report);
        checkRefreshRate(node.right, node.left, node.operator, report);
        return true;
    };

    check(condition);

    if (readsState(condition) && readsPlatform(condition))
        report(condition, "A condition reads either the platform or the app's state, not both: put one condition inside the other.");

    //The other files' generators work every branch out for a platform, where a branch of the app's state would always hold
    if (readsState(condition) && "" !== rootName && "Scene" !== rootName)
        report(condition, "A condition on the app's state only goes in a Scene, around the <@Name …> it sets.");

    return diagnostics;
}

//Whether the condition reads a value of the app's state, such as @Music.IsPlaying or ProgressiveScan, worked out while the app runs
export function readsState(condition: Condition): boolean
{
    switch (condition.kind)
    {
        case "Logic":
            return readsState(condition.left) || readsState(condition.right);
        case "Comparison":
            return readsState(condition.left) || readsState(condition.right);
        case "Call":
            return readsState(condition.argument);
        case "Group":
            return readsState(condition.inner);
        case "State":
        case "Television":
            return true;
        default:
            return false;
    }
}

//Whether the condition reads one of the names Roux works out when it generates, such as TargetPlatform
function readsPlatform(condition: Condition): boolean
{
    switch (condition.kind)
    {
        case "Logic":
            return readsPlatform(condition.left) || readsPlatform(condition.right);
        case "Comparison":
            return readsPlatform(condition.left) || readsPlatform(condition.right);
        case "Call":
            return readsPlatform(condition.argument);
        case "Group":
            return readsPlatform(condition.inner);
        case "ConditionName":
            return true;
        default:
            return false;
    }
}

//Whether the guard's branch belongs to a condition on the app's state: its own condition or one before it reads one
export function isStateGuard(guard: Guard): boolean
{
    return [guard.branch, ...guard.earlier].some(branch => undefined !== branch.condition && readsState(branch.condition));
}

//A name compared with a written string has to hold it some time: "Windws" never matches. A case function on the name's
//side is applied to its values as well, so "windows" is ToLower(TargetPlatform) is fine
function checkWrittenValue(named: Operand, written: Operand, report: (span: Span, message: string) => void): void
{
    if ("Literal" !== written.kind || "string" !== typeof written.value)
        return;

    const functions: CaseFunction[] = [];
    let inner: Operand = named;

    while ("Call" === inner.kind)
    {
        functions.unshift(inner.function);
        inner = inner.argument;
    }

    if ("ConditionName" !== inner.kind)
        return;

    const values = namedValues(inner.name).map(value => applyCase(value, functions));

    if (!values.includes(written.value))
        report(written, JSON.stringify(written.value) + " is never " + (0 < functions.length ? "what " + functions.join("(") + "(" + inner.name + ")".repeat(functions.length) + " gives" : inner.name) + ": " + describeValues(inner.name) + ".");
}

//A number compared with RefreshRate is one it can be. 55 never matches and a range's ends are whole numbers
function checkRefreshRate(named: Operand, written: Operand, operator: ComparisonOperator, report: (span: Span, message: string) => void): void
{
    if ("Television" !== named.kind || "RefreshRate" !== named.name || "Literal" !== written.kind)
        return;

    const numbers = Array.isArray(written.value) ? written.value as readonly number[] : [written.value as number];
    const isEquality = "is" === operator || "not" === operator;

    if (numbers.some(number => isEquality ? !refreshRates.includes(number) : !Number.isInteger(number) || 0 > number))
        report(written, isEquality ? "RefreshRate is never " + numbers.join(", ") + ": it's 50 or 60, or 0 without a television." : "RefreshRate is compared with whole numbers from 0 up.");
}

function applyCase(value: string, functions: readonly CaseFunction[]): string
{
    return functions.reduce((text, caseFunction) => "ToLower" === caseFunction ? text.toLowerCase() : text.toUpperCase(), value);
}

//A string at evaluation, with the other values it also counts as: Windows is Desktop as well
interface StringValue
{
    readonly text: string;
    readonly alsoMatches: readonly string[];
}

type Evaluated = StringValue | number | boolean | readonly number[];

function platformValue(platform: string): StringValue
{
    return { text: platform, alsoMatches: Object.entries(platformGroups).filter(([, members]) => members.includes(platform)).map(([group]) => group) };
}

function evaluateOperand(operand: Operand, context: ConditionContext): Evaluated
{
    switch (operand.kind)
    {
        case "ConditionName":
            switch (operand.name)
            {
                case "TargetPlatform":
                    return platformValue(context.targetPlatform);
                case "HostPlatform":
                    return platformValue(context.hostPlatform);
                case "ProgrammingLanguage":
                    return { text: context.language, alsoMatches: [] };
                case "ProgrammingLanguageStandard":
                    return { text: context.standard, alsoMatches: [] };
                case "Orientation":
                    return { text: context.orientation, alsoMatches: [] };
            }
            break;
        case "Literal":
            return "string" === typeof operand.value ? { text: operand.value, alsoMatches: [] } : operand.value;
        case "Call":
        {
            const argument = evaluateOperand(operand.argument, context);

            if (!isString(argument))
                return argument;

            return { text: applyCase(argument.text, [operand.function]), alsoMatches: argument.alsoMatches.map(text => applyCase(text, [operand.function])) };
        }
        case "Group":
            return evaluateCondition(operand.inner, context);
        case "State":
        case "Television":
            return true; //never asked. A condition on the app's state isn't worked out for a platform
    }
}

function isString(value: Evaluated): value is StringValue
{
    return "object" === typeof value && !Array.isArray(value);
}

function equals(left: Evaluated, right: Evaluated): boolean
{
    if (isString(left) && isString(right))
        return left.text === right.text || left.alsoMatches.includes(right.text) || right.alsoMatches.includes(left.text);

    return left === right;
}

//Whether the condition holds. It has been checked, so the types fit
export function evaluateCondition(condition: Condition, context: ConditionContext): boolean
{
    if ("Logic" === condition.kind)
    {
        const left = evaluateCondition(condition.left, context);
        const right = evaluateCondition(condition.right, context);

        switch (condition.operator)
        {
            case "and":
                return left && right;
            case "or":
                return left || right;
            case "xor":
                return left !== right;
            case "nor":
                return !left && !right;
            case "nand":
                return !(left && right);
        }
    }

    if ("Comparison" !== condition.kind)
        return true === evaluateOperand(condition, context);

    const left = evaluateOperand(condition.left, context);
    const right = evaluateOperand(condition.right, context);
    const number = (value: Evaluated) => "number" === typeof value ? value : Number.NaN;

    switch (condition.operator)
    {
        case "is":
            return equals(left, right);
        case "not":
            return !equals(left, right);
        case "greater":
            return number(left) > number(right);
        case "smaller":
            return number(left) < number(right);
        case "atleast":
            return number(left) >= number(right);
        case "atmost":
            return number(left) <= number(right);
        case "between":
        case "outside":
        {
            const [low = Number.NaN, high = Number.NaN] = Array.isArray(right) ? right as readonly number[] : [];
            const inside = number(left) >= low && number(left) <= high;
            return "between" === condition.operator ? inside : !inside;
        }
    }
}

//Whether an element in the guard's branch is there: the branches before its own don't hold, its own does, and so does
//the branch the whole condition sits in
export function guardHolds(guard: Guard | undefined, context: ConditionContext): boolean
{
    if (!guard)
        return true;

    if (!guardHolds(guard.outer, context))
        return false;

    //A condition on the app's state is worked out while the app runs. On a platform, every branch of it may hold
    if (isStateGuard(guard))
        return true;

    if (guard.earlier.some(branch => branch.condition && evaluateCondition(branch.condition, context)))
        return false;

    return !guard.branch.condition || evaluateCondition(guard.branch.condition, context);
}

//The platform Roux runs on, by its name in the catalog
export function hostPlatformName(): string
{
    switch (process.platform)
    {
        case "win32":
            return "Windows";
        case "darwin":
            return "macOS";
        default:
            return "Linux";
    }
}