import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, addStop, undoStop, dispatchTrain, connectionCost, extensionCost, route, addPassenger, startGame, pauseGame, stepGame, stats, stationById, trainPosition, TRAIN_COST, SHIFT_SECONDS } from '../game.js';

function advance(game, seconds) {
    const steps = Math.ceil(seconds / .1);
    for (let i = 0; i < steps; i++) stepGame(game, .1);
}

test('starter train lines connect six stations and support interchanges', () => {
    const game = createGame(42);
    assert.equal(game.budget, 180);
    assert.equal(stats(game).connected, 6);
    assert.equal(stats(game).trains, 2);
    assert.deepEqual(route(game, 'west', 'south'), ['west', 'market', 'central', 'south']);
    assert.equal(route(game, 'hill', 'central'), null);
});

test('build, undo and dispatch charge the correct budget and unlock travel', () => {
    const game = createGame(42);
    assert.ok(addStop(game, 'green', 'hill'));
    const cost = connectionCost(game, 'hill', 'central');
    assert.ok(addStop(game, 'green', 'central'));
    assert.equal(game.budget, 180 - cost);
    assert.equal(addStop(game, 'green', 'hill'), false);
    assert.equal(route(game, 'hill', 'central'), null);
    assert.ok(undoStop(game, 'green'));
    assert.equal(game.budget, 180);
    assert.ok(addStop(game, 'green', 'central'));
    assert.ok(dispatchTrain(game, 'green'));
    assert.equal(game.budget, 180 - cost - TRAIN_COST);
    assert.deepEqual(route(game, 'hill', 'west'), ['hill', 'central', 'market', 'west']);
    assert.equal(undoStop(game, 'green'), false);
});

test('trains move, transfer passengers, and earn fares only when they arrive', () => {
    const game = createGame(42);
    game.nextSpawn = Infinity;
    startGame(game);
    const train = game.lines[0].trains[0], initial = trainPosition(game, game.lines[0], train);
    stepGame(game, .1);
    assert.ok(trainPosition(game, game.lines[0], train).x > initial.x);
    assert.equal(game.delivered, 0);
    advance(game, 30);
    assert.equal(game.delivered, 3);
    assert.equal(game.budget, 180 + 3 * 8);
    assert.equal(stats(game).waiting, 1);
    assert.equal(stats(game).onboard, 0);
});

test('train capacity leaves excess riders at the origin', () => {
    const game = createGame(42);
    for (let i = 0; i < 10; i++) assert.ok(addPassenger(game, 'west', 'central'));
    startGame(game); stepGame(game, .1);
    const train = game.lines[0].trains[0];
    assert.equal(train.riders.length, train.capacity);
    assert.equal(stationById(game, 'west').waiting.length, 3);
});

test('paused simulations do not consume time, and the last train ends the shift', () => {
    const game = createGame(42);
    startGame(game); stepGame(game, .1); pauseGame(game);
    const elapsed = game.elapsed; stepGame(game, .1);
    assert.equal(game.elapsed, elapsed);
    startGame(game); game.elapsed = SHIFT_SECONDS - .02; game.nextSpawn = Infinity;
    stepGame(game, .1);
    assert.equal(game.state, 'finished');
    assert.equal(game.elapsed, SHIFT_SECONDS);
});

test('stranded passengers expire rather than being counted as delivered', () => {
    const game = createGame(42);
    game.nextSpawn = Infinity;
    startGame(game); game.elapsed = 64.99; stepGame(game, .1);
    assert.equal(stationById(game, 'hill').waiting.length, 0);
    assert.ok(game.missed >= 1);
    assert.equal(game.delivered, 0);
});

test('a seed produces identical passenger demand', () => {
    const a = createGame(7), b = createGame(7);
    startGame(a); startGame(b); advance(a, 20); advance(b, 20);
    assert.deepEqual(a.stations.map(s => s.waiting), b.stations.map(s => s.waiting));
    assert.equal(a.budget, b.budget);
});

test('extending the head of an active line preserves the moving train position', () => {
    const game = createGame(42), line = game.lines[0], train = line.trains[0];
    startGame(game); advance(game, 1);
    const before = trainPosition(game, line, train), budget = game.budget;
    const cost = extensionCost(game, 'red', 'oldtown', 'head');
    assert.equal(cost, connectionCost(game, 'west', 'oldtown'));
    assert.ok(addStop(game, 'red', 'oldtown', 'head'));
    assert.deepEqual(trainPosition(game, line, train), before);
    assert.equal(line.stops[0], 'oldtown'); assert.equal(game.budget, budget - cost);
    assert.equal(extensionCost(game, 'red', 'oldtown'), null);
    assert.deepEqual(route(game, 'oldtown', 'central'), ['oldtown', 'west', 'market', 'central']);
});

test('undo from the head refunds the exact cost of an unused connection', () => {
    const game = createGame(42);
    assert.ok(addStop(game, 'amber', 'central'));
    assert.ok(addStop(game, 'amber', 'oldtown', 'head'));
    assert.ok(undoStop(game, 'amber', 'head'));
    assert.deepEqual(game.lines[3].stops, ['central']);
    assert.equal(game.budget, 180);
});
