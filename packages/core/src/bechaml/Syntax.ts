//The syntax tree of a .bechaml file. It is lossless: every character of the file sits in exactly one token, spaces and
//comments included, so printing the tree gives back the file byte for byte, even when it has errors

export type TokenKind =
    | "ByteOrderMark"
    | "Whitespace"
    | "Comment"
    | "OpenTag"         //"<"
    | "OpenCloseTag"    //"</"
    | "TagEnd"          //">"
    | "SelfCloseTagEnd" //"/>"
    | "Equals"
    | "Comma"
    | "OpenBrace"
    | "CloseBrace"
    | "OpenParen"       //"(" after a slot a signal calls: Slots.LoadScene(Scenes.MainScene)
    | "CloseParen"
    | "Name"            //Button, Colors:Hover, Dictionary.Colors.Accent
    | "Keyword"         //if, elseif, else and endif in their tags, and a condition's operators: is, and, ...
    | "String"
    | "Number"
    | "Color"
    | "RawText"         //A <Slot>'s C++ signature
    | "Unknown";        //Text that fits nowhere; it always comes with a diagnostic

//Offsets count UTF-16 code units from the start of the file, as JavaScript strings do
export interface Span
{
    readonly start: number;
    readonly end: number;
}

export interface Token extends Span
{
    readonly kind: TokenKind;
    readonly text: string;
}

export interface Diagnostic extends Span
{
    readonly message: string;
}

export type SyntaxNode = Document | Element | Attribute | Value | Conditional | Branch | Condition | Operand;
export type SyntaxChild = SyntaxNode | Token;

interface NodeBase extends Span
{
    //Tokens and nodes in the order they appear, covering the node's span without gaps
    readonly children: readonly SyntaxChild[];
}

export interface Document extends NodeBase
{
    readonly kind: "Document";
    readonly source: string;
    readonly root: Element | undefined;
    readonly diagnostics: readonly Diagnostic[];
}

export interface Element extends NodeBase
{
    readonly kind: "Element";
    readonly name: string;
    readonly nameToken: Token | undefined;
    readonly attributes: readonly Attribute[];
    //Every element inside it, those in its conditions' branches too, in the file's order. Those carry their guard
    readonly elements: readonly Element[];
    //The branch it's written in, when it's inside a condition of its parent element; undefined when it's always there
    readonly guard: Guard | undefined;
    //The element's text as a value: <Version>"0.1.0"</Version>. Undefined for an empty element
    readonly value: Value | undefined;
    //The raw text of an element that holds one, such as <Slot>void Print()</Slot>
    readonly rawText: Token | undefined;
    readonly isSelfClosing: boolean;
}

export interface Attribute extends NodeBase
{
    readonly kind: "Attribute";
    //The whole name, "Colors:Hover"
    readonly name: string;
    //The part before the colon, "Colors"
    readonly setter: string;
    //The color state after the colon, "Hover", if there is one
    readonly state: string | undefined;
    //Undefined for a bare attribute such as Async, which means True
    readonly value: Value | undefined;
}

export type Value =
    | BoolValue
    | IntegerValue
    | FloatValue
    | StringValue
    | ColorValue
    | ListValue
    | ReferenceValue
    | InvalidValue;

export interface BoolValue extends NodeBase
{
    readonly kind: "Bool";
    readonly value: boolean;
}

export interface IntegerValue extends NodeBase
{
    readonly kind: "Integer";
    readonly value: number;
}

export interface FloatValue extends NodeBase
{
    readonly kind: "Float";
    readonly value: number;
}

export interface StringValue extends NodeBase
{
    readonly kind: "String";
    readonly value: string;
}

//Each channel from 0 to 255; alpha is 255 when the color has six digits
export interface ColorValue extends NodeBase
{
    readonly kind: "Color";
    readonly red: number;
    readonly green: number;
    readonly blue: number;
    readonly alpha: number;
}

export interface ListValue extends NodeBase
{
    readonly kind: "List";
    readonly items: readonly Value[];
}

