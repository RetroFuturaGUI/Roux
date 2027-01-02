//The order of the files on a disc
import assert from "node:assert/strict";
import { test } from "node:test";
import { discOrder, isListed } from "../disc/DiscLayout.js";

const files =
{
    names: ["Assets/Level1.txt", "Assets/Level2.txt", "Assets/Menu.gx", "Assets/Menu.mp3", "Assets/Race.mp3", "Assets/Ship.plgn", "Assets/Hull.gx", "Assets/Font.gx", "Assets/Click.mp3"],
    anywhere: ["Assets/Font.gx"],
    scenes: [["Assets/Menu.mp3", "Assets/Menu.gx", "Assets/Click.mp3"], ["Assets/Click.mp3", "Assets/Race.mp3", "Assets/Ship.plgn", "Assets/Hull.gx", "Assets/Font.gx"]],
    listed: []
};

test("keeps each scene's files together, and puts shared ones further out", () =>
{
    assert.deepEqual(discOrder(files),
    [
        "Assets/Level1.txt", "Assets/Level2.txt", //only C++ opens them
        "Assets/Ship.plgn", "Assets/Hull.gx", "Assets/Race.mp3", //the second scene's as its markup names them, its audio last
        "Assets/Menu.gx", "Assets/Menu.mp3",
        "Assets/Font.gx", "Assets/Click.mp3" //of both scenes
    ]);

    assert.deepEqual(discOrder({ names: [], anywhere: [], scenes: [], listed: [[]] }), []);
});

test("puts the listed files furthest out, the first entry last", () =>
{
    const order = discOrder({ ...files, listed: [["Assets/Level2.txt"], ["Assets/Hull.gx", "Assets/Ship.plgn"], [], ["Assets/Ship.plgn", "Assets/Menu.gx"]] });
    assert.deepEqual(order.slice(-4), ["Assets/Menu.gx", "Assets/Ship.plgn", "Assets/Hull.gx", "Assets/Level2.txt"], "a file counts for the first entry naming it");
    assert.deepEqual([...order].sort(), [...files.names].sort());
});

test("finds a listed file by its own name and by its folder", () =>
{
    const listed = (entry: string) => ["Assets/Ship/Hull.png.gx", "Assets/Ship/Hull.png.model.gx", "Assets/Ship/Ship.obj.plgn", "Assets/Shipyard.txt"].filter(name => isListed(entry, name)).length;
    assert.deepEqual(["Assets/Ship", "Assets/Ship/Hull.png", "Assets/Ship/Ship.obj", "Assets/Shipyard.txt", "Assets", "Assets/Shi"].map(listed), [3, 2, 1, 1, 4, 0]);
});
