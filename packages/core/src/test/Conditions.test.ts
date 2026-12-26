import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateCondition, guardHolds, type ConditionContext } from "../bechaml/Conditions.js";
import { LineMap } from "../bechaml/LineMap.js";
import { parseBechaml } from "../bechaml/Parser.js";
import { isToken, printSyntax, type Condition, type Element, type SyntaxChild } from "../bechaml/Syntax.js";

//"line:column message" for each diagnostic
function errors(source: string): string[]
{
    const lineMap = new LineMap(source);

    return parseBechaml(source).diagnostics.map(diagnostic =>
    {
        const position = lineMap.position(diagnostic.start);
        return position.line + ":" + position.column + " " + diagnostic.message;
    });
}

//Every node's children follow each other without gaps, so printing the tree gives back the file
function assertLossless(source: string): void
{
    const document = parseBechaml(source);
    assert.equal(printSyntax(document), source);

    const visit = (node: SyntaxChild) =>
    {
        assert.equal(source.slice(node.start, node.end), printSyntax(node));

        if (isToken(node))
            return;

        let position = node.start;

        for (const child of node.children)
        {
            assert.equal(child.start, position);
            visit(child);
            position = child.end;
        }

        assert.equal(position, node.end);
    };

    visit(document);
}

function context(targetPlatform: string, orientation: "Landscape" | "Portrait" = "Landscape"): ConditionContext
{
    return { targetPlatform: targetPlatform, hostPlatform: "Windows", language: "C++", standard: "23", orientation: orientation };
}

//The condition of the scene's first <if>, read from <Scene><if …><endif></Scene>
function condition(text: string): Condition
{
    const source = "<Scene>\n    <if " + text + ">\n    <endif>\n</Scene>";
    assert.deepEqual(errors(source), []);
    const root = parseBechaml(source).root;
    const conditional = root?.children.find(child => !isToken(child) && "Conditional" === child.kind);
    assert.ok(conditional && !isToken(conditional) && "Conditional" === conditional.kind);
    const found = conditional.branches[0]?.condition;
    assert.ok(found);
    return found;
}

const scene =
`<Scene Name="MainScene">
    <Lasagna Name="RootLasagna" Rows=3 Columns=1 Layers=1>
        <if TargetPlatform is Android>
            <Button Name="Back" Row=0 Column=0/>
        <elseif TargetPlatform is "Desktop" and ProgrammingLanguage not "Python">
            <Button Name="Close" Row=0 Column=0/>
            <if Orientation is "Portrait">
                <Label Name="Hint" Row=1 Column=0/>
            <endif>
        <else>
            <Label Name="Nothing" Row=0 Column=0/>
        <endif>
        <Label Name="Always" Row=2 Column=0/>
    </Lasagna>
</Scene>`;

test("reads branches into the element's elements, each with its guard", () =>
{
    assert.deepEqual(errors(scene), []);
    assertLossless(scene);

    const lasagna = parseBechaml(scene).root?.elements[0] as Element;
    assert.deepEqual(lasagna.elements.map(child => child.name + ":" + (child.attributes[0]?.value?.kind === "String" ? (child.attributes[0].value as { value: string }).value : "")), ["Button:Back", "Button:Close", "Label:Hint", "Label:Nothing", "Label:Always"]);

    const named = (name: string) => lasagna.elements.find(child => child.attributes.some(attribute => "Name" === attribute.name && "String" === attribute.value?.kind && name === attribute.value.value)) as Element;
    const holdsOn = (name: string, platform: string, orientation: "Landscape" | "Portrait" = "Landscape") => guardHolds(named(name).guard, context(platform, orientation));

    assert.equal(named("Always").guard, undefined);
    assert.ok(holdsOn("Back", "Android"));
    assert.ok(!holdsOn("Back", "Windows"));
    assert.ok(holdsOn("Close", "Linux"));
    assert.ok(!holdsOn("Close", "Android"), "an earlier branch held");
    assert.ok(holdsOn("Hint", "Windows", "Portrait"));
    assert.ok(!holdsOn("Hint", "Windows", "Landscape"));
    assert.ok(!holdsOn("Hint", "Android", "Portrait"), "its outer branch doesn't hold");
    assert.ok(holdsOn("Nothing", "Wii"));
    assert.ok(!holdsOn("Nothing", "Android"));
});

test("binds and before xor before or, and compares before both", () =>
{
    const mixed = condition("TargetPlatform is \"Windows\" or TargetPlatform is \"Linux\" and Orientation is \"Portrait\"");
    assert.ok("Logic" === mixed.kind && "or" === mixed.operator && "Logic" === mixed.right.kind && "and" === mixed.right.operator);
    assert.ok(evaluateCondition(mixed, context("Windows")));
    assert.ok(!evaluateCondition(mixed, context("Linux")));
    assert.ok(evaluateCondition(mixed, context("Linux", "Portrait")));

    const exclusive = condition("TargetPlatform is Desktop xor TargetPlatform is Windows");
    assert.ok(evaluateCondition(exclusive, context("Linux")));
    assert.ok(!evaluateCondition(exclusive, context("Windows")));
    assert.ok(!evaluateCondition(exclusive, context("Wii")));
});

test("groups with parentheses, the user's example", () =>
{
    const grouped = condition("(TargetPlatform is \"Windows\" nor ProgrammingLanguage is \"C++\") nand ProgrammingLanguageStandard is \"17\"");
    assert.ok("Logic" === grouped.kind && "nand" === grouped.operator && "Group" === grouped.left.kind);
    assert.ok(evaluateCondition(grouped, context("Linux")));
});

