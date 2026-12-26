import { platformGroups, platformNames } from "../project/Catalog.js";
import { caseFunctions, checkCondition, comparisonOperators, conditionNames, logicOperators, televisionNames } from "./Conditions.js";
import type
{
    Attribute,
    Branch,
    CaseFunction,
    ComparisonOperator,
    Condition,
    Conditional,
    ConditionName,
    TelevisionName,
    Diagnostic,
    Document,
    Element,
    Guard,
    InvalidValue,
    ListValue,
    LogicOperator,
    Operand,
    Span,
    SyntaxChild,
    Token,
    TokenKind,
    Value
} from "./Syntax.js";

//Reads a .bechaml file into its lossless syntax tree. It never throws: every problem becomes a diagnostic, and reading
//goes on after it, so one pass reports all of a file's errors
export function parseBechaml(source: string): Document
{
    return new Parser(source).parseDocument();
}

//Reads one value on its own, such as a value typed into a form. The whole text has to be that one value
export function parseBechamlValue(text: string): { value: Value; diagnostics: readonly Diagnostic[] }
{
    return new Parser(text).parseSingleValue();
}

//A reference's names, split at its dots, a quoted name's quotes taken off: @Cassette."Cube.001".StartMotions is @Cassette,
//Cube.001 and StartMotions. A quoted name keeps the dots inside it
export function splitSegments(text: string): string[]
{
    return (text.match(/(?:@?"[^"]*"|[^.])+/g) ?? []).map(segment => segment.replace(/^(@?)"([^"]*)"$/, "$1$2"));
}

//Elements whose text is kept as it is instead of being read as a value. A slot's C++ signature may hold < and >
const rawTextElements = new Set(["Slot"]);

//Element names, attribute names (Colors:Hover) and references (Dictionary.Colors.Accent). Each place checks the shape
const nameExpression = /[A-Za-z_][A-Za-z0-9_]*(?:[.:][A-Za-z_][A-Za-z0-9_]*)*/y;
//Element names and references, which may also start with @ to name a widget: <@ButtonUp>, @ActualSlider.StepUp. A name a
//markup name can't be is quoted after the @ or a dot: <@"Cube.001">, @Cassette."Cube.001".StartMotions
const namedExpression = /(?:@"[^"\r\n]*"|@?[A-Za-z_][A-Za-z0-9_]*)(?:[.:](?:[A-Za-z_][A-Za-z0-9_]*|"[^"\r\n]*"))*/y;
//The one prefix an element name may have: Prefab:StepperSlider places a prefab
const prefabPrefix = "Prefab:";
const whitespaceExpression = /[ \t\r\n]+/y;
//Reads more than a number may be (.5, 5., 2px), so the mistake is reported as one
const numberExpression = /[-+]?[0-9.]+(?:[eE][-+]?[0-9]+)?[A-Za-z0-9_.]*/y;
const strictNumberExpression = /^-?[0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?$/;
const colorExpression = /#[0-9A-Za-z_]*/y;
//Where a run of text that fits nowhere ends
const unknownEndExpression = /[ \t\r\n<>{},"=/]/;

const stringEscapes: Record<string, string> = { "\"": "\"", "\\": "\\", "n": "\n", "t": "\t" };

//A condition's tags, <if …>, <elseif …>, <else> and <endif>, by the word after the <
const conditionTagExpression = /<(if|elseif|else|endif)(?![A-Za-z0-9_.:@"])/y;
type ConditionKeyword = "if" | "elseif" | "else" | "endif";
//A word in a condition. an operator, a name, a function, or a platform written bare
const wordExpression = /[A-Za-z_][A-Za-z0-9_]*/y;
const stateExpression = /@[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*/y;
//The platforms and groups a condition may write without quotes, as ExcludeOn took them
const barePlatforms = new Set([...platformNames, ...Object.keys(platformGroups)]);
//Logic operators by how tightly they bind, loosest first. nor and nand only ever join two sides
const logicLevels: readonly (readonly LogicOperator[])[] = [["or"], ["xor"], ["and", "nor", "nand"]];

//A branch while its elements are read; the guard of its elements points to it before it's finished
type OpenBranch = { -readonly [Key in keyof Branch]: Branch[Key] } & { elements: Element[]; children: SyntaxChild[] };

class Parser
{
    private readonly _source: string;
    private _position = 0;
    private readonly _diagnostics: Diagnostic[] = [];
    //The elements being read, innermost last, so a closing tag can tell which one it belongs to
    private readonly _openElementNames: string[] = [];
    //Whether a signal's value is being read (OnClick=…), the one place a slot may take values in parentheses
    private _isInSignal = false;
    //Every condition read, checked once the root says which kind of file this is
    private readonly _conditions: Condition[] = [];

    constructor(source: string)
    {
        this._source = source;
    }

    parseDocument(): Document
    {
        const children: SyntaxChild[] = [];
        let root: Element | undefined;

        if (this._source.startsWith("﻿"))
            children.push(this.take("ByteOrderMark", 1));

        for (;;)
        {
            this.skipTrivia(children, undefined);

            if (this.isAtEnd())
                break;

            if (this.isAt("<?"))
            {
                const end = this._source.indexOf("?>", this._position);
                const declaration = this.take("Unknown", (0 > end ? this._source.length : end + 2) - this._position);
                children.push(declaration);
                this.report(declaration, "An XML declaration isn't needed: .bechaml files are always UTF-8.");
                continue;
            }

            if (this.isAt("</"))
            {
                const closeName = this.closeTagNameAhead();
                this.report(this.parseCloseTag(children), "</" + closeName + "> closes nothing: no element is open here.");
                continue;
            }

            if (undefined !== this.conditionTagAhead())
            {
                const start = this._position;
                this.readConditionTags(children);
                this.report({ start: start, end: start + 1 }, "Conditions go inside the root element.");
                continue;
            }

            if (this.isAt("<"))
            {
                const element = this.parseElement(undefined);
                children.push(element);

                if (root)
                    this.report(element.nameToken ?? element, "A file has one root element; <" + element.name + "> is a second one.");
                else
                    root = element;

                continue;
            }

            const text = this.takeTextUntilTag();
            children.push(text);
            this.report(text, "Text can't go outside the root element.");
        }

        if (!root)
            this.report({ start: 0, end: 0 }, "The file has no root element. It needs one, such as <Scene>.");
        else
            this.checkPrefabs(root, true);

        for (const condition of this._conditions)
            this._diagnostics.push(...checkCondition(condition, root?.name ?? ""));

        return {
            kind: "Document",
            start: 0,
            end: this._source.length,
            children: children,
            source: this._source,
            root: root,
            diagnostics: this.sortedDiagnostics()
        };
    }

    //A prefab file's root <Prefab> needs its Name and holds one root container, besides its <Slot>s; <Prefab> starts no
    //other element. Whether the root container is a container is the generator's to say, as only the schema knows
    private checkPrefabs(element: Element, isRoot: boolean): void
    {
        if ("Prefab" === element.name)
        {
            const where = element.nameToken ?? element;

            if (!isRoot)
            {
                this.report(where, "<Prefab> only starts a prefab file; a prefab is placed as <Prefab:Name>, such as <Prefab:StepperSlider>.");
            }
            else
            {
                if (!element.attributes.some(attribute => "Name" === attribute.name))
                    this.report(where, "<Prefab> needs a Name, written as a string: Name=\"StepperSlider\".");

                const containers = element.elements.filter(child => "Slot" !== child.name);

                if (0 === containers.length)
                    this.report(where, "<Prefab> needs its root container inside it, such as <Lasagna>.");

                for (const extra of containers.slice(1))
                    this.report(extra.nameToken ?? extra, "A prefab holds one root container; put <" + extra.name + "> inside it.");
            }
        }

        for (const child of element.elements)
            this.checkPrefabs(child, false);
    }

    parseSingleValue(): { value: Value; diagnostics: readonly Diagnostic[] }
    {
        if (this.isAtEnd())
        {
            this.report({ start: 0, end: 0 }, "No value is given.");
            return { value: { kind: "Invalid", start: 0, end: 0, children: [] }, diagnostics: this.sortedDiagnostics() };
        }

        const value = this.parseValue();

        if (!this.isAtEnd())
            this.report({ start: this._position, end: this._source.length }, "Only one value can go here.");

        return { value: value, diagnostics: this.sortedDiagnostics() };
    }

    //At a "<" that isn't a closing tag, a comment or a condition's tag. guard: the branch it's written in, if it is
    private parseElement(guard: Guard | undefined): Element
    {
        const start = this._position;
        const children: SyntaxChild[] = [];
        const openTag = this.take("OpenTag", 1);
        children.push(openTag);

        let name = "";
        let nameToken: Token | undefined;
        const nameText = this.match(namedExpression);

        if (undefined === nameText)
        {
            this.report(openTag, "A tag needs a name after <.");
        }
        else
        {
            name = nameText;
            nameToken = this.take("Name", nameText.length);
            children.push(nameToken);
            const plainName = name.startsWith(prefabPrefix) ? name.slice(prefabPrefix.length) : name.replace(/^@/, "");
            const isPrefab = name.startsWith(prefabPrefix);
            const isQuoted = /^@"[^"]*"$/.test(name);

            //A colon names a color state, as in <RotateZ:Hover …/>. The generator checks the element takes one
            if (!isQuoted && (plainName.includes(".") || (isPrefab && plainName.includes(":")) || 1 < plainName.split(":").length - 1))
                this.report(nameToken, "<" + name + "> isn't an element name: names have no ., and a : only names a color state, as in <RotateZ:Hover>, or comes after Prefab. A part is an element of its own inside its widget, such as <Border> inside <Button>.");
        }

        const where = nameToken ?? openTag;
        const attributes: Attribute[] = [];
        const attributeNames = new Set<string>();
        let isSelfClosing = false;
        let hasContent = false;

        for (;;)
        {
            this.skipTrivia(children, "Comments can't go inside a tag.");

            if (this.isAtEnd())
            {
                this.report(where, "<" + name + "> isn't closed: > is missing.");
                break;
            }

            if (this.isAt("/>"))
            {
                children.push(this.take("SelfCloseTagEnd", 2));
                isSelfClosing = true;
                break;
            }

            if (this.isAt(">"))
            {
                children.push(this.take("TagEnd", 1));
                hasContent = true;
                break;
            }

            if (this.isAt("<"))
            {
                this.report(where, "<" + name + "> is missing its >.");
                break;
            }

            if (undefined !== this.match(nameExpression))
            {
                const [attribute, trailingTrivia] = this.parseAttribute();
                children.push(attribute, ...trailingTrivia);
                attributes.push(attribute);

                if (attributeNames.has(attribute.name))
                    this.report(attribute.children[0] ?? attribute, attribute.name + " is given twice on <" + name + ">.");

                attributeNames.add(attribute.name);
                continue;
            }

            //A value without its name and =, as in Height"720".
            if (this.isAt("\"") || this.isAt("{") || this.isAt("#"))
            {
                const previous = children.findLast(child => "Whitespace" !== child.kind);
                const stray = this.parseValue();
                children.push(stray);

                if (previous && "Attribute" === previous.kind && !previous.value)
                    this.report(stray, previous.name + " needs = before its value.");
                else
                    this.report(stray, "A value in a tag needs an attribute name and = before it.");

                continue;
            }

            const unknown = this.takeUnknown();
            children.push(unknown);

            if ("," === unknown.text)
                this.report(unknown, "Attributes are separated by spaces, not commas.");
            else
                this.report(unknown, unknown.text + " doesn't belong in <" + name + ">'s tag.");
        }

        const elements: Element[] = [];
        let value: Value | undefined;
        let rawText: Token | undefined;

        if (hasContent)
        {
            this._openElementNames.push(name);

            if (rawTextElements.has(name))
            {
                rawText = this.takeRawText(name);

                if (rawText)
                    children.push(rawText);
            }

            let hasReportedMix = false;
            let hasConditions = false;

            for (;;)
            {
                this.skipTrivia(children, undefined);

                if (this.isAtEnd())
                {
                    this.report(where, "<" + name + "> isn't closed: </" + name + "> is missing.");
                    break;
                }

                if (this.isAt("</"))
                {
                    const closeName = this.closeTagNameAhead();

                    if (closeName === name)
                    {
                        this.parseCloseTag(children);
                        break;
                    }

                    //It closes an outer element, so this one was left open; the outer one takes the tag.
                    if (this._openElementNames.includes(closeName))
                    {
                        this.report(where, "<" + name + "> isn't closed: </" + name + "> is missing before </" + closeName + ">.");
                        break;
                    }

                    this.report(this.parseCloseTag(children), "</" + closeName + "> closes nothing: <" + name + "> is open here.");
                    continue;
                }

                if (undefined !== this.conditionTagAhead())
                {
                    const start = this._position;
                    const conditional = this.readConditionTags(children);

                    if (conditional)
                    {
                        elements.push(...conditional.elements);
                        hasConditions = true;
                    }

                    if (value && !hasReportedMix)
                    {
                        this.report({ start: start, end: this._position }, "<" + name + "> holds either one value or elements, not both.");
                        hasReportedMix = true;
                    }

                    continue;
                }

                if (this.isAt("<"))
                {
                    const element = this.parseElement(undefined);
                    children.push(element);
                    elements.push(element);

                    if (value && !hasReportedMix)
                    {
                        this.report(element.nameToken ?? element, "<" + name + "> holds either one value or elements, not both.");
                        hasReportedMix = true;
                    }

                    continue;
                }

                const parsed = this.parseValue();
                children.push(parsed);

                if (0 < elements.length || hasConditions || value)
                {
                    if (!hasReportedMix)
                        this.report(parsed, value ? "<" + name + "> holds one value; this is a second one." : "<" + name + "> holds either one value or elements, not both.");

                    hasReportedMix = true;
                    continue;
                }

                value = parsed;
            }

            this._openElementNames.pop();
        }

        return {
            kind: "Element",
            start: start,
            end: this._position,
            children: children,
            name: name,
            nameToken: nameToken,
            attributes: attributes,
            elements: elements,
            value: value,
            rawText: rawText,
            isSelfClosing: isSelfClosing,
            guard: guard
        };
    }

    //Conditions

    //The word after < when a condition's tag starts here. <if …>, <elseif …>, <else>, <endif>
    private conditionTagAhead(): ConditionKeyword | undefined
    {
        conditionTagExpression.lastIndex = this._position;
        return conditionTagExpression.exec(this._source)?.[1] as ConditionKeyword | undefined;
    }

    //At a condition's tag, inside an element. An <if> is read up to its <endif> into children, and its elements are given
    //back with it; an <elseif>, <else> or <endif> with no <if> open is read as a mistake
    private readConditionTags(children: SyntaxChild[]): { elements: Element[] } | undefined
    {
        const keyword = this.conditionTagAhead();

        if ("if" === keyword)
        {
            const read = this.parseConditional(undefined);
            children.push(read.conditional);
            return { elements: read.elements };
        }

        const start = this._position;
        this.parseConditionTag(children);
        this.report({ start: start, end: this._position }, "<" + keyword + "> belongs to an <if>, and none is open here.");
        return undefined;
    }

    //At <if. Reads each branch's tag and elements, conditions inside them too, up to the <endif>. outer: the branch the
    //whole condition is written in, when it's inside another one
    private parseConditional(outer: Guard | undefined): { conditional: Conditional; elements: Element[] }
    {
        const start = this._position;
        const children: SyntaxChild[] = [];
        const branches: OpenBranch[] = [];
        const elements: Element[] = [];
        let elseBranch: OpenBranch | undefined;

        for (;;)
        {
            const branchChildren: SyntaxChild[] = [];
            const branchStart = this._position;
            const tag = this.parseConditionTag(branchChildren);
            const branch: OpenBranch = { kind: "Branch", start: branchStart, end: branchStart, children: branchChildren, keyword: tag.keyword as Branch["keyword"], condition: tag.condition, elements: [] };

            if (elseBranch)
                this.report({ start: branchStart, end: this._position }, "<" + tag.keyword + "> comes after <else>, which is the last branch.");

            if ("else" === tag.keyword)
                elseBranch = branch;

            const guard: Guard = { branch: branch, earlier: [...branches], outer: outer };
            branches.push(branch);
            const next = this.parseBranchContent(branch, elements, guard);
            branch.end = this._position;
            children.push(branch);

            if ("endif" === next)
            {
                this.parseConditionTag(children);
                break;
            }

            if ("elseif" === next || "else" === next)
                continue;

            this.report({ start: start, end: start + 3 }, "<if> isn't closed: <endif> is missing after its last branch.");
            break;
        }

        return { conditional: { kind: "Conditional", start: start, end: this._position, children: children, branches: branches }, elements: elements };
    }

    //A branch's elements and conditions, up to the next tag of its condition. Gives back that tag's word, or "close" at a
    //closing tag and "end" at the end of the file, both meaning the <endif> is missing
    private parseBranchContent(branch: OpenBranch, elements: Element[], guard: Guard): "elseif" | "else" | "endif" | "close" | "end"
    {
        for (;;)
        {
            this.skipTrivia(branch.children, undefined);

            if (this.isAtEnd())
                return "end";

            const keyword = this.conditionTagAhead();

            if ("if" === keyword)
            {
                const inner = this.parseConditional(guard);
                branch.children.push(inner.conditional);
                elements.push(...inner.elements);
                continue;
            }

            if (keyword)
                return keyword;

            if (this.isAt("</"))
                return "close";

            if (this.isAt("<"))
            {
                const element = this.parseElement(guard);
                branch.children.push(element);
                branch.elements.push(element);
                elements.push(element);
                continue;
            }

            const stray = this.parseValue();
            branch.children.push(stray);
            this.report(stray, "A condition's branch holds elements, not a value.");
        }
    }

    //At "<if", "<elseif", "<else" or "<endif": the tag, and the condition of an if or elseif
    private parseConditionTag(children: SyntaxChild[]): { keyword: ConditionKeyword; condition: Condition | undefined }
    {
        const openTag = this.take("OpenTag", 1);
        const keyword = this.match(wordExpression) as ConditionKeyword;
        const keywordToken = this.take("Keyword", keyword.length);
        children.push(openTag, keywordToken);
        const commentMistake = "Comments can't go inside a tag.";
        let condition: Condition | undefined;

        this.skipTrivia(children, commentMistake);

        if ("if" === keyword || "elseif" === keyword)
        {
            if (this.isAt(">") || this.isAt("/>") || this.isAtEnd())
            {
                this.report(keywordToken, "<" + keyword + "> needs a condition, such as <" + keyword + " TargetPlatform is \"Windows\">.");
            }
            else
            {
                const conditionStart = this._position;
                condition = this.parseCondition();

                //A condition with a mistake is read again below as text, so the tree keeps every character
                if (condition)
                {
                    children.push(condition);
                    this._conditions.push(condition);
                    this.skipTrivia(children, commentMistake);
                }
                else
                {
                    this._position = conditionStart;
                }
            }
        }

        //After a condition with a mistake the rest is part of it, reported already
        let hasReported = undefined === condition && ("if" === keyword || "elseif" === keyword);

        for (;;)
        {
            if (this.isAt(">"))
            {
                children.push(this.take("TagEnd", 1));
                break;
            }

            if (this.isAt("/>"))
            {
                const end = this.take("SelfCloseTagEnd", 2);
                children.push(end);
                this.report(end, "<" + keyword + "> ends with >: " + ("endif" === keyword ? "it closes the condition" : "its branch goes on up to the next <elseif>, <else> or <endif>") + ".");
                break;
            }

            if (this.isAtEnd() || this.isAt("<"))
            {
                this.report(keywordToken, "<" + keyword + "> isn't closed: > is missing.");
                break;
            }

            const unknown = this.takeUnknown();
            children.push(unknown);

            if (!hasReported)
                this.report(unknown, "else" === keyword || "endif" === keyword ? "<" + keyword + "> takes no condition." : unknown.text + " doesn't belong here: the condition ends before it.");

            hasReported = true;
            this.skipTrivia(children, hasReported ? undefined : commentMistake);
        }

        return { keyword: keyword, condition: condition };
    }

    //A whole condition: comparisons joined by and, or, xor, nor and nand. Undefined after a mistake, which is reported
    private parseCondition(): Condition | undefined
    {
        const first = this.parseComparison();

        if (!first)
            return undefined;

        const items: Condition[] = [first];
        const separators: SyntaxChild[][] = [];
        const operators: LogicOperator[] = [];

        for (;;)
        {
            const mark = this.mark();
            const separator: SyntaxChild[] = [];
            this.skipTrivia(separator, "Comments can't go inside a tag.");
            const word = this.match(wordExpression);

            if (undefined === word || !(logicOperators as readonly string[]).includes(word))
            {
                this.rewind(mark);
                break;
            }

            separator.push(this.take("Keyword", word.length));
            this.skipTrivia(separator, "Comments can't go inside a tag.");
            const next = this.parseComparison();

            if (!next)
                return undefined;

            items.push(next);
            separators.push(separator);
            operators.push(word as LogicOperator);
        }

        if (1 < operators.length && operators.some(operator => "nor" === operator || "nand" === operator))
        {
            this.report({ start: first.start, end: (items[items.length - 1] as Condition).end }, "nor and nand join exactly two sides; next to another operator they go in parentheses: (A nor B) and C.");
            return undefined;
        }

        return this.joinConditions(items, separators, operators, 0, items.length - 1);
    }

    //items[from] to items[to] joined by the operators between them, the loosest one splitting first, each level left to right
    private joinConditions(items: readonly Condition[], separators: readonly SyntaxChild[][], operators: readonly LogicOperator[], from: number, to: number): Condition
    {
        if (from === to)
            return items[from] as Condition;

        for (const level of logicLevels)
        {
            const splits = operators.map((operator, index) => index).filter(index => from <= index && to > index && level.includes(operators[index] as LogicOperator));

            if (0 === splits.length)
                continue;

            let left = this.joinConditions(items, separators, operators, from, splits[0] as number);

            splits.forEach((split, index) =>
            {
                const right = this.joinConditions(items, separators, operators, split + 1, index + 1 < splits.length ? splits[index + 1] as number : to);
                left = { kind: "Logic", start: left.start, end: right.end, children: [left, ...(separators[split] ?? []), right], operator: operators[split] as LogicOperator, left: left, right: right };
            });

            return left;
        }

        return items[from] as Condition;
    }

    //An operand, and the comparison it starts if an operator follows: TargetPlatform is "Windows"
    private parseComparison(): Condition | undefined
    {
        const left = this.parseOperand();

        if (!left)
            return undefined;

        const mark = this.mark();
        const children: SyntaxChild[] = [left];
        this.skipTrivia(children, "Comments can't go inside a tag.");
        const word = this.match(wordExpression);

        if (undefined === word || !(comparisonOperators as readonly string[]).includes(word))
        {
            this.rewind(mark);
            return left;
        }

        children.push(this.take("Keyword", word.length));
        this.skipTrivia(children, "Comments can't go inside a tag.");
        const right = this.parseOperand();

        if (!right)
            return undefined;

        children.push(right);
        return { kind: "Comparison", start: left.start, end: right.end, children: children, operator: word as ComparisonOperator, left: left, right: right };
    }

    //A name, a written value, ToLower(…) or ToUpper(…), or a condition in parentheses
    private parseOperand(): Operand | undefined
    {
        const start = this._position;

        if (this.isAt("("))
        {
            const children: SyntaxChild[] = [this.take("OpenParen", 1)];
            this.skipTrivia(children, "Comments can't go inside a tag.");
            const inner = this.parseCondition();

            if (!inner)
                return undefined;

            children.push(inner);
            this.skipTrivia(children, "Comments can't go inside a tag.");

            if (!this.isAt(")"))
            {
                this.report({ start: start, end: start + 1 }, "( isn't closed: ) is missing.");
                return undefined;
            }

            children.push(this.take("CloseParen", 1));
            return { kind: "Group", start: start, end: this._position, children: children, inner: inner };
        }

        if (this.isAt("\"") || this.isAt("{") || undefined !== this.match(numberExpression))
        {
            const value = this.parseValue();
            let literal: string | number | readonly number[] | undefined;

            if ("String" === value.kind || "Integer" === value.kind || "Float" === value.kind)
                literal = value.value;
            else if ("List" === value.kind && value.items.every(item => "Integer" === item.kind || "Float" === item.kind))
                literal = value.items.map(item => ("Integer" === item.kind || "Float" === item.kind) ? item.value : 0);
            else if ("List" === value.kind)
                this.report(value, "A list in a condition holds numbers, the ends of a range: { 1.3, 1.8 }.");

            return undefined === literal ? undefined : { kind: "Literal", start: start, end: this._position, children: [value], value: literal };
        }

        //@Music.IsPlaying: one of the scene's objects and a bool value it hands out
        if (this.isAt("@"))
        {
            const state = this.match(stateExpression);

            if (undefined === state)
            {
                this.report({ start: start, end: start + 1 }, "@ names a value of one of the scene's objects here: @Music.IsPlaying.");
                return undefined;
            }

            const [source = "", value = ""] = state.slice(1).split(".");
            const token = this.take("Name", state.length);
            return { kind: "State", start: start, end: this._position, children: [token], source: source, value: value };
        }

        const word = this.match(wordExpression);

        if (undefined === word)
        {
            this.report({ start: start, end: Math.min(start + 1, this._source.length) }, "A value is missing here: a name such as TargetPlatform, or a string such as \"Windows\".");
            return undefined;
        }

        if ((comparisonOperators as readonly string[]).includes(word) || (logicOperators as readonly string[]).includes(word))
        {
            this.report({ start: start, end: start + word.length }, "A value is missing before " + word + ".");
            return undefined;
        }

        if ("True" === word || "False" === word)
        {
            const token = this.take("Name", word.length);
            return { kind: "Literal", start: start, end: this._position, children: [token], value: "True" === word };
        }

        if ((caseFunctions as readonly string[]).includes(word))
        {
            const children: SyntaxChild[] = [this.take("Name", word.length)];
            this.skipTrivia(children, "Comments can't go inside a tag.");

            if (!this.isAt("("))
            {
                this.report({ start: start, end: start + word.length }, word + " takes its string in parentheses: " + word + "(TargetPlatform).");
                return undefined;
            }

            children.push(this.take("OpenParen", 1));
            this.skipTrivia(children, "Comments can't go inside a tag.");
            const argument = this.parseOperand();

            if (!argument)
                return undefined;

            children.push(argument);
            this.skipTrivia(children, "Comments can't go inside a tag.");

            if (!this.isAt(")"))
            {
                this.report({ start: start, end: start + word.length }, word + "( isn't closed: ) is missing.");
                return undefined;
            }

            children.push(this.take("CloseParen", 1));
            return { kind: "Call", start: start, end: this._position, children: children, function: word as CaseFunction, argument: argument };
        }

        const token = this.take("Name", word.length);

        if ((conditionNames as readonly string[]).includes(word))
            return { kind: "ConditionName", start: start, end: this._position, children: [token], name: word as ConditionName };

        if ((televisionNames as readonly string[]).includes(word))
            return { kind: "Television", start: start, end: this._position, children: [token], name: word as TelevisionName };

        if (barePlatforms.has(word))
            return { kind: "Literal", start: start, end: this._position, children: [token], value: word };

        this.report(token, word + " isn't a condition's name (" + [...conditionNames, ...televisionNames].join(", ") + ") or a platform; other text is quoted: \"" + word + "\".");
        return undefined;
    }

    private mark(): { position: number; diagnosticCount: number }
    {
        return { position: this._position, diagnosticCount: this._diagnostics.length };
    }

    //Back to where mark() was taken, dropping what was reported since
    private rewind(mark: { position: number; diagnosticCount: number }): void
    {
        this._position = mark.position;
        this._diagnostics.length = mark.diagnosticCount;
    }

    //Returns the attribute and the spaces after its name when no = follows: those belong to the tag, not the attribute.
    private parseAttribute(): [Attribute, SyntaxChild[]]
    {
        const start = this._position;
        const children: SyntaxChild[] = [];
        const nameToken = this.take("Name", (this.match(nameExpression) ?? "").length);
        children.push(nameToken);

        const name = nameToken.text;
        const [setter = "", state, ...extraStates] = name.split(":");

        if (name.includes("."))
            this.report(nameToken, name + " isn't an attribute name: attribute names have no dots.");
        else if (0 < extraStates.length)
            this.report(nameToken, name + " has more than one colon. A colon names one color state, as in Colors:Hover.");

        const trivia: SyntaxChild[] = [];
        const end = this._position;
        this.skipTrivia(trivia, "Comments can't go inside a tag.");

        if (!this.isAt("="))
            return [this.attribute(start, end, children, name, setter, state, undefined), trivia];

        children.push(...trivia, this.take("Equals", 1));
        this.skipTrivia(children, "Comments can't go inside a tag.");

        let value: Value | undefined;

        if (this.isAtEnd() || this.isAt(">") || this.isAt("/>") || this.isAt("<"))
        {
            this.report(nameToken, name + "= needs a value.");
        }
        else
        {
            this._isInSignal = /^On[A-Z]/.test(name);
            value = this.parseValue();
            this._isInSignal = false;
            children.push(value);
        }

        return [this.attribute(start, this._position, children, name, setter, state, value), []];
    }

    private attribute(start: number, end: number, children: SyntaxChild[], name: string, setter: string, state: string | undefined, value: Value | undefined): Attribute
    {
        return { kind: "Attribute", start: start, end: end, children: children, name: name, setter: setter, state: state, value: value };
    }

    //Called at text that isn't the end of the input.
    private parseValue(): Value
    {
        const character = this._source[this._position];

        if ("{" === character)
            return this.parseList();

        if ("\"" === character)
            return this.parseString();

        if ("#" === character)
            return this.parseColor();

        const number = this.match(numberExpression);

        if (undefined !== number)
            return this.parseNumber(number);

        const name = this.match(namedExpression);

        if (undefined !== name)
            return this.parseName(name);

        const unknown = this.takeUnknown();
        this.report(unknown, unknown.text + " isn't a value.");
        return this.invalid([unknown]);
    }

    private parseList(): ListValue
    {
        const start = this._position;
        const openBrace = this.take("OpenBrace", 1);
        const children: SyntaxChild[] = [openBrace];
        const items: Value[] = [];
        let isAfterComma = false;

        for (;;)
        {
            this.skipTrivia(children, "Comments can't go inside a list.");

            if (this.isAt("}"))
            {
                children.push(this.take("CloseBrace", 1));
                break;
            }

            if (this.isAtEnd() || this.isAt("<") || this.isAt(">") || this.isAt("/>"))
            {
                this.report(openBrace, "The list isn't closed: } is missing.");
                break;
            }

            if (this.isAt(","))
            {
                const comma = this.take("Comma", 1);
                children.push(comma);

                if (0 === items.length || isAfterComma)
                    this.report(comma, "A value is missing before this comma.");

                isAfterComma = true;
                continue;
            }

            const item = this.parseValue();
            children.push(item);

            if (0 < items.length && !isAfterComma)
                this.report(item, "A comma is missing between the list's values.");

            items.push(item);
            isAfterComma = false;
        }

        return { kind: "List", start: start, end: this._position, children: children, items: items };
    }

    private parseString(): Value
    {
        const start = this._position;
        let index = start + 1;
        let value = "";
        let isClosed = false;

        for (;;)
        {
            const character = this._source[index];

            if (undefined === character || "\n" === character || "\r" === character)
                break;

            if ("\"" === character)
            {
                ++index;
                isClosed = true;
                break;
            }

            if ("\\" !== character)
            {
                value += character;
                ++index;
                continue;
            }

            const escaped = this._source[index + 1];
            const resolved = undefined === escaped ? undefined : stringEscapes[escaped];

            if (undefined === escaped || "\n" === escaped || "\r" === escaped)
            {
                ++index;
                break;
            }

            if (undefined === resolved)
                this.report({ start: index, end: index + 2 }, "\\" + escaped + " isn't an escape. Strings know \\\", \\\\, \\n and \\t; paths take / instead of \\.");

            value += resolved ?? escaped;
            index += 2;
        }

        const token = this.take("String", index - start);

        if (!isClosed)
            this.report(token, "The string isn't closed: \" is missing before the end of the line.");

        return { kind: "String", start: start, end: this._position, children: [token], value: value };
    }

    private parseColor(): Value
    {
        const text = this.match(colorExpression) ?? "#";
        const token = this.take("Color", text.length);
        const digits = text.slice(1);

        if (!/^[0-9A-Fa-f]*$/.test(digits) || (6 !== digits.length && 8 !== digits.length))
        {
            this.report(token, text + " isn't a color: write # and 6 or 8 hex digits, #RRGGBB or #RRGGBBAA.");
            return this.invalid([token]);
        }

        const channel = (index: number) => Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16);

        return {
            kind: "Color",
            start: token.start,
            end: token.end,
            children: [token],
            red: channel(0),
            green: channel(1),
            blue: channel(2),
            alpha: 8 === digits.length ? channel(3) : 255
        };
    }

    private parseNumber(text: string): Value
    {
        const token = this.take("Number", text.length);

        if (!strictNumberExpression.test(text))
        {
            this.report(token, numberMistake(text));
            return this.invalid([token]);
        }

        const value = Number(text);

        if (/[.eE]/.test(text))
        {
            if (!Number.isFinite(value))
                this.report(token, text + " is too large for a number.");

            return { kind: "Float", start: token.start, end: token.end, children: [token], value: value };
        }

        if (!Number.isSafeInteger(value))
            this.report(token, text + " is too large for a whole number.");

        return { kind: "Integer", start: token.start, end: token.end, children: [token], value: value };
    }

    private parseName(text: string): Value
    {
        const token = this.take("Name", text.length);
        const segments = splitSegments(text);

        if ("True" === text || "False" === text)
            return { kind: "Bool", start: token.start, end: token.end, children: [token], value: "True" === text };

        if (segments.some(segment => segment.includes(":")) && !text.includes("\""))
            this.report(token, text + " isn't a value: a colon only goes in attribute names, as in Colors:Hover.");
        else if (text.startsWith("@") && 1 === segments.length && this._isInSignal)
            this.report(token, text + " names a widget; a value calls one of its functions, such as " + text + ".StepUp.");
        else if (text.startsWith("@") && 1 === segments.length)
            return { kind: "Reference", start: token.start, end: token.end, children: [token], segments: segments }; //a widget by its name: Widget=@HoverModel
        else if (/^(true|false)$/i.test(text))
            this.report(token, "Write " + text[0]?.toUpperCase() + text.slice(1).toLowerCase() + ": bools are True and False.");
        else if (1 === segments.length)
            this.report(token, text + " needs quotes: \"" + text + "\". Text and enum values are strings.");
        else if (this.isAt("("))
            return this.parseCall(token);
        else
            return { kind: "Reference", start: token.start, end: token.end, children: [token], segments: segments };

        return this.invalid([token]);
    }

    //At the "(" after a reference: the values a signal hands its slot, Slots.LoadScene(Scenes.MainScene)
    private parseCall(name: Token): Value
    {
        const openParen = this.take("OpenParen", 1);
        const children: SyntaxChild[] = [name, openParen];
        const items: Value[] = [];
        let isAfterComma = false;

        if (!this._isInSignal)
            this.report(openParen, "Values in parentheses only go with the slot a signal calls, as in OnClick=Slots.LoadScene(Scenes.MainScene).");

        for (;;)
        {
            this.skipTrivia(children, "Comments can't go inside a call.");

            if (this.isAt(")"))
            {
                children.push(this.take("CloseParen", 1));
                break;
            }

            if (this.isAtEnd() || this.isAt("<") || this.isAt(">") || this.isAt("/>"))
            {
                this.report(openParen, "The call isn't closed: ) is missing.");
                break;
            }

            if (this.isAt(","))
            {
                const comma = this.take("Comma", 1);
                children.push(comma);

                if (0 === items.length || isAfterComma)
                    this.report(comma, "A value is missing before this comma.");

                isAfterComma = true;
                continue;
            }

            const item = this.parseValue();
            children.push(item);

            if (0 < items.length && !isAfterComma)
                this.report(item, "A comma is missing between the call's values.");

            items.push(item);
            isAfterComma = false;
        }

        return { kind: "Reference", start: name.start, end: this._position, children: children, segments: splitSegments(name.text), arguments: items };
    }

    //At "</". Reads the closing tag into children and returns its span.
    private parseCloseTag(children: SyntaxChild[]): Span
    {
        const start = this._position;
        const openCloseTag = this.take("OpenCloseTag", 2);
        children.push(openCloseTag);

        const name = this.match(namedExpression);

        if (undefined !== name)
            children.push(this.take("Name", name.length));

        this.skipTrivia(children, "Comments can't go inside a tag.");

        if (this.isAt(">"))
            children.push(this.take("TagEnd", 1));
        else
            this.report(openCloseTag, "</" + (name ?? "") + " is missing its >.");

        return { start: start, end: this._position };
    }

    //The name of the closing tag at the position, without reading it.
    private closeTagNameAhead(): string
    {
        namedExpression.lastIndex = this._position + 2;
        return namedExpression.exec(this._source)?.[0] ?? "";
    }

    //Everything up to the element's closing tag. Undefined when the element is empty.
    private takeRawText(name: string): Token | undefined
    {
        let end = this._source.indexOf("</" + name, this._position);

        //</Slots isn't </Slot.
        while (0 <= end && /[A-Za-z0-9_.:]/.test(this._source[end + 2 + name.length] ?? ""))
            end = this._source.indexOf("</" + name, end + 1);

        if (0 > end)
            end = this._source.length;

        return end > this._position ? this.take("RawText", end - this._position) : undefined;
    }

    //Spaces, line breaks and comments. Where comments aren't allowed, they are still read, with an error.
    private skipTrivia(children: SyntaxChild[], commentMistake: string | undefined): void
    {
        for (;;)
        {
            const whitespace = this.match(whitespaceExpression);

            if (undefined !== whitespace)
            {
                children.push(this.take("Whitespace", whitespace.length));
                continue;
            }

            if (!this.isAt("<!--"))
                return;

            const end = this._source.indexOf("-->", this._position + 4);
            const comment = this.take("Comment", (0 > end ? this._source.length : end + 3) - this._position);
            children.push(comment);

            if (0 > end)
                this.report(comment, "The comment isn't closed: --> is missing.");
            else if (commentMistake)
                this.report(comment, commentMistake);
        }
    }

    //Text outside the root element, up to the next tag, without the spaces before it.
    private takeTextUntilTag(): Token
    {
        let end = this._source.indexOf("<", this._position + 1);

        if (0 > end)
            end = this._source.length;

        while (end - 1 > this._position && /[ \t\r\n]/.test(this._source[end - 1] ?? ""))
            --end;

        return this.take("Unknown", end - this._position);
    }

    //At least one character, then up to where a value, a tag or a list would go on.
    private takeUnknown(): Token
    {
        let end = this._position + 1;

        while (this._source.length > end && !unknownEndExpression.test(this._source[end] ?? ""))
            ++end;

        return this.take("Unknown", end - this._position);
    }

    private invalid(children: SyntaxChild[]): InvalidValue
    {
        const first = children[0];
        const last = children[children.length - 1];
        return { kind: "Invalid", start: first?.start ?? this._position, end: last?.end ?? this._position, children: children };
    }

    private take(kind: TokenKind, length: number): Token
    {
        const start = this._position;
        this._position += length;
        return { kind: kind, text: this._source.slice(start, this._position), start: start, end: this._position };
    }

    private match(expression: RegExp): string | undefined
    {
        expression.lastIndex = this._position;
        return expression.exec(this._source)?.[0];
    }

    private isAt(text: string): boolean
    {
        return this._source.startsWith(text, this._position);
    }

    private isAtEnd(): boolean
    {
        return this._source.length <= this._position;
    }

    private report(span: Span, message: string): void
    {
        this._diagnostics.push({ start: span.start, end: span.end, message: message });
    }

    private sortedDiagnostics(): Diagnostic[]
    {
        return [...this._diagnostics].sort((left, right) => left.start - right.start);
    }
}

//What a number-like text got wrong: .5, 5., +5 or 2px
function numberMistake(text: string): string
{
    if (/^[-+]?\.[0-9]/.test(text))
        return text + " needs a digit before the point: write " + text.replace(".", "0.") + ".";

    if (/^[-+]?[0-9]+\.(?![0-9])/.test(text))
        return text + " needs a digit after the point: write " + text.replace(".", ".0") + ".";

    if (text.startsWith("+"))
        return "Numbers have no + sign: write " + text.slice(1) + ".";

    return text + " isn't a number.";
}