//Dictionary.Colors.Accent is { "Dictionary", "Colors", "Accent" }
export interface ReferenceValue extends NodeBase
{
    readonly kind: "Reference";
    readonly segments: readonly string[];
    //The values a signal hands its slot, Slots.LoadScene(Scenes.MainScene). Only a signal's value has them.
    readonly arguments?: readonly Value[];
}

//Where a value should be but the text isn't one. It always comes with a diagnostic
export interface InvalidValue extends NodeBase
{
    readonly kind: "Invalid";
}

//Conditions (.bechaml/Plan.md 2.10). <if …>, any <elseif …>, an <else> and <endif>, around elements
export interface Conditional extends NodeBase
{
    readonly kind: "Conditional";
    readonly branches: readonly Branch[];
}

export interface Branch extends NodeBase
{
    readonly kind: "Branch";
    readonly keyword: "if" | "elseif" | "else";
    //Undefined for <else>, and where the condition couldn't be read
    readonly condition: Condition | undefined;
    //The elements written straight in the branch; those of a condition inside it are in that condition's branches
    readonly elements: readonly Element[];
}

//Where an element is in a condition: its branch, the branches before it, which don't hold where it is, and the branch the
//whole condition is written in, if it's inside another condition of the same element
export interface Guard
{
    readonly branch: Branch;
    readonly earlier: readonly Branch[];
    readonly outer: Guard | undefined;
}

export type ConditionName = "TargetPlatform" | "HostPlatform" | "ProgrammingLanguage" | "ProgrammingLanguageStandard" | "Orientation";
//What a console shows on its television, read while the app runs (.bechaml/Plan.md 2.16)
export type TelevisionName = "ProgressiveScan" | "Widescreen" | "RefreshRate";
export type ComparisonOperator = "is" | "not" | "greater" | "smaller" | "atleast" | "atmost" | "between" | "outside";
export type LogicOperator = "and" | "or" | "xor" | "nor" | "nand";
export type CaseFunction = "ToLower" | "ToUpper";

export type Condition = Comparison | Logic | Operand;

//TargetPlatform is "Windows"
export interface Comparison extends NodeBase
{
    readonly kind: "Comparison";
    readonly operator: ComparisonOperator;
    readonly left: Operand;
    readonly right: Operand;
}

//A and B
export interface Logic extends NodeBase
{
    readonly kind: "Logic";
    readonly operator: LogicOperator;
    readonly left: Condition;
    readonly right: Condition;
}

export type Operand = NameOperand | LiteralOperand | CallOperand | GroupOperand | StateOperand | TelevisionOperand;

export interface NameOperand extends NodeBase
{
    readonly kind: "ConditionName";
    readonly name: ConditionName;
}

//"Windows", 17, True, { 1.3, 1.8 }, or a platform written bare: Android
export interface LiteralOperand extends NodeBase
{
    readonly kind: "Literal";
    readonly value: string | number | boolean | readonly number[];
}

//ToLower(TargetPlatform)
export interface CallOperand extends NodeBase
{
    readonly kind: "Call";
    readonly function: CaseFunction;
    readonly argument: Operand;
}

//@Music.IsPlaying: a bool value of one of the scene's objects, read while the app runs (.bechaml/Plan.md 2.13)
export interface StateOperand extends NodeBase
{
    readonly kind: "State";
    readonly source: string; //Music
    readonly value: string; //IsPlaying
}

//ProgressiveScan, Widescreen or RefreshRate
export interface TelevisionOperand extends NodeBase
{
    readonly kind: "Television";
    readonly name: TelevisionName;
}

//(A nor B)
export interface GroupOperand extends NodeBase
{
    readonly kind: "Group";
    readonly inner: Condition;
}

export function isToken(child: SyntaxChild): child is Token
{
    return !("children" in child);
}

//Gives back the node's text exactly as it was read
export function printSyntax(node: SyntaxChild): string
{
    if (isToken(node))
        return node.text;

    let text = "";

    for (const child of node.children)
        text += printSyntax(child);

    return text;
}