test("compares with case functions on either side, and numbers in ranges", () =>
{
    assert.ok(evaluateCondition(condition("\"windows\" is ToLower(TargetPlatform)"), context("Windows")));
    assert.ok(evaluateCondition(condition("ToUpper(TargetPlatform) is \"DESKTOP\""), context("macOS")));
    assert.ok(evaluateCondition(condition("1.5 between { 1.3, 1.8 }"), context("Windows")));
    assert.ok(evaluateCondition(condition("2 outside { 1.3, 1.8 }"), context("Windows")));
    assert.ok(evaluateCondition(condition("(TargetPlatform is \"Wii\") is False"), context("Windows")));
});

test("reports what a condition gets wrong", () =>
{
    const mistakes = (text: string) => errors("<Scene>\n    <if " + text + ">\n    <endif>\n</Scene>").map(error => error.replace(/^\d+:\d+ /, ""));

    assert.match(mistakes("TargetPlatform is \"Windws\"")[0] ?? "", /"Windws" is never TargetPlatform/);
    assert.match(mistakes("\"windws\" is ToLower(TargetPlatform)")[0] ?? "", /is never what ToLower\(TargetPlatform\) gives/);
    assert.match(mistakes("TargetPlatform greater \"Wii\"")[0] ?? "", /compares numbers/);
    assert.match(mistakes("ProgrammingLanguageStandard atleast \"17\"")[0] ?? "", /compares numbers/);
    assert.match(mistakes("TargetPlatform")[0] ?? "", /needs a comparison/);
    assert.match(mistakes("TargetPlatform is Windws")[0] ?? "", /isn't a condition's name/);
    assert.match(mistakes("A is \"x\" nor B is \"y\" and C is \"z\"")[0] ?? "", /isn't a condition's name/);
    assert.match(mistakes("TargetPlatform is Wii nor TargetPlatform is Linux and Orientation is Portrait")[0] ?? "", /isn't a condition's name|nor and nand join exactly two sides/);
    assert.match(mistakes("TargetPlatform is \"Wii\" nor TargetPlatform is \"Linux\" and Orientation is \"Portrait\"")[0] ?? "", /nor and nand join exactly two sides/);
    assert.match(mistakes("1 between 2")[0] ?? "", /a list of two numbers/);
    assert.match(mistakes("HostPlatform is \"Windows\"")[0] ?? "", /HostPlatform only goes in the files about the build/);
    assert.match(mistakes("TargetPlatform is \"Windows\" Linux")[0] ?? "", /doesn't belong here/);
});

test("checks which names a file's kind may read", () =>
{
    const project = (text: string) => errors("<Project>\n    <if " + text + ">\n    <endif>\n</Project>").map(error => error.replace(/^\d+:\d+ /, ""));

    assert.deepEqual(project("HostPlatform is \"Linux\""), []);
    assert.match(project("Orientation is \"Portrait\"")[0] ?? "", /has no orientation/);
    assert.match(project("ProgrammingLanguage is \"C\"")[0] ?? "", /can't read ProgrammingLanguage/);
});

test("reports tags out of place and keeps every character", () =>
{
    const broken =
`<Scene>
    <else>
    <if TargetPlatform is>
        <Label Name="A"/>
    <else Linux>
    <elseif TargetPlatform is "Wii"/>
    <if TargetPlatform is "Wii">
</Scene>
<if TargetPlatform is "Wii"><endif>`;

    assertLossless(broken);
    const found = errors(broken);
    assert.ok(found.some(error => error.startsWith("2:5 <else> belongs to an <if>")), found.join("\n"));
    assert.ok(found.some(error => /A value is missing here/.test(error)), found.join("\n"));
    assert.ok(found.some(error => /<else> takes no condition/.test(error)), found.join("\n"));
    assert.ok(found.some(error => /comes after <else>/.test(error)), found.join("\n"));
    assert.ok(found.some(error => /<elseif> ends with >/.test(error)), found.join("\n"));
    assert.ok(found.some(error => /<endif> is missing/.test(error)), found.join("\n"));
    assert.ok(found.some(error => /Conditions go inside the root element/.test(error)), found.join("\n"));
});

test("reads what the television shows as the app's state, and checks its values", () =>
{
    const mistakes = (text: string, root = "Scene") => errors("<" + root + ">\n    <if " + text + ">\n    <endif>\n</" + root + ">").map(error => error.replace(/^\d+:\d+ /, ""));

    for (const text of ["ProgressiveScan is True", "Widescreen not True and RefreshRate is 60", "RefreshRate atleast 50", "RefreshRate between { 50, 60 }", "0 is RefreshRate"])
        assert.deepEqual(mistakes(text), [], text);

    assert.match(mistakes("ProgressiveScan is \"True\"")[0] ?? "", /both sides need the same type/);
    assert.match(mistakes("ProgressiveScan greater True")[0] ?? "", /compares numbers/);
    assert.match(mistakes("RefreshRate is True")[0] ?? "", /both sides need the same type/);
    assert.match(mistakes("RefreshRate is 55")[0] ?? "", /RefreshRate is never 55: it's 50 or 60, or 0 without a television/);
    assert.match(mistakes("RefreshRate greater 59.5")[0] ?? "", /whole numbers from 0 up/);
    assert.match(mistakes("TargetPlatform is \"GameCube\" and Widescreen is True")[0] ?? "", /not both/);

    for (const root of ["Flavors", "Window", "Project", "Prefab"])
        assert.ok(mistakes("Widescreen is True", root).some(message => /only goes in a Scene/.test(message)), root);

    assert.match(mistakes("@Music.IsPlaying is True", "Flavors")[0] ?? "", /only goes in a Scene/);
});
