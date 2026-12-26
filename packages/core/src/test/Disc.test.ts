import { test } from "node:test";
import assert from "node:assert/strict";
import { consolesOf, customRegions, discSystems, officialRegions, useOfGameCode } from "../disc/GameIds.js";
import { publisherCodes, takenGameCodes } from "../disc/GameIdTables.js";

test("knows which game codes are taken, by case", () =>
{
    assert.deepEqual(useOfGameCode("G", "FZ"), { isTaken: true, otherSystems: [], differentCase: [] });
    assert.deepEqual(useOfGameCode("G", "Fz"), { isTaken: false, otherSystems: [], differentCase: ["GFZ"] });
    assert.deepEqual(useOfGameCode("G", "zz"), { isTaken: false, otherSystems: [], differentCase: [] });
    assert.equal(useOfGameCode("G", "RF").isTaken, true);

    //Another system's code is free, but in use there
    assert.equal(useOfGameCode("U", "GP").isTaken, true);
    assert.ok(useOfGameCode("G", "43").otherSystems.includes("D"));
});

test("holds codes only, two characters each", () =>
{
    assert.deepEqual(Object.keys(takenGameCodes).sort(), discSystems.map(system => system.letter).sort());

    for (const codes of [publisherCodes, ...Object.values(takenGameCodes)])
        assert.ok([...codes].every(code => /^[A-Za-z0-9]{2}$/.test(code)));
});

test("tells publishers apart by case", () =>
{
    assert.ok(["01", "8P", "5D", "5d"].every(code => publisherCodes.has(code)));
    assert.ok(["my", "8p"].every(code => !publisherCodes.has(code)));
});

test("binds every region letter to its console", () =>
{
    const letters = [...officialRegions, ...customRegions].map(region => region.letter);
    assert.equal(new Set(letters).size, letters.length);
    assert.equal(letters.length, 26 + 26 + 10); //every letter and digit
    assert.ok(officialRegions.every(region => /^[A-Z]$/.test(region.letter)) && customRegions.every(region => /^[a-z0-9ACGO]$/.test(region.letter)));
    assert.ok([...officialRegions, ...customRegions].every(region => undefined === region.serial || /^[A-Z]{3}$/.test(region.serial)));

    assert.deepEqual(consolesOf("E"), ["America"]); //also Korea's English releases, which we make with K
    assert.deepEqual(consolesOf("K"), ["Japan"]);
    assert.deepEqual(consolesOf("W"), ["Japan"]);
    assert.deepEqual(consolesOf("T"), ["Japan"]); //Korea
    assert.deepEqual(consolesOf("t"), ["America", "Japan"]); //Thailand
    assert.deepEqual(consolesOf("P"), ["Europe"]);
    assert.deepEqual(consolesOf("p"), ["Europe"]);
    assert.deepEqual(consolesOf("b"), ["America"]);

    assert.deepEqual(consolesOf("7"), ["Europe"]); //Croatia

    assert.deepEqual(consolesOf("C"), ["America"]); //Canada
    assert.deepEqual(consolesOf("-"), []);

    //Where it isn't known which console was sold, it's America's (NTSC) unless the project says otherwise. X, Y and Z are known
    assert.ok(customRegions.every(region => 1 === region.consoles.length || "America" === region.consoles[0]));
});
